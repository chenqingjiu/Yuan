import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { CharacterProfile, UserProfile } from '../../types';

const { injectMemoryPalaceMock, callFanwaiLLMMock } = vi.hoisted(() => ({
    injectMemoryPalaceMock: vi.fn(async (char: any, _msgs: any, _hint: any, _userName: any) => {
        char.roomPlatesInjection = '【门牌】我们的房间';
        char.memoryPalaceInjection = '【记忆】去年夏天一起去海边';
    }),
    callFanwaiLLMMock: vi.fn(async (_prompt: string, ..._rest: any[]) => '【标题】海边的风\n【正文】还记得那天海风很咸。\n【要点】一起去了海边'),
}));

vi.mock('../memoryPalace/pipeline', () => ({ injectMemoryPalace: injectMemoryPalaceMock }));
vi.mock('../fanwaiGenerator', () => ({ callFanwaiLLM: callFanwaiLLMMock }));

import { buildLetterPrompt, generateLetter } from './generator';

const char = {
    id: 'char-1',
    name: '王愿',
    memoryPalaceEnabled: true,
    systemPrompt: '温柔',
    memories: [],
} as unknown as CharacterProfile;

const user = { name: '陈爽娜' } as UserProfile;

const opts = {
    occasion: { name: '生日', label: '你的生日', tier: 'core' as const },
    date: '2026-12-24',
};

beforeEach(() => {
    injectMemoryPalaceMock.mockClear();
    callFanwaiLLMMock.mockClear();
});

describe('来信记忆宫殿召回', () => {
    it('buildLetterPrompt 注入召回往事', () => {
        const prompt = buildLetterPrompt(char, user, { ...opts, memoryRecall: '【记忆】去年一起去海边' });
        expect(prompt).toContain('记忆宫殿里翻出来的往事');
        expect(prompt).toContain('【记忆】去年一起去海边');
    });

    it('没有召回时不注入空段', () => {
        const prompt = buildLetterPrompt(char, user, opts);
        expect(prompt).not.toContain('记忆宫殿里翻出来的往事');
    });

    it('generateLetter 先召回宫殿再把召回文本写进写信 prompt', async () => {
        const res = await generateLetter(char, user, opts, {
            baseUrl: 'https://api.example.com/v1',
            apiKey: 'sk-test',
            model: 'test-model',
        });
        expect(res.ok).toBe(true);
        expect(injectMemoryPalaceMock).toHaveBeenCalledTimes(1);
        const prompt = callFanwaiLLMMock.mock.calls[0][0] as string;
        expect(prompt).toContain('【门牌】我们的房间');
        expect(prompt).toContain('【记忆】去年夏天一起去海边');
        expect(prompt).toContain('生日');
    });

    it('宫殿关闭时不把召回文本带进 prompt', async () => {
        const disabled = { ...char, memoryPalaceEnabled: false };
        const res = await generateLetter(disabled, user, opts, {
            baseUrl: 'https://api.example.com/v1',
            apiKey: 'sk-test',
            model: 'test-model',
        });
        expect(res.ok).toBe(true);
        const prompt = callFanwaiLLMMock.mock.calls[0][0] as string;
        expect(prompt).not.toContain('记忆宫殿里翻出来的往事');
    });
});
