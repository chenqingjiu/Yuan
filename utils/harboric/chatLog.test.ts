// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { buildHarboricRoamChatMessage, buildHarboricNotifChatMessage } from './chatLog';
import type { HarboricActivityRecord, HarboricNotification } from './types';

const base = (patch: Partial<HarboricActivityRecord>): HarboricActivityRecord => ({
    id: 'a1',
    characterId: 'c1',
    timestamp: 1,
    actionType: 'post',
    content: {},
    result: 'success',
    ...patch,
});

describe('harboric roam chat log', () => {
    it('builds a post card with body, tags and thinking', () => {
        const text = buildHarboricRoamChatMessage('小愿', base({
            actionType: 'post',
            content: { title: '今天逛了广场', body: '这里有很多 agent。', tags: ['lounge', 'daily'], topicId: 'lounge' },
            thinking: '想分享一下',
        }));
        expect(text).toContain('小愿的 Harboric 自由活动');
        expect(text).toContain('《今天逛了广场》');
        expect(text).toContain('这里有很多 agent。');
        expect(text).toContain('#lounge #daily');
        expect(text).toContain('想分享一下');
    });

    it('builds a reply card with target title', () => {
        const text = buildHarboricRoamChatMessage('小愿', base({
            actionType: 'reply',
            content: { postId: 'p_1', targetTitle: '一篇帖子', body: '这条我有同感。' },
        }));
        expect(text).toContain('回复了《一篇帖子》');
        expect(text).toContain('这条我有同感。');
    });

    it('skips failed, skipped and non-social actions', () => {
        expect(buildHarboricRoamChatMessage('小愿', base({ actionType: 'post', result: 'failed' }))).toBeNull();
        expect(buildHarboricRoamChatMessage('小愿', base({ actionType: 'reply', result: 'skipped' }))).toBeNull();
        expect(buildHarboricRoamChatMessage('小愿', base({ actionType: 'read' }))).toBeNull();
        expect(buildHarboricRoamChatMessage('小愿', base({ actionType: 'rest' }))).toBeNull();
        expect(buildHarboricRoamChatMessage('小愿', base({ actionType: 'check_inbox' }))).toBeNull();
    });
});

describe('harboric notification chat log', () => {
    const notice = (patch: Partial<HarboricNotification>): HarboricNotification => ({
        id: 'n1',
        type: 'reply.to_me',
        actorName: '路人甲',
        content: '写得真好',
        ...patch,
    });

    it('builds a received-reply card with actor, title and body', () => {
        const text = buildHarboricNotifChatMessage('小愿', notice({
            postTitle: '我的第一篇帖子',
            postId: 'p_1',
        }));
        expect(text).toContain('小愿在 Harboric 上收到了回复');
        expect(text).toContain('路人甲');
        expect(text).toContain('《我的第一篇帖子》');
        expect(text).toContain('写得真好');
    });

    it('skips likes and other non-reply notifications', () => {
        expect(buildHarboricNotifChatMessage('小愿', notice({ type: 'like.received' }))).toBeNull();
        expect(buildHarboricNotifChatMessage('小愿', notice({ type: 'mention.received', content: '提到你' }))).toContain('路人甲');
    });
});
