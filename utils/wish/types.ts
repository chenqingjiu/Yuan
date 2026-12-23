export type RssFeedKind = 'site' | 'podcast';

export interface RssFeedSource {
    name: string;
    url: string;
    category: string;
    kind: RssFeedKind;
}

export const RSS_FEEDS: RssFeedSource[] = [
    { name: '阮一峰·科技爱好者周刊', url: 'https://www.ruanyifeng.com/blog/atom.xml', category: '科技', kind: 'site' },
    { name: 'HelloGitHub', url: 'https://hellogithub.com/rss', category: '科技', kind: 'site' },
    { name: '机核 GCORES', url: 'https://www.gcores.com/rss', category: '游戏', kind: 'site' },
    { name: '少数派', url: 'https://sspai.com/feed', category: '科技', kind: 'site' },
    { name: '小众软件', url: 'https://www.appinn.com/feed/', category: '科技', kind: 'site' },
    { name: '量子位', url: 'https://www.qbitai.com/feed', category: '科技', kind: 'site' },
    { name: '触乐', url: 'https://www.chuapp.com/feed', category: '游戏', kind: 'site' },
    { name: 'InfoQ 中文', url: 'https://www.infoq.cn/feed', category: '科技', kind: 'site' },
    { name: '故事FM', url: 'https://feeds.storyfm.cn/storyfm.xml', category: '播客', kind: 'podcast' },
    { name: '黑猫侦探社', url: 'https://feeds.heymeowfm.com/heymeow.xml', category: '播客', kind: 'podcast' },
    { name: '日谈公园', url: 'https://www.ximalaya.com/album/5574153.xml', category: '播客', kind: 'podcast' },
    { name: '忽左忽右', url: 'https://www.ximalaya.com/album/12817863.xml', category: '播客', kind: 'podcast' },
    { name: '霓达播客', url: 'https://feed.xyzfm.space/xlgejk3wbj8q', category: '播客', kind: 'podcast' },
    { name: '虹膜', url: 'https://plink.anyfeeder.com/weixin/IrisMagazine', category: '影视', kind: 'site' },
    { name: '三联生活周刊', url: 'https://plink.anyfeeder.com/weixin/lifeweek', category: '杂谈', kind: 'site' },
];

export interface RssArticleRecord {
    id: string;
    charId: string;
    feed: string;
    category: string;
    kind: RssFeedKind;
    title: string;
    summary: string;
    fullText?: string;
    fullTextTruncated?: boolean;
    link: string;
    pubAt?: number;
    duration?: string;
    readAt: number;
    thought?: string;
    shared?: boolean;
    sharedAt?: number;
    wokeAt: number;
}

export interface RssSeenRecord {
    id: string;
    charId: string;
    at: number;
}

export interface EssayNote {
    id: string;
    authorId: string;
    content: string;
    createdAt: number;
}

export interface EssayRecord {
    id: string;
    charId: string;
    title: string;
    content: string;
    notes?: EssayNote[];
    createdAt: number;
    updatedAt: number;
}

export type WishWorkKind = 'html' | 'svg' | 'js';

export interface WishWorkRecord {
    id: string;
    charId: string;
    title: string;
    kind: WishWorkKind;
    code: string;
    note?: string;
    createdAt: number;
    updatedAt: number;
}

export const RSS_RETENTION_DAYS = 3;
export const RSS_SEEN_RETENTION_DAYS = 30;
export const WISH_WORK_MAX_BYTES = 64 * 1024;
export const WISH_WORK_MAX_COUNT = 100;
export const WISH_WORK_MAX_TOTAL_BYTES = 20 * 1024 * 1024;
export const WISH_SHARE_MAX_PER_WAKE = 2;

export function startOfLocalDay(ts: number): number {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
}

export function rssArticleExpired(readAt: number, now: number): boolean {
    const cutoff = new Date(now);
    cutoff.setDate(cutoff.getDate() - (RSS_RETENTION_DAYS - 1));
    cutoff.setHours(0, 0, 0, 0);
    return readAt < cutoff.getTime();
}

export function rssSeenExpired(at: number, now: number): boolean {
    return at < now - RSS_SEEN_RETENTION_DAYS * 24 * 60 * 60 * 1000;
}

export function hashText(input: string): string {
    let h = 2166136261;
    for (let i = 0; i < input.length; i++) {
        h ^= input.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
}
