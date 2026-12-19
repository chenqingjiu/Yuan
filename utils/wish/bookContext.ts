import { DB } from '../db';
import { getLocalDateKey } from '../localDate';
import type { EssayRecord, WishWorkRecord } from './types';

const ESSAY_CONTEXT_MAX_CHARS = 16000;
const WORK_CONTEXT_MAX_CHARS = 4000;

const KIND_LABEL: Record<string, string> = { html: 'HTML', svg: 'SVG', js: 'JS' };

function pad(n: number): string {
    return String(n).padStart(2, '0');
}

function formatWhen(ts: number): string {
    if (!Number.isFinite(ts) || ts <= 0) return '';
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function flat(text: string, max: number): string {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    return s.length > max ? `${s.slice(0, max)}…` : s;
}

export function workSummary(work: WishWorkRecord): string {
    const note = flat(work.note || '', 160);
    if (note) return note;
    const code = String(work.code || '');
    const titleTag = code.match(/<title[^>]*>([\s\S]{1,160}?)<\/title>/i);
    if (titleTag && titleTag[1].trim()) return `页面标题：${flat(titleTag[1], 120)}`;
    const desc = code.match(/<desc[^>]*>([\s\S]{1,160}?)<\/desc>/i);
    if (desc && desc[1].trim()) return `画面说明：${flat(desc[1], 120)}`;
    if (work.kind === 'html' || work.kind === 'svg') {
        const visible = code
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/&[a-z#0-9]+;/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        if (visible) return `画面文字：${flat(visible, 100)}`;
    }
    return '（没写说明）';
}

export function buildWishBookContextText(input: {
    essays: EssayRecord[];
    works: WishWorkRecord[];
    characters: { id: string; name: string }[];
    userName: string;
    todayKey?: string;
}): string {
    const { essays, works, characters, userName, todayKey = getLocalDateKey() } = input;
    const isToday = (ts: number): boolean => {
        if (!Number.isFinite(ts) || ts <= 0) return false;
        return getLocalDateKey(new Date(ts)) === todayKey;
    };
    const todayEssays = essays.filter(e => isToday(e.createdAt) || isToday(e.updatedAt));
    const names = new Map(characters.map(c => [c.id, c.name]));
    const authorName = (id: string): string => {
        if (!id || id === 'user') return userName || '我';
        return names.get(id) || '某位角色';
    };

    const sections: string[] = [];

    if (todayEssays.length > 0) {
        const sorted = [...todayEssays].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        const blocks: string[] = [];
        const omitted: EssayRecord[] = [];
        let used = 0;
        for (const e of sorted) {
            const body = String(e.content || '').trim();
            const notes = [...(e.notes || [])].sort((a, b) => a.createdAt - b.createdAt);
            const noteText = notes.length
                ? `\n便签：\n${notes.map(n => `  - ${authorName(n.authorId)}（${formatWhen(n.createdAt)}）：${String(n.content || '').trim()}`).join('\n')}`
                : '';
            const block = `- 《${e.title || '无题'}》｜作者：${authorName(e.charId)}｜更新：${formatWhen(e.updatedAt)}｜${body.length}字\n正文：\n${body}${noteText}\n`;
            if (blocks.length > 0 && used + block.length > ESSAY_CONTEXT_MAX_CHARS) {
                omitted.push(e);
                continue;
            }
            blocks.push(block);
            used += block.length;
        }
        let text = `### 手机 App「随笔」· 今日随笔（完整正文）\n以下内容来自手机里的「随笔」App：只列出今天写下或今天更新过的随笔，正文都完整放在这里（更早的随笔不在此处）。这是你和${userName || '用户'}、其他角色共同的随笔本，按今天最近更新排序；聊到时可自然引用，别整段背诵，也别把别人写的当成自己写的。\n${blocks.join('\n')}`;
        if (omitted.length > 0) {
            text += `\n（今天还有 ${omitted.length} 篇因篇幅没展开：${omitted.map(e => `《${e.title || '无题'}》`).join('、')}）`;
        }
        sections.push(text);
    }

    if (works.length > 0) {
        const sorted = [...works].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        const lines: string[] = [];
        const omitted: WishWorkRecord[] = [];
        let used = 0;
        for (const w of sorted) {
            const line = `- 《${w.title || '无题'}》｜作者：${authorName(w.charId)}｜类型：${KIND_LABEL[w.kind] || w.kind}｜更新：${formatWhen(w.updatedAt)}\n  说明：${workSummary(w)}\n`;
            if (lines.length > 0 && used + line.length > WORK_CONTEXT_MAX_CHARS) {
                omitted.push(w);
                continue;
            }
            lines.push(line);
            used += line.length;
        }
        let text = `### 手机 App「愿造所」· 作品主题与内容\n以下内容来自手机里的「愿造所」App：大家放进愿造所的小作品，这里只列主题和说明、不放代码；想看效果可以在愿造所 App 里点开。\n${lines.join('\n')}`;
        if (omitted.length > 0) {
            text += `\n（更早的 ${omitted.length} 件没列出：${omitted.map(w => `《${w.title || '无题'}》`).join('、')}）`;
        }
        sections.push(text);
    }

    return sections.join('\n\n');
}

export async function loadWishBookContext(userName: string): Promise<string> {
    let essays: EssayRecord[] = [];
    let works: WishWorkRecord[] = [];
    let characters: { id: string; name: string }[] = [];
    await Promise.all([
        Promise.resolve().then(() => DB.getEssays()).then(list => { essays = list || []; }).catch(() => {}),
        Promise.resolve().then(() => DB.getWishWorks()).then(list => { works = list || []; }).catch(() => {}),
        Promise.resolve().then(() => DB.getAllCharacters()).then(list => { characters = (list || []).map(c => ({ id: c.id, name: c.name })); }).catch(() => {}),
    ]);
    if (essays.length === 0 && works.length === 0) return '';
    return buildWishBookContextText({ essays, works, characters, userName });
}
