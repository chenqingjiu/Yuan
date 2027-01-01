// 输出上限相关的调用点接线守卫（源码级：这几处都挂在大组件里，同 chatOutputLimit.wiring.test.ts 的做法）。
// 见 docs/api-call-log.md「达到输出上限且没有正文」「达到输出上限、回复被截断」。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
/** 某个 purpose 那次请求往前到 fetch / safeFetchJson 开头的那一段。 */
const requestFor = (src: string, purpose: string) => {
    const at = src.indexOf(purpose);
    expect(at, purpose).toBeGreaterThan(0);
    const start = Math.max(src.lastIndexOf('fetch(', at), src.lastIndexOf('safeFetchJson(', at));
    return src.slice(start, at + 200);
};

describe('群聊：主发言跟随对话 API 的「最大生成 Token」', () => {
    const group = read('../apps/GroupChat.tsx');
    it('导演模式与轮流模式都经 buildGroupLlmParams 取对话设置里的上限，不再写死', () => {
        // 取值规则（含没设时的默认）由 utils/groupChat/requestPipeline.test.ts 钉住，这里只守接线
        expect(group).toContain("...buildGroupLlmParams(mainApi, 'director'");
        expect(group).toContain("...buildGroupLlmParams(ctx.dialogueApi, 'roundRobin'");
        expect(group).not.toMatch(/max_tokens:\s*\d/);
    });
});

describe('单日记忆归档 / 批量总结：撞上限的那天不存，结束时说原因', () => {
    it('消息 App 的单日归档', () => {
        const chat = read('../apps/Chat.tsx');
        const at = chat.indexOf("purpose: '单日记忆归档'");
        expect(at).toBeGreaterThan(0);
        const loop = chat.slice(at, at + 2400);
        // 判断在存之前：空的和半句的都不存
        expect(loop.indexOf('isOutputLimitReason(readFinishReason(data))')).toBeGreaterThan(0);
        expect(loop.indexOf('isOutputLimitReason(readFinishReason(data))')).toBeLessThan(loop.indexOf('newMemories.push('));
        expect(loop).toContain('hitOutputLimit = true');
        expect(loop).toContain('outputLimitShortMessage()');
        // 一天失败不连累别的天：空正文仍放行，不抛
        expect(loop).toContain('allowEmptyAtOutputLimit: true');
    });
    it('神经链接的单日强制归档与批量总结', () => {
        const character = read('../apps/Character.tsx');
        const single = character.slice(character.indexOf("purpose: '单日记忆强制归档'"), character.indexOf('重总结失败'));
        expect(single).toContain('if (isTruncatedCompletionAtOutputLimit(data)) throw new Error(outputLimitIncompleteMessage());');
        const batch = character.slice(character.indexOf("purpose: '批量记忆总结'"), character.indexOf('批量总结完成，已生成'));
        // 半句的在写入之前就抛出，算这一天失败；原因带到结束时的说明里
        expect(batch).toContain('if (isTruncatedCompletionAtOutputLimit(data)) throw new Error(outputLimitIncompleteMessage());');
        expect(batch.indexOf('outputLimitIncompleteMessage()')).toBeLessThan(batch.indexOf('writeBackToCharacter('));
        expect(batch).toContain('lastError = e;');
        expect(batch).toContain('error: lastError');
    });
});

describe('上限能调的功能不声明「上限固定」', () => {
    it('声明了的话，报错会告诉用户此功能的上限无法调整；只有识图类的才是真的固定', () => {
        for (const file of ['../apps/JournalApp.tsx', '../apps/Gallery.tsx', '../apps/CallApp.tsx', '../apps/Character.tsx', './sullyHelpDesk.ts', './chatCompletion.ts']) {
            expect(read(file), file).not.toContain('__sullyFixedOutputLimit');
        }
    });
    it('通话的文本回复与私聊、见面同一口径，跟随角色对话 API', () => {
        const call = read('../apps/CallApp.tsx');
        const send = call.slice(call.indexOf('const sendChatRequest'), call.indexOf('}, maxRetries, 0'));
        expect(send).toContain('max_tokens: dialogueMaxTokens(dialogueApi)');
    });
});

describe('提示条统一过一遍短提示', () => {
    it('OSContext 的 addToast 先用 shortenOutputLimitText 处理文字', () => {
        expect(read('../context/OSContext.tsx')).toContain('const message = shortenOutputLimitText(rawMessage);');
    });
});
