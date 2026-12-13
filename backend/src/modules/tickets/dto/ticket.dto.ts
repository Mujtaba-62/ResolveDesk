import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';
import { PageQueryDto } from '../../../common/pagination';
import { TicketPriority, TicketStatus, TicketType } from '../../../database/entities';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const csv = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.split(',').map((s) => s.trim()).filter(Boolean) : value);

export class CreateTicketDto {
  @ApiProperty({ enum: TicketType }) @IsEnum(TicketType) type: TicketType;
  @ApiProperty({ example: 'Wi-Fi unavailable', minLength: 5, maxLength: 150 }) @Transform(trim) @IsString() @MinLength(5) @MaxLength(150) subject: string;
  @ApiProperty({ example: 'Internet has been unavailable in the lab since morning.', minLength: 10, maxLength: 5000 }) @Transform(trim) @IsString() @MinLength(10) @MaxLength(5000) description: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsUUID() categoryId?: string | null;
}

export const TICKET_SORT_FIELDS = { createdAt: 't.createdAt', updatedAt: 't.updatedAt', priority: 't.priority', status: 't.status', reference: 't.reference', resolutionDueAt: 't.resolutionDueAt', subject: 't.subject' } as const;

export class ListTicketsQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) q?: string;
  @ApiPropertyOptional({ description: 'Comma-separated statuses' }) @IsOptional() @Transform(csv) @IsEnum(TicketStatus, { each: true }) status?: TicketStatus[];
  @ApiPropertyOptional({ description: 'Comma-separated priorities' }) @IsOptional() @Transform(csv) @IsEnum(TicketPriority, { each: true }) priority?: TicketPriority[];
  @ApiPropertyOptional() @IsOptional() @IsUUID() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional({ description: 'Membership id, or "unassigned"' }) @IsOptional() @IsString() assigneeId?: string;
  @ApiPropertyOptional({ enum: TicketType }) @IsOptional() @IsEnum(TicketType) type?: TicketType;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional({ enum: ['all', 'mine', 'assigned', 'queue', 'overdue'] }) @IsOptional() @IsIn(['all', 'mine', 'assigned', 'queue', 'overdue']) view?: string;
  @ApiPropertyOptional({ enum: Object.keys(TICKET_SORT_FIELDS) }) @IsOptional() @IsIn(Object.keys(TICKET_SORT_FIELDS)) sortBy?: keyof typeof TICKET_SORT_FIELDS;
}

export class TriageDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional({ enum: TicketPriority }) @IsOptional() @IsEnum(TicketPriority) priority?: TicketPriority;
  @ApiPropertyOptional({ description: 'Required when overriding an AI suggestion' }) @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) version: number;
}

export class AssignDto {
  @ApiProperty() @IsUUID() assigneeMembershipId: string;
  @ApiProperty({ example: 'Workload balancing' }) @IsString() @MinLength(3) @MaxLength(500) reason: string;
  @ApiProperty() @IsInt() @Min(1) version: number;
}

export class TransitionDto {
  @ApiProperty({ enum: TicketStatus }) @IsEnum(TicketStatus) targetStatus: TicketStatus;
  @ApiPropertyOptional({ example: 'Router replaced and connectivity verified' }) @IsOptional() @IsString() @MaxLength(2000) reason?: string;
  @ApiProperty() @IsInt() @Min(1) version: number;
}
