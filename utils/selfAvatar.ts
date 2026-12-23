import type { CharacterProfile, SelfAvatarRecord } from '../types';

export const SELF_AVATAR_MAX_DESC = 160;
export const SELF_AVATAR_HISTORY_MAX = 12;
export const SELF_AVATAR_UNLOCK_MARKERS = ['不锁脸', '别锁脸', '不用锁脸', '彻底换个形象', '换张别人的脸'];

const SELF_AVATAR_RE = /(?:^|\n)\s*头像[-－—:：]\s*([\s\S]+?)(?=[）)]?(?:[\n。；;]|$))/;
const SELF_AVATAR_RESTORE_RE = /(?:换回上一张头像|头像换回上一张|变回上一个头像|换回原来那个头像)/;

export interface SelfAvatarRequest {
    desc: string;
    unlockFace: boolean;
}

export function parseSelfAvatarRequest(text: string): SelfAvatarRequest | null {
    const raw = typeof text === 'string' ? text : '';
    const match = raw.match(SELF_AVATAR_RE);
    if (!match?.[1]) return null;
    const desc = Array.from(match[1].replace(/\s*[）)]\s*$/, '').trim()).slice(0, SELF_AVATAR_MAX_DESC).join('');
    if (desc.length < 2) return null;
    const unlockFace = SELF_AVATAR_UNLOCK_MARKERS.some(marker => desc.includes(marker));
    return { desc, unlockFace };
}

export function findSelfAvatarRequestInBubbles(bubbles: readonly { content: string }[]): SelfAvatarRequest | null {
    for (let i = bubbles.length - 1; i >= 0; i--) {
        const found = parseSelfAvatarRequest(bubbles[i]?.content || '');
        if (found) return found;
    }
    return null;
}

export function parseSelfAvatarRestore(text: string): boolean {
    return SELF_AVATAR_RESTORE_RE.test(typeof text === 'string' ? text : '');
}

export function findSelfAvatarRestoreInBubbles(bubbles: readonly { content: string }[]): boolean {
    return bubbles.some(b => parseSelfAvatarRestore(b?.content || ''));
}

export function buildSelfAvatarPrompt(char: Pick<CharacterProfile, 'selfAvatarEnabled' | 'avatarCaption'>): string {
    if (char.selfAvatarEnabled === false) return '';
    const caption = (char.avatarCaption || '').trim();
    const current = caption
        ? `你现在的头像是你自己挑的，样子是「${caption}」——你记得自己长什么样。`
        : '你还没给自己挑过头像。';
    return [
        '【你自己的头像】',
        current,
        '想换的时候，另起一行写「头像- 画面描述」，写清你想让自己看起来是什么样（发型、神态、穿搭、气氛都行），不用等 ta 批准，写完系统就会照着生成并换上，桌面和聊天里都会跟着变。',
        '默认会参考你现在的长相，只换造型、神态或穿搭；想彻底换个形象，就在描述里写明「不锁脸」。',
        '「头像-」只换头像，不会生成聊天照片；换完不用郑重汇报，顺嘴说一句满不满意就好。想换回去就说「换回上一张头像」。',
    ].join('\n');
}

export function buildSelfAvatarGenPrompt(charName: string, desc: string): string {
    const clean = (desc || '').trim().slice(0, SELF_AVATAR_MAX_DESC);
    return [
        `${charName} 的个人头像，正面半身特写，清晰端正，适合用作聊天头像，画面只出现一个人。`,
        `他自己想要的样子：${clean}。`,
    ].join('\n');
}

export function appendSelfAvatarHistory(
    history: readonly SelfAvatarRecord[] | undefined,
    record: SelfAvatarRecord,
): SelfAvatarRecord[] {
    const next = [...(history || []), record].slice(-SELF_AVATAR_HISTORY_MAX);
    return next;
}
