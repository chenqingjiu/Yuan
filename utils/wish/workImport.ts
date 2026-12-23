import { formatBytes, normalizeWorkKind, utf8Bytes } from './protocol';
import {
    WISH_WORK_MAX_BYTES,
    WISH_WORK_MAX_COUNT,
    WISH_WORK_MAX_TOTAL_BYTES,
    type WishWorkKind,
    type WishWorkRecord,
} from './types';

function classicScripts(code: string): string[] {
    const scripts: string[] = [];
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
    let match: RegExpExecArray | null;
    while ((match = re.exec(code))) {
        const attrs = match[1] || '';
        if (/\bsrc\s*=/i.test(attrs)) continue;
        const typeMatch = attrs.match(/\btype\s*=\s*['"]?([^'"\s>]+)/i);
        const type = (typeMatch?.[1] || '').toLowerCase();
        if (type && type !== 'text/javascript' && type !== 'application/javascript' && type !== 'application/ecmascript' && type !== 'text/ecmascript') continue;
        if (match[2].trim()) scripts.push(match[2]);
    }
    return scripts;
}

export function findWorkScriptSyntaxError(kind: WishWorkKind, code: string): string | null {
    const sources = kind === 'js' ? [String(code || '')] : classicScripts(String(code || ''));
    for (const source of sources) {
        if (!source.trim()) continue;
        try {
            new Function(source);
        } catch (error) {
            if ((error as { name?: string })?.name === 'SyntaxError') {
                return String((error as Error).message || '语法错误');
            }
            return null;
        }
    }
    return null;
}

export function inferWorkImportKind(fileName: string, code: string): WishWorkKind {
    const ext = String(fileName || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
    if (ext === 'svg') return 'svg';
    if (ext === 'js' || ext === 'mjs') return 'js';
    if (ext === 'html' || ext === 'htm') return 'html';
    return normalizeWorkKind(undefined, code);
}

export function importedWorkTitle(fileName: string): string {
    const base = String(fileName || '').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim();
    return (base || '导入的作品').slice(0, 60);
}

export interface ImportWishWorkInput {
    fileName: string;
    code: string;
    existing: WishWorkRecord[];
    charId?: string;
    now?: number;
}

export type ImportWishWorkResult = { ok: true; work: WishWorkRecord } | { ok: false; error: string };

export function buildImportedWork(input: ImportWishWorkInput): ImportWishWorkResult {
    const code = String(input.code || '').replace(/^\uFEFF/, '');
    if (!code.trim()) return { ok: false, error: '文件是空的' };
    const kind = inferWorkImportKind(input.fileName, code);
    const bytes = utf8Bytes(code);
    if (bytes > WISH_WORK_MAX_BYTES) {
        return { ok: false, error: `代码有 ${formatBytes(bytes)}，超过 ${formatBytes(WISH_WORK_MAX_BYTES)} 上限` };
    }
    const existing = input.existing || [];
    if (existing.length >= WISH_WORK_MAX_COUNT) {
        return { ok: false, error: `愿造所已满（上限 ${WISH_WORK_MAX_COUNT} 件），先删几件再导入` };
    }
    const usedBytes = existing.reduce((sum, item) => sum + utf8Bytes(item.code), 0);
    if (usedBytes + bytes > WISH_WORK_MAX_TOTAL_BYTES) {
        return { ok: false, error: `愿造所空间不足（上限 ${formatBytes(WISH_WORK_MAX_TOTAL_BYTES)}），先删几件再导入` };
    }
    const syntaxError = findWorkScriptSyntaxError(kind, code);
    if (syntaxError) {
        return { ok: false, error: `脚本语法错误：${syntaxError}` };
    }
    const now = input.now ?? Date.now();
    return {
        ok: true,
        work: {
            id: `wk_${now}_${Math.random().toString(36).slice(2, 6)}`,
            charId: input.charId || 'user',
            title: importedWorkTitle(input.fileName),
            kind,
            code,
            note: '从文件导入',
            createdAt: now,
            updatedAt: now,
        },
    };
}
