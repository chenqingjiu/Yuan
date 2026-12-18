import type { WishWorkRecord, WishWorkKind } from './types';

const CSP_META = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline';">`;

function safeScript(code: string): string {
    return code.replace(/<\/script/gi, '<\\/script');
}

export function buildWorkSrcDoc(work: Pick<WishWorkRecord, 'kind' | 'code'>): string {
    const code = work.code || '';
    if (work.kind === 'svg') {
        return `<!DOCTYPE html><html><head><meta charset="utf-8">${CSP_META}<style>html,body{margin:0;width:100%;height:100%;background:#0f1115;display:flex;align-items:center;justify-content:center;overflow:hidden}svg{max-width:100%;max-height:100%}</style></head><body>${code}</body></html>`;
    }
    if (work.kind === 'js') {
        return `<!DOCTYPE html><html><head><meta charset="utf-8">${CSP_META}<style>html,body{margin:0;width:100%;height:100%;background:#0f1115;overflow:hidden}</style></head><body><script>${safeScript(code)}</script></body></html>`;
    }
    const html = code;
    if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, m => `${m}${CSP_META}`);
    if (/<html\b[^>]*>/i.test(html)) return html.replace(/<html\b[^>]*>/i, m => `${m}<head><meta charset="utf-8">${CSP_META}</head>`);
    return `<!DOCTYPE html><html><head><meta charset="utf-8">${CSP_META}</head><body>${html}</body></html>`;
}

function sanitizeFileName(title: string): string {
    const clean = String(title || '').replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
    return (clean || '未命名小作').slice(0, 60);
}

export function buildWorkExport(work: Pick<WishWorkRecord, 'title' | 'kind' | 'code'>): { fileName: string; mime: string; text: string } {
    const base = sanitizeFileName(work.title);
    const kind: WishWorkKind = work.kind;
    if (kind === 'svg') {
        return { fileName: `${base}.svg`, mime: 'image/svg+xml;charset=utf-8', text: work.code };
    }
    if (kind === 'js') {
        return { fileName: `${base}.html`, mime: 'text/html;charset=utf-8', text: buildWorkSrcDoc(work) };
    }
    return { fileName: `${base}.html`, mime: 'text/html;charset=utf-8', text: work.code };
}
