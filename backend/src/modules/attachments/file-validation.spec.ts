import { safeFilename, validateUpload } from './file-validation';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const pdf = Buffer.from('%PDF-1.7 test');

describe('upload validation', () => {
  it('accepts matching extension, MIME and signature', () => {
    expect(validateUpload('shot.png', 'image/png', png).ok).toBe(true);
    expect(validateUpload('doc.pdf', 'application/pdf', pdf).ok).toBe(true);
    expect(validateUpload('notes.txt', 'text/plain', Buffer.from('hello')).ok).toBe(true);
  });
  it('rejects spoofed content, wrong MIME, html/svg and executables', () => {
    expect(validateUpload('shot.png', 'image/png', pdf).ok).toBe(false);
    expect(validateUpload('doc.pdf', 'image/png', pdf).ok).toBe(false);
    expect(validateUpload('page.html', 'text/html', Buffer.from('<html>')).ok).toBe(false);
    expect(validateUpload('img.svg', 'image/svg+xml', Buffer.from('<svg/>')).ok).toBe(false);
    expect(validateUpload('run.exe', 'application/octet-stream', Buffer.from('MZ')).ok).toBe(false);
    expect(validateUpload('x.txt', 'text/plain', Buffer.from('<script>alert(1)</script>')).ok).toBe(false);
    expect(validateUpload('empty.txt', 'text/plain', Buffer.alloc(0)).ok).toBe(false);
  });
  it('sanitises filenames for Content-Disposition', () => {
    expect(safeFilename('../../etc/passwd')).toBe('passwd');
    expect(safeFilename('a"b;c\r\n.png')).toBe('a_b_c_.png');
  });
});
