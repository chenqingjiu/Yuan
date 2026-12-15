import type { Message } from '../types';
import { isVisibleChatMessage } from './chatMessageVisibility';

const validTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** 旧剧场副本的设定时间不是现实收发时间，未打标时不能当作可靠时间戳。 */
export const hasReliableMessageTimestamp = (message: Message): boolean => (
    message.metadata?.source !== 'story_theater_memory'
    || (message.metadata.theaterTimestampVersion === 1
        && validTime(message.metadata.theaterReceivedAt)
        && message.timestamp === message.metadata.theaterReceivedAt)
);

/**
 * 上下文按时间戳排序，界面按 id 排序。id 早于待回复输入、却排到它后面的记录，时间戳一定
 * 晚于写入时刻，按 id 挪回原来那一轮，保证用户刚发的话在请求末尾。
 * 家园记录例外：同一条记录会原地追加之后发生的事件，按 id 挪会把新事件塞回记录创建时的位置。
 */
export const protectPendingChatTurn = (messages: Message[]): Message[] => {
    const online = messages.filter(message => (message.role === 'user' || message.role === 'assistant') && isVisibleChatMessage(message)
        && !(message.role === 'assistant' && message.metadata?.activeMsg2?.taskId != null));
    const latest = online.reduce<Message | undefined>((last, message) => !last || message.id > last.id ? message : last, undefined);
    if (latest?.role !== 'user') return messages;
    const lastReplyId = online.reduce((id, message) => message.role === 'assistant' && message.id < latest.id ? Math.max(id, message.id) : id, 0);
    const isPendingInput = (message: Message) => message.role === 'user' && isVisibleChatMessage(message)
        && message.id > lastReplyId && message.id <= latest.id;
    const pendingIndex = messages.findIndex(isPendingInput);
    if (pendingIndex < 0) return messages;
    let newestPendingSeen = 0;
    const displaced = messages.slice(pendingIndex).filter(message => {
        if (isPendingInput(message)) { newestPendingSeen = Math.max(newestPendingSeen, message.id); return false; }
        if (message.metadata?.source === 'story_theater_memory') return message.id < latest.id;
        return message.metadata?.source !== 'home' && message.id < newestPendingSeen;
    });
    if (!displaced.length) return messages;
    const moved = new Set(displaced);
    const ordered = messages.filter(message => !moved.has(message));
    for (const row of [...displaced].sort((left, right) => left.id - right.id)) {
        const nextIndex = ordered.findIndex(message => message.id > row.id);
        ordered.splice(nextIndex < 0 ? ordered.length : nextIndex, 0, row);
    }
    return ordered;
};
