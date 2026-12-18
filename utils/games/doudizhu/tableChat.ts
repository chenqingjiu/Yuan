/**
 * 牌桌聊天的纯逻辑（不依赖 React，便于单测）。
 *
 * 设计要点：
 * - 聊天记录不进 DdzState。牌局是纯函数状态机，聊天是旁路数据，
 *   混进去会污染战报/回放，也会让 rules.ts 的测试变脆。
 * - 回私聊时必须「原封不动」：一条不删、一句不改，只加说话人标注。
 */

export interface TableLine {
    id: string;
    speakerId: string;
    speakerName: string;
    role: 'user' | 'char';
    text: string;
    ts: number;
}

export interface ChatCandidate {
    id: string;
    name: string;
}

const norm = (s: string) => s.replace(/\s+/g, '');

/** 造一条对话记录（id 只要当 key 用，不需要全局唯一）。 */
export function makeLine(
    speakerId: string,
    speakerName: string,
    role: 'user' | 'char',
    text: string,
    now = Date.now(),
): TableLine {
    return {
        id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
        speakerId,
        speakerName,
        role,
        text,
        ts: now,
    };
}

/** 把最近 N 句压成给模型看的上下文；保留原话，不概括、不改写。 */
export function buildHistoryBlock(lines: TableLine[], limit = 5): string {
    if (!lines.length) return '';
    return lines
        .slice(-limit)
        .map((l) => `${l.speakerName}：${l.text}`)
        .join('\n');
}

/**
 * 这句谁来：点名了谁，就只让被点到的人回（同时叫了两个人则都回）；没点名则同桌的人都回。
 * 顺序：轮到出牌的人先说，上次接过话的人排后。
 */
export function pickResponders(
    text: string,
    candidates: ChatCandidate[],
    preferId?: string | null,
    lastSpeakerId?: string | null,
): ChatCandidate[] {
    if (!candidates.length) return [];
    const t = norm(text).toLowerCase();
    const matched = candidates.filter((c) => {
        const n = norm(c.name).toLowerCase();
        return n.length >= 2 && t.includes(n);
    });
    const named = matched.filter((c) => {
        const n = norm(c.name).toLowerCase();
        return !matched.some((o) => {
            const m = norm(o.name).toLowerCase();
            return m.length > n.length && m.includes(n);
        });
    });
    return [...(named.length ? named : candidates)].sort((a, b) => {
        const pa = a.id === preferId ? 0 : 1;
        const pb = b.id === preferId ? 0 : 1;
        if (pa !== pb) return pa - pb;
        const la = a.id === lastSpeakerId ? 1 : 0;
        const lb = b.id === lastSpeakerId ? 1 : 0;
        return la - lb;
    });
}

/**
 * 谁来回这句话（旧版单选入口）：点名优先，其次轮到谁，最后依次序选一个。
 */
export function pickResponder(
    text: string,
    candidates: ChatCandidate[],
    preferId?: string | null,
    lastSpeakerId?: string | null,
): string | null {
    return pickResponders(text, candidates, preferId, lastSpeakerId)[0]?.id ?? null;
}

/** 战报里的对话原文（一条不删、一句不改，只做「谁：说了什么」的排版）。 */
export function formatChatForReport(lines: TableLine[]): string {
    if (!lines.length) return '';
    return lines.map((l) => `${l.speakerName}：${l.text}`).join('\n');
}

/** 转私聊的卡片数据：保留说话人、顺序、原文。 */
export function toReportChat(lines: TableLine[]): { speaker: string; role: 'user' | 'char'; text: string; ts: number }[] {
    return lines.map((l) => ({ speaker: l.speakerName, role: l.role, text: l.text, ts: l.ts }));
}
