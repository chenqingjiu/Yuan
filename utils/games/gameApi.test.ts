import { afterEach, describe, expect, it, vi } from 'vitest';
import { callGameApi, type ApiEndpoint } from './gameApi';
import { MIN_FIXED_OUTPUT_TOKENS } from '../outputLimit';

const replied = (content: string) => new Response(JSON.stringify({
    choices: [{ message: { content }, finish_reason: 'stop' }],
}), { status: 200, headers: { 'content-type': 'application/json' } });

const endpoint = (extra: Partial<ApiEndpoint> = {}): ApiEndpoint => ({
    baseUrl: 'https://example.test/v1',
    apiKey: 'sk-test',
    model: 'gemini-3-pro-neon',
    ...extra,
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('游戏短台词请求', () => {
    it('写死的小上限抬到公共下限，带思考的模型不会把额度全用在思考上', async () => {
        const bodies: any[] = [];
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
            bodies.push(JSON.parse(init.body));
            return replied('好');
        }));

        const res = await callGameApi(endpoint(), endpoint(), false, {
            system: '牌桌上接一句',
            messages: [{ role: 'user', content: '你牌好吗' }],
            temperature: 0.95,
            maxTokens: 512,
            purpose: '斗地主牌桌聊天',
        });

        expect(res.ok).toBe(true);
        expect(bodies).toHaveLength(1);
        expect(bodies[0].max_tokens).toBe(MIN_FIXED_OUTPUT_TOKENS);
        // 短台词默认最低档思考，接口不认时由思考参数兼容层去掉重发
        expect(bodies[0].reasoning_effort).toBe('low');
        expect(bodies[0].temperature).toBe(0.95);
    });

    it('API 里指定了推理强度就按指定的发', async () => {
        const bodies: any[] = [];
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
            bodies.push(JSON.parse(init.body));
            return replied('行');
        }));

        await callGameApi(endpoint({ reasoningEffort: 'high' }), endpoint({ reasoningEffort: 'high' }), false, {
            messages: [{ role: 'user', content: '在吗' }],
            maxTokens: 60,
        });

        expect(bodies[0].reasoning_effort).toBe('high');
        expect(bodies[0].max_tokens).toBe(MIN_FIXED_OUTPUT_TOKENS);
    });

    it('主 API 快照会带上推理强度', async () => {
        const bodies: any[] = [];
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
            bodies.push(JSON.parse(init.body));
            return replied('嗯');
        }));

        const main = endpoint({ reasoningEffort: 'medium' });
        await callGameApi(main, main, false, {
            messages: [{ role: 'user', content: '测一下' }],
            temperature: 0.95,
            maxTokens: 8000,
        });
        expect(bodies[0].reasoning_effort).toBe('medium');
        expect(bodies[0].max_tokens).toBe(8000);
    });
});
