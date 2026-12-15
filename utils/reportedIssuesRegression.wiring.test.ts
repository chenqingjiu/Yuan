import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (relative: string): string => readFileSync(
    fileURLToPath(new URL(relative, import.meta.url)),
    'utf8',
).replace(/\r\n?/g, '\n');

describe('用户反馈回归保护', () => {
    it('统一请求出口会在发送前修正 Claude 超范围温度', () => {
        const osContext = read('../context/OSContext.tsx');

        expect(osContext).toContain('clampClaudeTemperature(parsed)');
        expect(osContext.indexOf('clampClaudeTemperature(parsed)')).toBeLessThan(osContext.indexOf('await fetchLlm(sendArgs[0], sendArgs[1]'));
    });

    it('静态 PNG 触摸反馈不再按情绪 key 重挂载图片或重播闪白动画', () => {
        const portrait = read('../components/os/StaticCompanionPortrait.tsx');
        const home = read('../components/os/CompanionHome.tsx');

        expect(portrait).not.toContain('key={`${value}-${expressionKey}`}');
        expect(portrait).not.toContain('companion-static-expression-in');
        expect(home).not.toContain('staticExpressionKey');
    });

    it('聊天翻译支持按角色保存直接展开模式，并在气泡内同时渲染原文和译文', () => {
        const chat = read('../apps/Chat.tsx');
        const modals = read('../components/chat/ChatModals.tsx');
        const item = read('../components/chat/MessageItem.tsx');

        expect(chat).toContain('chat_translate_expanded_${activeCharacterId}');
        const picker = read('../components/chat/TranslationStylePicker.tsx');
        expect(modals).toContain('<TranslationStylePicker value={translationExpanded ? translationStyle');
        expect(picker).toContain("['bubble', '同时展开'");
        expect(item).toContain('showExpandedTranslation');
        expect(item).toContain('{renderContent(langBContent)}');
    });
});
