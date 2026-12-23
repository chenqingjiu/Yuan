import { describe, it, expect } from 'vitest';
import {
    SEEN_SILENT_MARK,
    SEEN_NO_REPLY_TOOL_NAME,
    buildSeenNoReplyMetadata,
    findSeenTargetMessageId,
    getMessageSeenNoReply,
    isSeenSilentOutput,
    parseSeenNoReplyArgs,
    stripSeenNoReplyMetadata,
} from './seenNoReply';
import type { Message } from '../types';

const msg = (id: number, role: 'user' | 'assistant', metadata?: any): Message => ({
    id, charId: 'c1', role, type: 'text', content: 'hi', timestamp: 1000 + id, metadata,
});

describe('seen_no_reply 参数校验', () => {
    it('心情词和原因都非空才算数，超长截断', () => {
        expect(parseSeenNoReplyArgs({ mood: '不开心', reason: '你说了要早点睡的' }))
            .toEqual({ mood: '不开心', reason: '你说了要早点睡的' });
        expect(parseSeenNoReplyArgs({ mood: '   ', reason: '累了' })).toBeNull();
        expect(parseSeenNoReplyArgs({ mood: '累', reason: '  ' })).toBeNull();
        expect(parseSeenNoReplyArgs({ mood: '一二三四五六七八九十十一', reason: '理'.repeat(80) }))
            .toEqual({ mood: '一二三四五六七八九十', reason: '理'.repeat(60) });
    });

    it('缺少字段或非字符串直接拒绝', () => {
        expect(parseSeenNoReplyArgs(null)).toBeNull();
        expect(parseSeenNoReplyArgs({ mood: '累' })).toBeNull();
        expect(parseSeenNoReplyArgs({ mood: 1, reason: '累' })).toBeNull();
    });

    it('工具名与静默标记固定', () => {
        expect(SEEN_NO_REPLY_TOOL_NAME).toBe('seen_no_reply');
        expect(isSeenSilentOutput(SEEN_SILENT_MARK)).toBe(true);
    });
});

describe('静默输出识别', () => {
    it('去掉标记后只剩标点或空白都当静默', () => {
        expect(isSeenSilentOutput(`${SEEN_SILENT_MARK}。`)).toBe(true);
        expect(isSeenSilentOutput('...')).toBe(true);
        expect(isSeenSilentOutput('')).toBe(true);
        expect(isSeenSilentOutput(`${SEEN_SILENT_MARK}嗯`)).toBe(false);
        expect(isSeenSilentOutput('我回你一句')).toBe(false);
    });
});

describe('已读记录的挂载与作废', () => {
    it('挂在一组用户消息的最后一句上', () => {
        const history = [msg(1, 'user'), msg(2, 'user'), msg(3, 'assistant')];
        expect(findSeenTargetMessageId(history)).toBe(2);
    });

    it('写入后可读出心情词和原因，同一轮写正文时按 turnId 作废', () => {
        const metadata = buildSeenNoReplyMetadata('turn_01', '不开心', '你说了要早点睡的', 42);
        const user = msg(2, 'user', metadata);
        expect(getMessageSeenNoReply(user)).toEqual({
            turnId: 'turn_01', mood: '不开心', reason: '你说了要早点睡的', at: 42,
        });
        expect(stripSeenNoReplyMetadata(metadata, 'turn_01')).toEqual({});
        expect(stripSeenNoReplyMetadata(metadata, 'turn_02')).toEqual(metadata);
        expect(getMessageSeenNoReply(msg(3, 'user'))).toBeNull();
    });
});
