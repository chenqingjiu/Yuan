import type { CharacterProfile, UserProfile } from '../types';

export interface ThinkingChainSettings {
    enabled: boolean;
    customPrompt?: string;
    /** 仅保留旧存档字段兼容；默认心象已不再发送内置提示词。 */
    mode?: CharacterProfile['thinkingChainPromptMode'];
}

export type ThinkingPromptCharacter = Pick<CharacterProfile,
    'showThinkingChain' | 'thinkingChainPromptScope' | 'thinkingChainPromptMode' | 'thinkingChainCustomPrompt'>;

export function getThinkingChainSettings(char: ThinkingPromptCharacter, user?: Pick<UserProfile, 'thinkingChainPrompt'>) {
    const hasLegacyPrompt = !!char.thinkingChainCustomPrompt?.trim() || !!char.thinkingChainPromptMode;
    const scope = char.thinkingChainPromptScope ?? (hasLegacyPrompt ? 'character' : 'space');
    const prompt = scope === 'character'
        ? { mode: char.thinkingChainPromptMode, customPrompt: char.thinkingChainCustomPrompt }
        : user?.thinkingChainPrompt;
    return { enabled: !!char.showThinkingChain, scope, mode: prompt?.mode ?? 'replace', customPrompt: prompt?.customPrompt ?? '' };
}

/**
 * 心象默认原样展示模型的原生思考：不发送任何内置提示词。
 * 只有用户自己填写了心象提示词时，才返回那段自定义要求。
 */
export function buildThinkingChainPrompt(
    _charName: string, _userName: string, settings: ThinkingChainSettings,
    _extraHeading = '## 用户对内心独白的额外要求',
): string {
    if (!settings.enabled) return '';
    return settings.customPrompt?.trim() || '';
}
