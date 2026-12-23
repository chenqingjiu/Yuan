import { describe, expect, it } from 'vitest';
import { ChatPrompts } from './chatPrompts';
import type { CharacterProfile, Message, UserProfile } from '../types';

const char = { id: 'c1', name: '王愿' } as CharacterProfile;
const user = { name: '糯米' } as UserProfile;

const shareMessage = (fullText: string, role: 'user' | 'assistant' = 'user'): Message => ({
    id: 1,
    charId: 'c1',
    role,
    type: 'rss_share',
    content: '分享了《一篇长文》',
    timestamp: Date.now() - 60_000,
    metadata: {
        rssShare: {
            title: '一篇长文',
            feed: '阮一峰·科技爱好者周刊',
            category: '科技',
            kind: 'site',
            link: 'https://example.com/article',
            summary: '简短摘要',
            fullText,
            thought: '挺有意思',
            sharedByUser: role === 'user',
        },
    },
} as any);

describe('愿闻分享卡片注入正文全文', () => {
    it('用户分享带全文时，角色读到正文而不是被告知只能看摘要', () => {
        const body = '文章正文里的具体细节，第三段提到了一盏蓝色的灯。';
        const { apiMessages } = ChatPrompts.buildMessageHistory([shareMessage(body)], 10, char, user, []);
        const payload = JSON.stringify(apiMessages);
        expect(payload).toContain(body);
        expect(payload).toContain('你已读完全文');
        expect(payload).not.toContain('别假装看过链接里的原文');
    });

    it('抓不到正文时仍保留摘要与不编造提示', () => {
        const { apiMessages } = ChatPrompts.buildMessageHistory([shareMessage('')], 10, char, user, []);
        const payload = JSON.stringify(apiMessages);
        expect(payload).toContain('简短摘要');
        expect(payload).toContain('别假装看过链接里的原文');
    });

    it('正文被截断时不声称已读完全文，并禁止编造未拿到的部分', () => {
        const msg = shareMessage('文章开头部分');
        (msg.metadata as any).rssShare.fullTextTruncated = true;
        const { apiMessages } = ChatPrompts.buildMessageHistory([msg], 10, char, user, []);
        const payload = JSON.stringify(apiMessages);
        expect(payload).toContain('原文过长，以下为前面部分');
        expect(payload).toContain('没拿到的内容不要编造');
        expect(payload).not.toContain('你已读完全文');
    });

    it('角色自己分享给用户的卡片也带着正文', () => {
        const body = '这是我读到的正文细节，关于旧书店的窗。';
        const { apiMessages } = ChatPrompts.buildMessageHistory([shareMessage(body, 'assistant')], 10, char, user, []);
        expect(JSON.stringify(apiMessages)).toContain(body);
    });
});
