import { describe, expect, it } from 'vitest';
import { parseFeedXml, pickFreshCandidates, fetchFeedCandidates } from './rssClient';
import { parseWakeAction, normalizeWorkKind, utf8Bytes } from './protocol';
import { buildWakePrompt, buildWakeMusicContext } from './engine';
import { buildWorkExport, buildWorkSrcDoc } from './workRender';
import { findWishWindow, pruneOldSlots, wishSlotKey, clampWishBudget } from './config';
import { rssArticleExpired, rssSeenExpired, startOfLocalDay } from './types';

describe('wish rss parsing', () => {
    it('parses rss items with cdata and entities', () => {
        const xml = `<?xml version="1.0"?><rss><channel>
            <item><title><![CDATA[第一期：RSS 真好玩]]></title>
            <link>https://example.com/a</link>
            <description><![CDATA[<p>Hello &amp; welcome</p>]]></description>
            <pubDate>Thu, 18 Dec 2026 08:00:00 GMT</pubDate>
            <guid>guid-a</guid></item>
            <item><title>第二期</title><link>https://example.com/b</link><description>正文</description></item>
        </channel></rss>`;
        const items = parseFeedXml(xml);
        expect(items).toHaveLength(2);
        expect(items[0].title).toBe('第一期：RSS 真好玩');
        expect(items[0].link).toBe('https://example.com/a');
        expect(items[0].guid).toBe('guid-a');
        expect(items[0].pubDate).toBe('Thu, 18 Dec 2026 08:00:00 GMT');
    });

    it('parses atom entries using href links', () => {
        const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry>
            <title>周刊</title><link rel="alternate" href="https://example.com/weekly"/><id>tag:1</id>
            <updated>2026-12-17T00:00:00Z</updated><summary>摘要</summary></entry></feed>`;
        const items = parseFeedXml(xml);
        expect(items).toHaveLength(1);
        expect(items[0].link).toBe('https://example.com/weekly');
        expect(items[0].guid).toBe('tag:1');
        expect(items[0].description).toBe('摘要');
        expect(items[0].pubDate).toBe('2026-12-17T00:00:00Z');
    });

    it('dedupes against seen and keeps newest candidates first', () => {
        const cands = [
            { id: 'a', feed: 'A', feedUrl: 'u', category: 'c', kind: 'site' as const, title: 'old', link: 'l1', summary: '', pubAt: 100 },
            { id: 'b', feed: 'A', feedUrl: 'u', category: 'c', kind: 'site' as const, title: 'new', link: 'l2', summary: '', pubAt: 300 },
            { id: 'c', feed: 'A', feedUrl: 'u', category: 'c', kind: 'site' as const, title: 'mid', link: 'l3', summary: '', pubAt: 200 },
        ];
        const out = pickFreshCandidates(cands, new Set(['a']), 10);
        expect(out.map(x => x.id)).toEqual(['b', 'c']);
    });

    it('decodes rss2json response', async () => {
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async () => new Response(JSON.stringify({
            status: 'ok',
            items: [{ title: '文章', link: 'https://x.test/1', guid: 'g1', description: '<b>摘要</b>', pubDate: 'Thu, 18 Dec 2026 08:00:00 GMT' }],
        }), { status: 200 })) as any;
        try {
            const items = await fetchFeedCandidates({ name: '测试源', url: 'https://bad.cors.test/feed', category: '科技', kind: 'site' }, 3);
            expect(items).toHaveLength(1);
            expect(items[0].title).toBe('文章');
            expect(items[0].summary).toBe('摘要');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });
});

describe('wish action protocol', () => {
    it('parses read action with fenced json', () => {
        const a = parseWakeAction('```json\n{"action":"read","articles":[{"id":"site:1","thought":"有点意思","share":true}]}\n```');
        expect(a?.action).toBe('read');
        if (a?.action === 'read') {
            expect(a.articles[0]).toEqual({ id: 'site:1', thought: '有点意思', share: true });
        }
    });

    it('parses essay and work and rest', () => {
        expect(parseWakeAction('{"action":"essay","title":"夜里","content":"……"}')?.action).toBe('essay');
        const work = parseWakeAction('{"action":"work","kind":"svg","code":"<svg></svg>","title":"圈"}');
        expect(work?.action).toBe('work');
        expect(parseWakeAction('{"action":"rest"}')?.action).toBe('rest');
        expect(parseWakeAction('这不是 JSON')).toBeNull();
    });

    it('repairs raw newlines inside json strings', () => {
        const raw = '{"action":"essay","title":"题目","content":"第一行\n第二行"}';
        const a = parseWakeAction(raw);
        expect(a?.action).toBe('essay');
        if (a?.action === 'essay') expect(a.content).toBe('第一行\n第二行');
    });

    it('normalizes work kind from code when missing', () => {
        expect(normalizeWorkKind(undefined, '<!doctype html><html></html>')).toBe('html');
        expect(normalizeWorkKind(undefined, '<svg viewBox="0 0 10 10"></svg>')).toBe('svg');
        expect(normalizeWorkKind(undefined, 'const c=document.querySelector("canvas")')).toBe('js');
        expect(normalizeWorkKind('javascript', 'x')).toBe('js');
    });

    it('parses annotate and song actions', () => {
        const ann = parseWakeAction('{"action":"annotate","essayId":"es_1","content":"这句写得真好"}');
        expect(ann?.action).toBe('annotate');
        if (ann?.action === 'annotate') {
            expect(ann.essayId).toBe('es_1');
            expect(ann.content).toBe('这句写得真好');
        }
        const add = parseWakeAction('{"action":"song","playlist":"深夜循环"}');
        expect(add?.action).toBe('song');
        if (add?.action === 'song') {
            expect(add.playlist).toBe('深夜循环');
            expect(add.newPlaylist).toBeUndefined();
        }
        const created = parseWakeAction('{"action":"add_song","newPlaylist":"雨天","description":"适合窗边"}');
        expect(created?.action).toBe('song');
        if (created?.action === 'song') {
            expect(created.newPlaylist).toBe('雨天');
            expect(created.description).toBe('适合窗边');
        }
    });
});

describe('wish wake prompt context', () => {
    const char: any = {
        id: 'c1', name: '王愿',
        musicProfile: {
            canReadUserMusic: true,
            playlists: [{ id: 'p1', title: '夜里听', songs: [] }],
        },
    };
    const user: any = { name: '糯米' };

    it('includes recent essays, notes and wake music section', () => {
        const prompt = buildWakePrompt({
            char, user, now: new Date(2026, 11, 18, 10, 0), budget: 4,
            candidates: [], works: [],
            essays: [{
                id: 'es_1', charId: 'user', title: '雪夜', content: '窗外的雪落了一整夜。',
                notes: [{ id: 'en_1', authorId: 'c1', content: '喜欢这句', createdAt: 1 }],
                createdAt: 1, updatedAt: 2,
            }],
            characters: [char],
            music: {
                userListening: { songName: '晴天', artists: '周杰伦', lyricWindow: ['故事的小黄花'], activeIdx: 0 },
                isListeningTogether: false,
                canAddSong: true,
            },
        });
        expect(prompt).toContain('【随笔本】');
        expect(prompt).toContain('手机里的「随笔」App');
        expect(prompt).toContain('手机里的「愿造所」App');
        expect(prompt).toContain('[es_1]《雪夜》');
        expect(prompt).toContain('便签：王愿：喜欢这句');
        expect(prompt).toContain('"action":"annotate"');
        expect(prompt).toContain('【正在听的歌】');
        expect(prompt).toContain('《晴天》— 周杰伦');
        expect(prompt).toContain('"action":"song"');
    });

    it('hides listening info when visibility is off', () => {
        const hiddenChar: any = {
            id: 'c1', name: '王愿',
            musicProfile: { canReadUserMusic: false, playlists: [] },
        };
        const prompt = buildWakePrompt({
            char: hiddenChar, user, now: new Date(2026, 11, 18, 10, 0), budget: 4,
            candidates: [], works: [],
            music: {
                userListening: { songName: '晴天', artists: '周杰伦', lyricWindow: [], activeIdx: -1 },
                isListeningTogether: false,
                canAddSong: false,
            },
        });
        expect(prompt).not.toContain('晴天');
        expect(prompt).not.toContain('"action":"song"');
    });

    it('derives music context from playback snapshot', () => {
        const baseSong: any = {
            id: 186016, name: '晴天', artists: '周杰伦', album: '', albumPic: '', duration: 269, fee: 0,
        };
        const paused = buildWakeMusicContext(char, {
            current: baseSong, playing: false, lyric: [], activeLyricIdx: -1,
            listeningTogetherWith: [], cfg: {} as any,
        });
        expect(paused).toBeNull();
        const snap: any = {
            current: baseSong, playing: true,
            lyric: [{ t: 0, text: 'A' }, { t: 1, text: 'B' }, { t: 2, text: 'C' }, { t: 3, text: 'D' }, { t: 4, text: 'E' }],
            activeLyricIdx: 2,
            listeningTogetherWith: [], cfg: {} as any,
        };
        const ctx = buildWakeMusicContext(char, snap);
        expect(ctx?.userListening.songName).toBe('晴天');
        expect(ctx?.userListening.lyricWindow).toEqual(['A', 'B', 'C', 'D', 'E']);
        expect(ctx?.userListening.activeIdx).toBe(2);
        expect(ctx?.canAddSong).toBe(true);
        const localCtx = buildWakeMusicContext(char, { ...snap, current: { ...baseSong, localFileId: 9 } });
        expect(localCtx?.canAddSong).toBe(false);
    });
});

describe('wish work render', () => {
    it('injects CSP into html', () => {
        const html = buildWorkSrcDoc({ kind: 'html', code: '<!DOCTYPE html><html><head><title>x</title></head><body>hi</body></html>' });
        expect(html).toContain('Content-Security-Policy');
        expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<title>'));
    });

    it('wraps js and escapes closing script tags', () => {
        const html = buildWorkSrcDoc({ kind: 'js', code: 'const s="</script>";' });
        expect(html).toContain('<script>const s="<\\/script>";</script>');
        expect(html).toContain('Content-Security-Policy');
    });

    it('wraps svg and exports single files', () => {
        const doc = buildWorkSrcDoc({ kind: 'svg', code: '<svg></svg>' });
        expect(doc).toContain('<svg></svg>');
        expect(doc).toContain('Content-Security-Policy');
        const exJs = buildWorkExport({ title: '我的/作品', kind: 'js', code: 'console.log(1)' });
        expect(exJs.fileName).toBe('我的 作品.html');
        expect(exJs.mime).toContain('text/html');
        const exSvg = buildWorkExport({ title: '圈', kind: 'svg', code: '<svg/>' });
        expect(exSvg.fileName).toBe('圈.svg');
        expect(exSvg.mime).toContain('image/svg+xml');
    });
});

describe('wish config and retention', () => {
    it('finds windows by local hour', () => {
        const at = (h: number) => new Date(2026, 11, 18, h, 30, 0);
        expect(findWishWindow(at(9))?.id).toBe('morning');
        expect(findWishWindow(at(11))?.id).toBe('morning');
        expect(findWishWindow(at(12))).toBeNull();
        expect(findWishWindow(at(14))?.id).toBe('afternoon');
        expect(findWishWindow(at(16))?.id).toBe('afternoon');
        expect(findWishWindow(at(17))).toBeNull();
        expect(findWishWindow(at(8))).toBeNull();
    });

    it('builds slot keys and prunes old slots', () => {
        const now = new Date(2026, 11, 18, 10, 0, 0);
        expect(wishSlotKey(now, 'morning')).toBe('2026-12-18:morning');
        const pruned = pruneOldSlots({ '2026-12-18:morning': 1, '2026-12-17:afternoon': 2, '2026-12-16:morning': 3 }, now);
        expect(Object.keys(pruned).sort()).toEqual(['2026-12-17:afternoon', '2026-12-18:morning']);
    });

    it('clamps budget and expires rss records by natural days', () => {
        expect(clampWishBudget(9)).toBe(5);
        expect(clampWishBudget(1)).toBe(2);
        expect(clampWishBudget('4')).toBe(4);
        const now = new Date(2026, 11, 18, 15, 0, 0).getTime();
        const dayStart = startOfLocalDay(now);
        const cutoff = new Date(now); cutoff.setDate(cutoff.getDate() - 2); cutoff.setHours(0, 0, 0, 0);
        expect(rssArticleExpired(cutoff.getTime() - 1, now)).toBe(true);
        expect(rssArticleExpired(cutoff.getTime(), now)).toBe(false);
        expect(rssArticleExpired(cutoff.getTime() + 1000, now)).toBe(false);
        expect(rssSeenExpired(now - 31 * 24 * 60 * 60 * 1000, now)).toBe(true);
        expect(rssSeenExpired(now - 29 * 24 * 60 * 60 * 1000, now)).toBe(false);
    });

    it('counts utf8 bytes', () => {
        expect(utf8Bytes('abc')).toBe(3);
        expect(utf8Bytes('中')).toBe(3);
    });
});
