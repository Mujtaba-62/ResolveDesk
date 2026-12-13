import { Body, Controller, Get, Inject, Injectable, Module, Param, ParseUUIDPipe, Post, Res, StreamableFile, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { randomBytes } from 'crypto';
import { Response } from 'express';
import * as fs from 'fs';
import * as path from 'path';
import { DataSource } from 'typeorm';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { CorrelationId, Tenant } from '../../common/decorators';
import { badRequest, forbidden, notFound } from '../../common/errors';
import { TenantContext } from '../../common/request-context';
import { Attachment, Comment, Visibility } from '../../database/entities';
import { AuditService } from '../core/audit.service';
import { TicketAccessService } from '../tickets/ticket-access.service';
import { TicketsModule } from '../tickets/tickets.module';
import { MAX_FILE_BYTES, MAX_FILES, safeFilename, validateUpload } from './file-validation';

export class UploadMetaDto {
  @IsOptional() @IsEnum(Visibility) visibility?: Visibility;
  @IsOptional() @IsUUID() commentId?: string;
}

@Injectable()
export class AttachmentsService {
  constructor(private readonly ds: DataSource, private readonly access: TicketAccessService, private readonly audit: AuditService, @Inject(APP_CONFIG) private readonly cfg: AppConfig) {
    fs.mkdirSync(cfg.uploadDir, { recursive: true });
  }

  async list(t: TenantContext, ticketId: string) {
    const { ticket, perms } = await this.access.load(t, ticketId);
    const vis = perms.isStaff ? [Visibility.PUBLIC, Visibility.INTERNAL] : [Visibility.PUBLIC];
    return this.ds.query(`SELECT a.id, a.original_name AS "originalName", a.mime_type AS "mimeType", a.size_bytes AS "sizeBytes", a.visibility, a.comment_id AS "commentId", a.created_at AS "createdAt", u.name AS "uploaderName"
      FROM attachments a JOIN memberships m ON m.id = a.uploader_membership_id JOIN users u ON u.id = m.user_id
      WHERE a.ticket_id = $1 AND a.organization_id = $2 AND a.visibility = ANY($3::visibility[]) ORDER BY a.created_at`, [ticket.id, t.organizationId, vis]);
  }

  async upload(t: TenantContext, ticketId: string, files: Express.Multer.File[], meta: UploadMetaDto, cid?: string) {
    if (!files?.length) throw badRequest('NO_FILES', 'Attach at least one file');
    if (files.length > MAX_FILES) throw badRequest('TOO_MANY_FILES', `At most ${MAX_FILES} files per upload`);
    const { ticket, perms } = await this.access.load(t, ticketId);
    if (!perms.isStaff && !perms.isRequester) throw forbidden('You cannot upload to this ticket');
    let visibility = meta.visibility ?? Visibility.PUBLIC;
    if (meta.commentId) {
      const c = await this.ds.getRepository(Comment).findOne({ where: { id: meta.commentId, ticketId: ticket.id, organizationId: t.organizationId } });
      if (!c) throw notFound('Comment');
      visibility = c.visibility; // attachments inherit comment visibility
    }
    if (visibility === Visibility.INTERNAL && !perms.isStaff) throw forbidden('Only staff can upload internal files');
    const checked = files.map((f) => ({ f, r: validateUpload(f.originalname, f.mimetype, f.buffer) }));
    const bad = checked.find((c) => !c.r.ok);
    if (bad && !bad.r.ok) throw badRequest('INVALID_FILE', `${safeFilename(bad.f.originalname)}: ${bad.r.reason}`);

    const written: string[] = [];
    try {
      const keys = checked.map(() => randomBytes(24).toString('hex'));
      checked.forEach((c, i) => { fs.writeFileSync(path.join(this.cfg.uploadDir, keys[i]), c.f.buffer, { flag: 'wx', mode: 0o600 }); written.push(keys[i]); });
      return await this.ds.transaction(async (em) => {
        const out = [];
        for (let i = 0; i < checked.length; i++) {
          const { f, r } = checked[i];
          const a = await em.getRepository(Attachment).save(em.getRepository(Attachment).create({
            organizationId: t.organizationId, ticketId: ticket.id, commentId: meta.commentId ?? null, uploaderMembershipId: t.membership.id, storageKey: keys[i],
            originalName: safeFilename(f.originalname), mimeType: r.ok ? r.mime : f.mimetype, sizeBytes: f.size, visibility,
          }));
          out.push({ id: a.id, originalName: a.originalName, mimeType: a.mimeType, sizeBytes: a.sizeBytes, visibility: a.visibility });
        }
        await this.audit.record(em, { organizationId: t.organizationId, actorUserId: t.userId, action: 'attachment.upload', entityType: 'ticket', entityId: ticket.id, changes: { count: out.length, visibility }, correlationId: cid });
        return out;
      });
    } catch (e) {
      // Clean orphan files if the DB write failed.
      for (const k of written) fs.rmSync(path.join(this.cfg.uploadDir, k), { force: true });
      throw e;
    }
  }

  async download(t: TenantContext, ticketId: string, attachmentId: string) {
    const { ticket, perms } = await this.access.load(t, ticketId);
    const a = await this.ds.getRepository(Attachment).createQueryBuilder('a').addSelect('a.storageKey')
      .where('a.id = :id AND a.ticket_id = :tid AND a.organization_id = :o', { id: attachmentId, tid: ticket.id, o: t.organizationId }).getOne();
    if (!a || (a.visibility === Visibility.INTERNAL && !perms.isStaff)) throw notFound('Attachment');
    const p = path.join(this.cfg.uploadDir, a.storageKey);
    if (!fs.existsSync(p)) throw notFound('Attachment file');
    return { attachment: a, stream: fs.createReadStream(p) };
  }
}

@ApiTags('attachments') @ApiBearerAuth()
@Controller('organizations/:orgId/tickets/:ticketId/attachments')
export class AttachmentsController {
  constructor(private readonly svc: AttachmentsService) {}

  @Get() list(@Tenant() t: TenantContext, @Param('ticketId') id: string) { return this.svc.list(t, id); }

  @Post() @ApiConsumes('multipart/form-data')
  @UseInterceptors(FilesInterceptor('files', MAX_FILES, { limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES } }))
  upload(@Tenant() t: TenantContext, @Param('ticketId') id: string, @UploadedFiles() files: Express.Multer.File[], @Body() meta: UploadMetaDto, @CorrelationId() cid: string) {
    return this.svc.upload(t, id, files, meta, cid);
  }

  @Get(':attachmentId')
  async download(@Tenant() t: TenantContext, @Param('ticketId') id: string, @Param('attachmentId', ParseUUIDPipe) aid: string, @Res({ passthrough: true }) res: Response) {
    const { attachment, stream } = await this.svc.download(t, id, aid);
    res.setHeader('Content-Type', attachment.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename(attachment.originalName)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(stream);
  }
}

@Module({ imports: [TicketsModule], controllers: [AttachmentsController], providers: [AttachmentsService] })
export class AttachmentsModule {}
