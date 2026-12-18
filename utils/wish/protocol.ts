import type { WishWorkKind } from './types';

export interface WakeReadItem {
    id: string;
    thought: string;
    share: boolean;
}

export type WakeAction =
    | { action: 'read'; articles: WakeReadItem[]; say?: string }
    | { action: 'essay'; title?: string; content: string; say?: string }
    | { action: 'annotate'; essayId: string; content: string; say?: string }
    | { action: 'song'; playlist?: string; newPlaylist?: string; description?: string; say?: string }
    | { action: 'work'; title?: string; kind?: WishWorkKind; code: string; note?: string; targetId?: string; say?: string }
    | { action: 'work_cleanup'; ids: string[]; say?: string }
    | { action: 'xhs'; say?: string }
    | { action: 'rest'; say?: string };

function extractJsonText(raw: string): string | null {
    const text = String(raw || '').trim();
    if (!text) return null;
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) return fenced[1].trim();
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) return text.slice(start, end + 1);
    return null;
}

function escapeControlCharsInStrings(text: string): string {
    let out = '';
    let inString = false;
    let escaped = false;
    for (const ch of text) {
        if (inString) {
            if (escaped) { out += ch; escaped = false; continue; }
            if (ch === '\\') { out += ch; escaped = true; continue; }
            if (ch === '"') { out += ch; inString = false; continue; }
            if (ch === '\n') { out += '\\n'; continue; }
            if (ch === '\r') { out += '\\r'; continue; }
            if (ch === '\t') { out += '\\t'; continue; }
            out += ch;
        } else {
            if (ch === '"') inString = true;
            out += ch;
        }
    }
    return out;
}

export function parseWakeAction(raw: string): WakeAction | null {
    const jsonText = extractJsonText(raw);
    if (!jsonText) return null;
    let data: any;
    try {
        data = JSON.parse(jsonText);
    } catch {
        try { data = JSON.parse(escapeControlCharsInStrings(jsonText)); } catch { return null; }
    }
    if (!data || typeof data !== 'object') return null;
    const kind = String(data.action || data.type || '').toLowerCase().replace(/[\s-]+/g, '_');
    const say = typeof data.say === 'string' ? data.say.slice(0, 200) : undefined;

    if (['read', 'read_rss', 'rss', 'article', 'articles'].includes(kind)) {
        const rawList = Array.isArray(data.articles)
            ? data.articles
            : (data.article ? [data.article] : (data.id ? [data] : []));
        const articles: WakeReadItem[] = [];
        for (const item of rawList.slice(0, 2)) {
            if (!item || typeof item !== 'object') continue;
            const id = String(item.id || '').trim();
            if (!id) continue;
            articles.push({
                id,
                thought: String(item.thought || item.comment || '').trim().slice(0, 600),
                share: item.share === true,
            });
        }
        if (articles.length === 0) return null;
        return { action: 'read', articles, say };
    }

    if (['essay', 'write', 'write_essay', 'note'].includes(kind)) {
        const content = String(data.content || data.text || '').trim();
        if (!content) return null;
        return {
            action: 'essay',
            title: String(data.title || '').trim().slice(0, 80) || undefined,
            content: content.slice(0, 20000),
            say,
        };
    }

    if (['annotate', 'annotate_essay', 'essay_note', 'add_note', 'sticky', 'comment'].includes(kind)) {
        const essayRef = data.essay && typeof data.essay === 'object' ? data.essay.id : data.essay;
        const essayId = String(data.essayId || data.essay_id || data.targetId || essayRef || '').trim();
        const content = String(data.content || data.text || data.note || data.thought || data.comment || '').trim();
        if (!essayId || !content) return null;
        return { action: 'annotate', essayId, content: content.slice(0, 400), say };
    }

    if (['song', 'add_song', 'add_music', 'music', 'collect_song', 'take_song'].includes(kind)) {
        const newPlaylist = String(data.newPlaylist || data.new_playlist || data.createPlaylist || data.newTitle || '').trim().slice(0, 40);
        const playlist = String(data.playlist || data.playlistTitle || data.target || data.title || '').trim().slice(0, 40);
        return {
            action: 'song',
            playlist: playlist || undefined,
            newPlaylist: newPlaylist || undefined,
            description: String(data.description || data.desc || '').trim().slice(0, 120) || undefined,
            say,
        };
    }

    if (['work', 'studio', 'wish_work', 'make', 'create'].includes(kind)) {
        const rawCode = String(data.code || '');
        const code = rawCode.replace(/\\u003c/gi, '<').replace(/\\u003e/gi, '>').trim();
        if (!code) return null;
        return {
            action: 'work',
            title: String(data.title || '').trim().slice(0, 80) || undefined,
            kind: data.kind ? (String(data.kind).toLowerCase() as any) : undefined,
            code,
            note: String(data.note || '').trim().slice(0, 300) || undefined,
            targetId: String(data.targetId || data.target || '').trim() || undefined,
            say,
        };
    }

    if (['work_cleanup', 'cleanup', 'clean', 'delete_works'].includes(kind)) {
        const ids = Array.isArray(data.ids) ? data.ids.map((x: any) => String(x)).filter(Boolean) : [];
        if (ids.length === 0) return null;
        return { action: 'work_cleanup', ids: ids.slice(0, 20), say };
    }

    if (['xhs', 'xiaohongshu', 'free_roam'].includes(kind)) {
        return { action: 'xhs', say };
    }

    if (['rest', 'idle', 'nothing', 'sleep', 'stop', 'done'].includes(kind)) {
        return { action: 'rest', say };
    }

    return null;
}

export function normalizeWorkKind(kind: string | undefined, code: string): WishWorkKind {
    const k = String(kind || '').toLowerCase();
    if (k === 'html' || k === 'svg' || k === 'js' || k === 'javascript') {
        return k === 'javascript' ? 'js' : k as WishWorkKind;
    }
    const trimmed = code.trim();
    if (/^<svg[\s>]/i.test(trimmed) || /<svg[\s>][\s\S]*<\/svg>/i.test(trimmed)) return 'svg';
    if (/^<!doctype html/i.test(trimmed) || /<html[\s>]/i.test(trimmed) || /<body[\s>]/i.test(trimmed) || /<canvas[\s>]/i.test(trimmed)) return 'html';
    return 'js';
}

export function utf8Bytes(text: string): number {
    try { return new TextEncoder().encode(text).length; } catch { return text.length * 3; }
}

export function formatBytes(n: number): string {
    if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)}MB`;
    if (n >= 1024) return `${Math.round(n / 1024)}KB`;
    return `${n}B`;
}
