import { describe, it, expect } from 'vitest';
import { buildThinkingChainPrompt, getThinkingChainSettings } from './thinkingChainPrompt';

describe('心象 · 默认原生思考', () => {
    it('开启心象但未填写提示词时，不发送任何心象提示词', () => {
        const settings = getThinkingChainSettings({ showThinkingChain: true });
        expect(settings).toMatchObject({ enabled: true, mode: 'replace', customPrompt: '' });
        expect(buildThinkingChainPrompt('阿澈', '小夏', settings)).toBe('');
    });

    it('旧存档的追加模式且未填写提示词时，也不再发送默认提示词', () => {
        const settings = getThinkingChainSettings({ showThinkingChain: true, thinkingChainPromptMode: 'append' });
        expect(buildThinkingChainPrompt('阿澈', '小夏', settings)).toBe('');
    });

    it('关闭心象时不发送任何提示词', () => {
        const settings = getThinkingChainSettings({ showThinkingChain: false, thinkingChainCustomPrompt: '只写当下心情' });
        expect(buildThinkingChainPrompt('阿澈', '小夏', settings)).toBe('');
    });

    it('用户自己填写提示词时只发送自定义内容', () => {
        const settings = getThinkingChainSettings({ showThinkingChain: true, thinkingChainPromptMode: 'append', thinkingChainCustomPrompt: '只写当下心情' });
        expect(buildThinkingChainPrompt('阿澈', '小夏', settings)).toBe('只写当下心情');
    });

    it('跟随共用设置时取共用的自定义提示词，角色专属草稿不生效', () => {
        const user = { thinkingChainPrompt: { mode: 'replace' as const, customPrompt: '共用要求' } };
        const shared = getThinkingChainSettings({ showThinkingChain: true, thinkingChainPromptScope: 'space', thinkingChainCustomPrompt: '角色草稿' }, user);
        expect(buildThinkingChainPrompt('阿澈', '小夏', shared)).toBe('共用要求');
        const own = getThinkingChainSettings({ showThinkingChain: true, thinkingChainPromptScope: 'character', thinkingChainCustomPrompt: '角色草稿' }, user);
        expect(buildThinkingChainPrompt('阿澈', '小夏', own)).toBe('角色草稿');
    });
});
