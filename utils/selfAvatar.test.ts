import { describe, expect, it } from 'vitest';
import {
    appendSelfAvatarHistory,
    buildSelfAvatarGenPrompt,
    buildSelfAvatarPrompt,
    findSelfAvatarRequestInBubbles,
    parseSelfAvatarRequest,
    parseSelfAvatarRestore,
    SELF_AVATAR_HISTORY_MAX,
} from './selfAvatar';

describe('parseSelfAvatarRequest', () => {
    it('parses the fullwidth and halfwidth variants', () => {
        expect(parseSelfAvatarRequest('头像- 换成冬天的厚围巾和红帽子')).toEqual({
            desc: '换成冬天的厚围巾和红帽子',
            unlockFace: false,
        });
        expect(parseSelfAvatarRequest('头像：短发，笑得很欠')?.desc).toBe('短发，笑得很欠');
        expect(parseSelfAvatarRequest('\n头像— 白衬衫，手里拿着游戏手柄')?.desc).toBe('白衬衫，手里拿着游戏手柄');
    });

    it('keeps the description on its own line and stops at punctuation', () => {
        expect(parseSelfAvatarRequest('嗯，我想换一下。\n头像- 穿着居家毛衣，头发有点乱。回头给你看')?.desc)
            .toBe('穿着居家毛衣，头发有点乱');
    });

    it('does not match chat photo requests or ordinary text', () => {
        expect(parseSelfAvatarRequest('图片- 我站在阳台')).toBeNull();
        expect(parseSelfAvatarRequest('今天想去逛广场')).toBeNull();
        expect(parseSelfAvatarRequest('头像- ')).toBeNull();
    });

    it('detects explicit unlock-face intent and truncates long descriptions', () => {
        expect(parseSelfAvatarRequest('头像- 不锁脸，彻底换个新形象')?.unlockFace).toBe(true);
        const long = parseSelfAvatarRequest(`头像- ${'长'.repeat(300)}`);
        expect(long?.desc.length).toBe(160);
    });

    it('finds the latest request in a batch of bubbles', () => {
        const found = findSelfAvatarRequestInBubbles([
            { content: '先聊两句' },
            { content: '头像- 戴黑框眼镜' },
            { content: '不对，换一个。\n头像- 戴红围巾' },
        ]);
        expect(found?.desc).toBe('戴红围巾');
        expect(parseSelfAvatarRequest('不对，换成头像- 戴红围巾')).toBeNull();
    });
});

describe('parseSelfAvatarRestore', () => {
    it('recognizes the restore phrase on its own line', () => {
        expect(parseSelfAvatarRestore('嗯，还是换回上一张头像吧')).toBe(true);
        expect(parseSelfAvatarRestore('这会儿不想说话')).toBe(false);
    });
});

describe('buildSelfAvatarPrompt', () => {
    it('tells the character what his current avatar looks like', () => {
        const text = buildSelfAvatarPrompt({ avatarCaption: '白衬衫，笑得有点欠' });
        expect(text).toContain('白衬衫，笑得有点欠');
        expect(text).toContain('你自己挑的');
        expect(text).toContain('头像- 画面描述');
        expect(text).toContain('不锁脸');
    });

    it('handles first-time avatar and disabled switch', () => {
        expect(buildSelfAvatarPrompt({})).toContain('还没给自己挑过头像');
        expect(buildSelfAvatarPrompt({ selfAvatarEnabled: false, avatarCaption: '随便' })).toBe('');
    });
});

describe('buildSelfAvatarGenPrompt & history', () => {
    it('builds a portrait prompt from the character own words', () => {
        const text = buildSelfAvatarGenPrompt('王愿', '居家毛衣，头发有点乱');
        expect(text).toContain('王愿');
        expect(text).toContain('居家毛衣，头发有点乱');
        expect(text).toContain('个人头像');
    });

    it('caps history size and keeps insertion order', () => {
        let history: ReturnType<typeof appendSelfAvatarHistory> = [];
        for (let i = 0; i < SELF_AVATAR_HISTORY_MAX + 5; i++) {
            history = appendSelfAvatarHistory(history, { value: `data:${i}`, caption: `第${i}张`, at: i });
        }
        expect(history).toHaveLength(SELF_AVATAR_HISTORY_MAX);
        expect(history.at(-1)?.value).toBe(`data:${SELF_AVATAR_HISTORY_MAX + 4}`);
    });
});
