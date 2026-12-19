import { describe, expect, it } from 'vitest';
import { buildWishBookContextText, workSummary } from './bookContext';
import type { EssayRecord, WishWorkRecord } from './types';

const essay = (over: Partial<EssayRecord> = {}): EssayRecord => ({
    id: 'es_1',
    charId: 'char-a',
    title: '冬夜',
    content: '窗外下着雪。',
    createdAt: 1000,
    updatedAt: 2000,
    ...over,
});

const work = (over: Partial<WishWorkRecord> = {}): WishWorkRecord => ({
    id: 'wk_1',
    charId: 'char-b',
    title: '圣诞树',
    kind: 'html',
    code: '<!doctype html><html><body><canvas id="secret-canvas"></canvas></body></html>',
    createdAt: 1000,
    updatedAt: 2000,
    ...over,
});

describe('buildWishBookContextText', () => {
    it('空本子不注入', () => {
        expect(buildWishBookContextText({ essays: [], works: [], characters: [], userName: '小陈' })).toBe('');
    });

    it('随笔全文与便签都放进上下文，不截断', () => {
        const longBody = '雪'.repeat(600);
        const text = buildWishBookContextText({
            essays: [essay({
                content: longBody,
                notes: [
                    { id: 'n1', authorId: 'user', content: '这句真好', createdAt: 3000 },
                    { id: 'n2', authorId: 'char-b', content: '我也觉得', createdAt: 4000 },
                ],
            })],
            works: [],
            characters: [{ id: 'char-a', name: '王愿' }, { id: 'char-b', name: 'Sully' }],
            userName: '小陈',
        });
        expect(text).toContain(longBody);
        expect(text).toContain('《冬夜》');
        expect(text).toContain('作者：王愿');
        expect(text).toContain('小陈（');
        expect(text).toContain('这句真好');
        expect(text).toContain('Sully（');
        expect(text).toContain('我也觉得');
    });

    it('较多随笔按更新倒序排列', () => {
        const text = buildWishBookContextText({
            essays: [
                essay({ id: 'old', title: '旧篇', updatedAt: 1000 }),
                essay({ id: 'new', title: '新篇', updatedAt: 9000 }),
            ],
            works: [],
            characters: [],
            userName: '小陈',
        });
        expect(text.indexOf('《新篇》')).toBeLessThan(text.indexOf('《旧篇》'));
    });

    it('愿造所只给主题和说明，不把代码放进上下文', () => {
        const text = buildWishBookContextText({
            essays: [],
            works: [work({ note: '会飘雪的圣诞树小场景' })],
            characters: [{ id: 'char-b', name: 'Sully' }],
            userName: '小陈',
        });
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
});
