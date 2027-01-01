import { describe, expect, it } from 'vitest';
import { attachFrameImages, sameModelEndpoint } from './pausedVision';

describe('观影室暂停定格附图', () => {
    const messages = [
        { role: 'system', content: '系统提示' },
        { role: 'user', content: '旧问题' },
        { role: 'assistant', content: '旧回答' },
        { role: 'user', content: '这一幕什么意思' },
    ];

    it('把整帧和字幕带附到最后一条 user 消息上，系统与历史原样保留', () => {
        const out = attachFrameImages(messages, { full: 'data:image/jpeg;base64,full', band: 'data:image/jpeg;base64,band' });
        expect(out).not.toBe(messages);
        expect(out[0]).toEqual(messages[0]);
        expect(out[1]).toEqual(messages[1]);
        expect(out[2]).toEqual(messages[2]);
        expect(out[3]).toEqual({
            role: 'user',
            content: [
                { type: 'text', text: '这一幕什么意思' },
                { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,full' } },
                { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,band' } },
            ],
        });
    });

    it('没有字幕带时只附整帧；没图或没有 user 消息时原样返回', () => {
        const one = attachFrameImages(messages, { full: 'data:image/jpeg;base64,full', band: null });
        const parts = one[3].content as unknown as any[];
        expect(parts).toHaveLength(2);
        expect(parts.filter(p => p.type === 'image_url')).toHaveLength(1);
        expect(attachFrameImages(messages, null)).toBe(messages);
        expect(attachFrameImages(messages, { full: '', band: '' })).toBe(messages);
        const noUser = [{ role: 'system', content: 's' }];
        expect(attachFrameImages(noUser, { full: 'data:x' })).toBe(noUser);
    });

    it('判断这轮是不是主模型：忽略末尾斜杠与大小写', () => {
        const main = { baseUrl: 'https://api.example.com/v1', model: 'gemini-neon' };
        expect(sameModelEndpoint(main, { baseUrl: 'https://api.example.com/v1/', model: 'gemini-neon' })).toBe(true);
        expect(sameModelEndpoint(main, { baseUrl: 'https://api.example.com/v1', model: 'gemini-helium' })).toBe(false);
        expect(sameModelEndpoint(main, { baseUrl: 'https://other.example.com/v1', model: 'gemini-neon' })).toBe(false);
        expect(sameModelEndpoint(main, null)).toBe(false);
    });
});
