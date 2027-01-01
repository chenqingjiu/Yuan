/**
 * 角色主动来电的标签解析。只保留来电，见面邀请已删。
 * 浏览器与 Cloudflare Worker 共用同一份。
 */
export type CharInviteDirective = { kind: 'call'; note?: string };

export interface ExtractedCharInvites {
    cleanedText: string;
    directives: CharInviteDirective[];
    malformedCount: number;
}

const MAX_NOTE = 120;
const KEYWORDS = 'CALL|打电话|来电';
const MEET_KEYWORDS = 'MEET|邀请见面|见面邀请';

// 有双层括号或 `ACTION:` 前缀才算标签；单层「[来电]」在叙述里太常见。
const BRACKETED_RE = new RegExp(
    `(\\[{1,2}|【{1,2})\\s*(ACTION\\s*[:：]\\s*)?(${KEYWORDS})\\s*(?:[:：|｜]([^\\[\\]【】\\r\\n]{0,360}))?(?:\\]{1,2}|】{1,2})`, 'giu');
const MEET_TAG_RE = new RegExp(
    `(\\[{2}|【{2})\\s*(ACTION\\s*[:：]\\s*)?(?:${MEET_KEYWORDS})\\s*(?:[:：|｜]([^\\[\\]【】\\r\\n]{0,360}))?(?:\\]{2}|】{2})`, 'giu');
const BARE_LINE_RE = new RegExp(
    `^[ \\t]*ACTION[ \\t]*[:：][ \\t]*(${KEYWORDS})[ \\t]*(?:[:：|｜]([^\\r\\n]{0,360}))?$`, 'gimu');

const cleanField = (value: string, max: number): string => Array.from(value
    .replace(/[|｜]/gu, '/')
    .replace(/[[\]【】]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()).slice(0, max).join('');

const parseBody = (keyword: string, rest: string): CharInviteDirective | null => {
    const k = keyword.toLowerCase();
    if (k !== 'call' && k !== '打电话' && k !== '来电') return null;
    const note = cleanField(rest, MAX_NOTE);
    return { kind: 'call', ...(note ? { note } : {}) };
};

/** 正式格式：`[[ACTION:CALL | 理由]]`。见面邀请标签直接剥掉，不执行。 */
export const extractCharInviteDirectives = (text: string): ExtractedCharInvites => {
    const directives: CharInviteDirective[] = [];
    let malformedCount = 0;
    const consume = (keyword: string, rest: string): string => {
        const directive = parseBody(keyword, rest);
        if (directive) directives.push(directive);
        else malformedCount += 1;
        return '';
    };
    const cleaned = (text || '')
        .replace(MEET_TAG_RE, '')
        .replace(BRACKETED_RE, (whole, open: string, prefix: string | undefined, keyword: string, rest: string | undefined) =>
            open.length === 2 || prefix ? consume(keyword, rest ?? '') : whole)
        .replace(BARE_LINE_RE, (_whole, keyword: string, rest: string | undefined) => consume(keyword, rest ?? ''));
    if (!directives.length && !malformedCount) return { cleanedText: text || '', directives, malformedCount };
    return {
        cleanedText: cleaned.replace(/[ \t]+\r?\n/gu, '\n').replace(/\n{3,}/gu, '\n\n').trim(),
        directives,
        malformedCount,
    };
};

/** 把指令拼回规范标签。 */
export const formatCharInviteTag = (directive: CharInviteDirective): string => {
    const note = cleanField(directive.note ?? '', MAX_NOTE);
    return `[[${['ACTION:CALL', note].filter(Boolean).join(' | ')}]]`;
};
