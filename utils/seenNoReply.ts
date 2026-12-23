import type { Message } from '../types';

export const SEEN_NO_REPLY_TOOL_NAME = 'seen_no_reply';
export const SEEN_SILENT_MARK = '⟦SILENT⟧';
export const SEEN_MOOD_MAX = 10;
export const SEEN_REASON_MAX = 60;

export interface SeenNoReplyInfo {
    turnId: string;
    mood: string;
    reason: string;
    at: number;
}

export const SEEN_NO_REPLY_TOOL = {
    type: 'function',
    function: {
        name: SEEN_NO_REPLY_TOOL_NAME,
        description: '我看完她的话，不想回：写一个心情词和一句为什么。她那句下面会显示「已读」，原因她点开才看得见。用了这一轮就别再写字。',
        parameters: {
            type: 'object',
            properties: {
                mood: { type: 'string', description: '一个心情词，10 个字以内' },
                reason: { type: 'string', description: '一句话为什么不回，60 个字以内' },
            },
            required: ['mood', 'reason'],
        },
    },
};

export const SEEN_NO_REPLY_PROMPT = [
    '我看完她的话，如果不想回，可以调 seen_no_reply：mood 写一个心情词，reason 写一句为什么。',
    '她那句下面会显示「已读」，原因她点开才看得见。',
    '',
    '用了这一轮我就不说话。她接着发，我照样都收到；想回的时候再回，不想回可以接着不回。',
].join('\n');

export const SEEN_NO_REPLY_RESULT = `她会看到已读，原因她点开才看得见。这一轮你只回 ${SEEN_SILENT_MARK} 这一个标记，别的一个字、一个标点都别写`;

const truncateChars = (value: string, max: number) => Array.from(value.trim()).slice(0, max).join('');

export function parseSeenNoReplyArgs(raw: unknown): { mood: string; reason: string } | null {
    if (!raw || typeof raw !== 'object') return null;
    const { mood, reason } = raw as Record<string, unknown>;
    if (typeof mood !== 'string' || typeof reason !== 'string') return null;
    const trimmedMood = truncateChars(mood, SEEN_MOOD_MAX);
    const trimmedReason = truncateChars(reason, SEEN_REASON_MAX);
    return trimmedMood && trimmedReason ? { mood: trimmedMood, reason: trimmedReason } : null;
}

export function isSeenSilentOutput(text: string): boolean {
    const rest = (text || '').split(SEEN_SILENT_MARK).join('').trim();
    return rest === '' || /^[\p{P}\p{S}\s]+$/u.test(rest);
}

export function findSeenTargetMessageId(messages: readonly Message[]): number | null {
    for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i];
        if (msg.role === 'user' && typeof msg.id === 'number') return msg.id;
    }
    return null;
}

export function getMessageSeenNoReply(msg: Message): SeenNoReplyInfo | null {
    const info = (msg.metadata as any)?.seenNoReply;
    if (!info || typeof info !== 'object') return null;
    if (typeof info.mood !== 'string' || typeof info.reason !== 'string') return null;
    return {
        turnId: typeof info.turnId === 'string' ? info.turnId : String(msg.id),
        mood: info.mood,
        reason: info.reason,
        at: typeof info.at === 'number' ? info.at : msg.timestamp,
    };
}

export function buildSeenNoReplyMetadata(turnId: string, mood: string, reason: string, at: number) {
    return { seenNoReply: { turnId, mood, reason, at } satisfies SeenNoReplyInfo };
}

export function stripSeenNoReplyMetadata(metadata: any, turnId?: string): any {
    const info = metadata?.seenNoReply;
    if (!info) return metadata;
    if (turnId && info.turnId !== turnId) return metadata;
    const { seenNoReply: _removed, ...rest } = metadata;
    return rest;
}
