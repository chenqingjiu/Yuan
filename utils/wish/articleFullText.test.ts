import { describe, expect, it, vi } from 'vitest';
import { normalizeArticleText, longestArticleBody, fetchFeedCandidates } from './rssClient';
import { fetchArticleFullText } from './articleFullText';
import { buildWakePrompt } from './engine';
import { extractWebpageContent } from '../webpageExtractor';

vi.mock('../webpageExtractor', () => ({ extractWebpageContent: vi.fn() }));

const extractMock = vi.mocked(extractWebpageContent);

const longBody = '正文第一句。'.repeat(140);

describe('wish article full text', () => {
    it('normalizes html into readable paragraphs', () => {
        const html = '<script>alert(1)</script><p>第一段 &amp; 更多</p><p>第二段<br/>续行</p>';
        expect(normalizeArticleText(html)).toBe('第一段 & 更多\n第二段\n续行');
        expect(longestArticleBody('短', html)).toBe(normalizeArticleText(html));
    });

    it('uses rss body directly when it already contains the article', async () => {
        extractMock.mockClear();
        const res = await fetchArticleFullText({ link: 'https://example.com/a', rssBody: `<p>${longBody}</p>` });
        expect(res.fullText.length).toBeGreaterThan(600);
        expect(res.fullText).toContain('正文第一句。');
        expect(extractMock).not.toHaveBeenCalled();
    });

    it('fetches the webpage body when the rss entry only has a short summary', async () => {
        extractMock.mockReset();
        extractMock.mockResolvedValueOnce({ content: longBody, truncated: false } as any);
        const res = await fetchArticleFullText({ link: 'https://example.com/a', rssBody: '一句话摘要' });
        expect(extractMock).toHaveBeenCalledWith('https://example.com/a');
        expect(res.fullText).toBe(longBody);
        expect(res.truncated).toBe(false);
    });

    it('falls back to the rss summary when the webpage cannot be fetched', async () => {
        extractMock.mockReset();
        extractMock.mockRejectedValueOnce(new Error('抓取失败'));
        const res = await fetchArticleFullText({ link: 'https://example.com/a', rssBody: '一句话摘要' });
        expect(res.fullText).toBe('');
    });

    it('keeps full text from rss2json responses', async () => {
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async () => new Response(JSON.stringify({
            status: 'ok',
            items: [{ title: '长文', link: 'https://x.test/long', guid: 'g1', description: '摘要', content: `<p>${longBody}</p>`, pubDate: 'Thu, 18 Dec 2026 08:00:00 GMT' }],
        }), { status: 200 })) as any;
        try {
            const items = await fetchFeedCandidates({ name: '测试源', url: 'https://bad.cors.test/feed', category: '科技', kind: 'site' }, 3);
            expect(items).toHaveLength(1);
            expect(items[0].summary).toBe('摘要');
            expect(items[0].fullText).toContain('正文第一句。');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    it('tells the character that full text arrives after selecting articles', () => {
        const prompt = buildWakePrompt({
            char: { id: 'c1', name: '王愿' } as any,
            user: { name: '糯米' } as any,
            now: new Date(2026, 11, 18, 10, 0),
            budget: 4,
            candidates: [],
            works: [],
        });
        expect(prompt).toContain('正文全文');
        expect(prompt).toContain('{"action":"read","articles":[{"id":"site:xxx"}]}');
    });
});
