const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Small branded HTML page for people who open the API in a browser (no data, no internals). */
export function htmlPage(opts: { title: string; message: string; appUrl: string; status?: number; requestId?: string }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(opts.title.includes("ResolveDesk") ? opts.title : `${opts.title} · ResolveDesk`)}</title>
<style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f8fafc;color:#0f172a;display:grid;place-items:center;min-height:100vh}
main{max-width:440px;margin:24px;padding:32px;background:#fff;border-radius:16px;box-shadow:0 1px 3px rgba(15,23,42,.08);border:1px solid #e2e8f0;text-align:center}
.logo{display:inline-grid;place-items:center;width:44px;height:44px;border-radius:10px;background:#0f766e;color:#fff;font-weight:700;font-size:22px}
h1{font-size:20px;margin:16px 0 8px}p{color:#475569;line-height:1.5;margin:0 0 20px}a.btn{display:inline-block;background:#0f766e;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600}
small{display:block;margin-top:18px;color:#94a3b8}</style></head>
<body><main><div class="logo" aria-hidden="true">✓</div>
<h1>${esc(opts.title)}</h1><p>${esc(opts.message)}</p>
<a class="btn" href="${esc(opts.appUrl)}">Open ResolveDesk</a>
${opts.status ? `<small>Error ${opts.status}${opts.requestId ? ` · reference ${esc(opts.requestId)}` : ''}</small>` : ''}
</main></body></html>`;
}

/** True when a browser navigated here directly (it asks for HTML before JSON). */
export const wantsHtml = (req: { accepts: (types: string[]) => string | false }) => req.accepts(['json', 'html']) === 'html';
