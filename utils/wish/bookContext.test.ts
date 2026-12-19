import { describe, expect, it } from 'vitest';
import { buildWishBookContextText, workSummary } from './bookContext';
import { getLocalDateKey } from '../localDate';
import type { EssayRecord, WishWorkRecord } from './types';

const todayTs = (offsetMs = 0): number => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    return d.getTime() + offsetMs;
};
const TODAY = getLocalDateKey();

const essay = (over: Partial<EssayRecord> = {}): EssayRecord => ({
    id: 'es_1',
    charId: 'char-a',
    title: '冬夜',
    content: '窗外下着雪。',
    createdAt: todayTs(),
    updatedAt: todayTs(1000),
    ...over,
});

const work = (over: Partial<WishWorkRecord> = {}): WishWorkRecord => ({
    id: 'wk_1',
    charId: 'char-b',
    title: '圣诞树',
    kind: 'html',
    code: '<!doctype html><html><body><canvas id="secret-canvas"></canvas></body></html>',
    createdAt: todayTs(),
    updatedAt: todayTs(1000),
    ...over,
});

describe('buildWishBookContextText', () => {
    it('空本子不注入', () => {
        expect(buildWishBookContextText({ essays: [], works: [], characters: [], userName: '小陈' })).toBe('');
    });

    it('随笔全文与便签都放进上下文，不截断，并标出是「随笔」App 的内容', () => {
        const longBody = '雪'.repeat(600);
        const text = buildWishBookContextText({
            essays: [essay({
                content: longBody,
                notes: [
                    { id: 'n1', authorId: 'user', content: '这句真好', createdAt: todayTs(2000) },
                    { id: 'n2', authorId: 'char-b', content: '我也觉得', createdAt: todayTs(3000) },
                ],
            })],
            works: [],
            characters: [{ id: 'char-a', name: '王愿' }, { id: 'char-b', name: 'Sully' }],
            userName: '小陈',
        });
        expect(text).toContain(longBody);
        expect(text).toContain('《冬夜》');
        expect(text).toContain('作者：王愿');
        expect(text).toContain('手机 App「随笔」');
        expect(text).toContain('小陈（');
        expect(text).toContain('这句真好');
        expect(text).toContain('Sully（');
        expect(text).toContain('我也觉得');
    });

    it('只放当天写下或当天更新过的随笔，旧随笔不进聊天上下文', () => {
        const oldTs = todayTs(-3 * 24 * 60 * 60 * 1000);
        const text = buildWishBookContextText({
            essays: [
                essay({ id: 'old', title: '上个月那篇', content: '旧内容不该出现', createdAt: oldTs, updatedAt: oldTs }),
                essay({ id: 'new', title: '今天写的', content: '今天的内容', createdAt: todayTs(), updatedAt: todayTs() }),
                essay({ id: 'edited', title: '今天改的旧篇', content: '今天改过的内容', createdAt: oldTs, updatedAt: todayTs(500) }),
            ],
            works: [],
            characters: [],
            userName: '小陈',
        });
        expect(text).toContain('《今天写的》');
        expect(text).toContain('今天的内容');
        expect(text).toContain('《今天改的旧篇》');
        expect(text).toContain('今天改过的内容');
        expect(text).not.toContain('《上个月那篇》');
        expect(text).not.toContain('旧内容不该出现');
    });

    it('今天没写随笔时不注入随笔段（即使有旧随笔）', () => {
        const oldTs = todayTs(-3 * 24 * 60 * 60 * 1000);
        const text = buildWishBookContextText({
            essays: [essay({ createdAt: oldTs, updatedAt: oldTs })],
            works: [],
            characters: [],
            userName: '小陈',
        });
        expect(text).toBe('');
    });

    it('较多今日随笔按更新倒序排列', () => {
        const text = buildWishBookContextText({
            essays: [
                essay({ id: 'old', title: '旧篇', updatedAt: todayTs(-2000) }),
                essay({ id: 'new', title: '新篇', updatedAt: todayTs(2000) }),
            ],
            works: [],
            characters: [],
            userName: '小陈',
        });
        expect(text.indexOf('《新篇》')).toBeLessThan(text.indexOf('《旧篇》'));
    });

    it('愿造所只给主题和说明，不把代码放进上下文，并标出是「愿造所」App 的内容', () => {
        const text = buildWishBookContextText({
            essays: [],
            works: [work({ note: '会飘雪的圣诞树小场景' })],
            characters: [{ id: 'char-b', name: 'Sully' }],
            userName: '小陈',
        });
        expect(text).toContain('手机 App「愿造所」');
        expect(text).toContain('《圣诞树》');
        expect(text).toContain('Sully');
        expect(text).toContain('会飘雪的圣诞树小场景');
        expect(text).not.toContain('secret-canvas');
        expect(text).not.toContain('<!doctype html>');
    });

    it('没写说明的作品从页面标题或画面文字里取主题', () => {
        const titled = work({ note: '', code: '<!doctype html><html><head><title>雪夜绿蝶</title></head><body><canvas></canvas></body></html>' });
        expect(workSummary(titled)).toContain('雪夜绿蝶');
        expect(workSummary(titled)).not.toContain('<canvas');
        const plain = work({ note: '', code: '<html><body><h1>圣诞快乐</h1><script>const secret="leak-me";</script></body></html>' });
        expect(workSummary(plain)).toContain('圣诞快乐');
        expect(workSummary(plain)).not.toContain('leak-me');
        const js = work({ kind: 'js', note: '', code: 'const secretCanvas = 1;' });
        expect(workSummary(js)).toBe('（没写说明）');
        expect(workSummary(js)).not.toContain('secretCanvas');
    });

    it('显式传入日期时按传入的本地日过滤', () => {
        const text = buildWishBookContextText({
            essays: [essay({ title: '某天写的', createdAt: todayTs(), updatedAt: todayTs() })],
            works: [],
            characters: [],
            userName: '小陈',
            todayKey: TODAY,
        });
        expect(text).toContain('《某天写的》');
    });
});
