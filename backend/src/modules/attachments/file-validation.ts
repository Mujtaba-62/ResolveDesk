import * as path from 'path';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 5;

const ALLOWED: Record<string, { mimes: string[]; magic?: number[][] }> = {
  '.pdf': { mimes: ['application/pdf'], magic: [[0x25, 0x50, 0x44, 0x46]] },
  '.png': { mimes: ['image/png'], magic: [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]] },
  '.jpg': { mimes: ['image/jpeg'], magic: [[0xff, 0xd8, 0xff]] },
  '.jpeg': { mimes: ['image/jpeg'], magic: [[0xff, 0xd8, 0xff]] },
  '.txt': { mimes: ['text/plain'] },
};

export type FileCheck = { ok: true; ext: string; mime: string } | { ok: false; reason: string };

/** Checks extension, declared MIME and file signature. HTML/SVG and anything else are rejected. */
export function validateUpload(originalName: string, declaredMime: string, buf: Buffer): FileCheck {
  const ext = path.extname(originalName).toLowerCase();
  const rule = ALLOWED[ext];
  if (!rule) return { ok: false, reason: `File type ${ext || '(none)'} is not allowed` };
  if (!rule.mimes.includes(declaredMime)) return { ok: false, reason: `MIME type ${declaredMime} does not match ${ext}` };
  if (buf.length === 0) return { ok: false, reason: 'File is empty' };
  if (buf.length > MAX_FILE_BYTES) return { ok: false, reason: 'File exceeds 10 MB' };
  if (rule.magic && !rule.magic.some((sig) => sig.every((b, i) => buf[i] === b))) return { ok: false, reason: 'File content does not match its type' };
  if (ext === '.txt') {
    // Plain text must not contain NUL bytes (likely binary) or look like HTML.
    const head = buf.subarray(0, 4096);
    if (head.includes(0)) return { ok: false, reason: 'Text file contains binary data' };
    if (/^\s*<(!doctype|html|svg|script)/i.test(head.toString('utf8'))) return { ok: false, reason: 'Markup files are not allowed' };
  }
  return { ok: true, ext, mime: rule.mimes[0] };
}

/** Safe filename for Content-Disposition. */
export function safeFilename(name: string): string {
  const base = path.basename(name).replace(/[^\w.\- ]+/g, '_').slice(0, 150);
  return base || 'download';
}
