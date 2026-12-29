import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatPrompts } from './chatPrompts';
import { buildChatRequestPayload } from './chatRequestPayload';
import type { CharacterProfile, Message, UserProfile } from '../types';

// 检查实际请求：若历史时间戳或开场提示绕过开关，这些用例必须失败。
const user = { name: '小明', bio: '' } as UserProfile;
const now = new Date(2026, 9, 2, 2, 17);
const storyTime = '2099年夏天早上八点';
const makeChar = (chatTimeOn?: boolean): CharacterProfile => ({
    id: 'time-awareness-request', name: '小白', avatar: '', description: '',
    systemPrompt: `剧情时间是${storyTime}。`, memories: [],
    timeAwarenessEnabled: chatTimeOn,
} as CharacterProfile);
const makeHistory = (): Message[] => [
    { id: 1, charId: 'time-awareness-request', role: 'assistant', type: 'text',
        content: '我们一起出发吧。', timestamp: new Date(2026, 9, 2, 0, 17).getTime(),
        metadata: { source: 'chat' } },
    { id: 2, charId: 'time-awareness-request', role: 'user', type: 'text',
        content: `现在是${storyTime}，继续聊聊。`, timestamp: now.getTime() },
];
const textOf = (messages: Array<{ content: any }>): string => messages
    .map(message => typeof message.content === 'string' ? message.content : JSON.stringify(message.content))
    .join('\n');

beforeEach(() => { vi.useFakeTimers({toFake:['Date']}); vi.setSystemTime(now); });
afterEach(() => vi.useRealTimers());

describe.each([
    { chatTimeOn: false },
    { chatTimeOn: true },
])('时间开关：聊天=$chatTimeOn', ({ chatTimeOn }) => {
    it('线上完整请求只跟随聊天开关，且保留剧情原文与消息存档', async () => {
        const history = makeHistory();
        const original = structuredClone(history);
        const payload = await buildChatRequestPayload({
            scene: 'chat.private',
            char: makeChar(chatTimeOn), userProfile: user,
            groups: [], emojis: [], categories: [], historyMsgs: history, contextLimit: 20,
        });
        const text = textOf(payload.fullMessages);
        expect(text.includes('[2026-10-02 02:17]')).toBe(chatTimeOn);
        expect(text.includes('### 当前时间 (Now)')).toBe(chatTimeOn);
        expect(text.includes('距离上一条消息')).toBe(chatTimeOn);
        expect(text).toContain(storyTime);
        expect(history).toEqual(original);
    });
});

it.each([
    { type: 'text', content: '2099-07-01 08:00 出发。' },
    { type: 'image', content: 'https://example.com/story.jpg' },
    { type: 'image', content: 'https://example.com/story.jpg', metadata: { visionDescription: '画面里是八点的钟。' } },
    { type: 'interaction', content: '' },
    { type: 'html_card', content: '{"title":"行程","content":"早上八点出发"}' },
] as Partial<Message>[])('关闭感知也遮住 $type 消息的时间戳', override => {
    const message = { ...makeHistory()[1], ...override };
    const { apiMessages } = ChatPrompts.buildMessageHistory(
        [message], 20, makeChar(false), user, [], undefined, { useVisionDescriptions: true },
    );
    const text = textOf(apiMessages);
    expect(text).not.toContain('[2026-10-02 02:17]');
    if (override.type === 'text') expect(text).toContain(override.content);
    if (override.type === 'image' && !override.metadata) expect(text).toContain(override.content);
    if (override.metadata?.visionDescription) expect(text).toContain(override.metadata.visionDescription);
});
