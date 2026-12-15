/**
 * 桌面组件「档案」一组（记忆便利贴、冒险进度、API 用量）的纯计算和静态预览示例数据。
 * 不碰数据库；读法在 utils/launcherWidgetReads/archive.ts，取数 Hook 在 components/launcher/widgetData/archive.ts。
 */
import type { MemoryNode } from '../memoryPalace/types';
import type { ApiUsageDay, GameWidgetDigest } from '../db';

// ─── 记忆便利贴 ──────────────────────────────────────────

export interface MemoryNoteView {
    content: string;
    /** 置顶（便利贴）的记忆；false = 随机翻出来的一条回忆 */
    pinned: boolean;
    createdAt: number;
    /** 置顶还剩几天，未置顶为 0 */
    pinnedDaysLeft: number;
}

/** 被压进事件盒总结的记忆不再参与召回，也不翻出来给人看。 */
export const isShowableMemory = (node: MemoryNode | undefined | null): node is MemoryNode =>
    !!node && !node.archived && typeof node.content === 'string' && !!node.content.trim();

/** 同一个角色在同一个小时里得到同一个种子，换小时才换一条。 */
export function memoryHourSeed(charId: string, now: number): number {
    const text = `${charId}:${Math.floor(now / 3_600_000)}`;
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash;
}

export const seededOffset = (seed: number, count: number) => count > 0 ? seed % count : 0;

export function memoryNoteView(node: MemoryNode, now: number): MemoryNoteView {
    const pinned = typeof node.pinnedUntil === 'number' && node.pinnedUntil > now;
    return {
        content: node.content.trim(),
        pinned,
        createdAt: node.createdAt,
        pinnedDaysLeft: pinned ? Math.ceil((node.pinnedUntil! - now) / 86_400_000) : 0,
    };
}

// ─── 冒险进度 ────────────────────────────────────────────

const GAME_THEME_LABELS: Record<string, string> = { fantasy: '奇幻', cyber: '赛博', horror: '恐怖', modern: '现代' };

export interface TrpgProgressView {
    title: string;
    themeLabel: string;
    health: number;
    sanity: number;
    gold: number;
    location: string;
    gmLine: string;
}

export function trpgProgressView(digest: GameWidgetDigest): TrpgProgressView {
    const [, title, theme, health, sanity, gold, location, gmLine] = digest;
    return { title, themeLabel: GAME_THEME_LABELS[theme] || '', health, sanity, gold, location, gmLine };
}

// ─── API 用量 ────────────────────────────────────────────

export const EMPTY_API_USAGE: ApiUsageDay = { calls: 0, failures: 0, tokens: 0 };

/** Token 太长时缩成「12.3万」这种写法。 */
export function formatWidgetTokens(tokens: number): string {
    if (tokens >= 100_000_000) return `${(tokens / 100_000_000).toFixed(1)}亿`;
    if (tokens >= 10_000) return `${(tokens / 10_000).toFixed(1)}万`;
    return String(tokens);
}

// ─── 静态预览的示例数据（美化分享预览不跑 effect，同步排出这些） ───

export const PREVIEW_MEMORY_NOTE: MemoryNoteView = {
    content: '下雨那天一起躲在便利店门口，分着吃了一个热乎乎的肉包。',
    pinned: true,
    createdAt: Date.UTC(2026, 9, 12),
    pinnedDaysLeft: 3,
};

export const PREVIEW_TRPG: TrpgProgressView = {
    title: '雾港的失踪案', themeLabel: '恐怖', health: 72, sanity: 58, gold: 120,
    location: '旧码头仓库', gmLine: '潮湿的木门在你身后吱呀一声合上了。',
};

export const PREVIEW_API_USAGE: ApiUsageDay = { calls: 128, failures: 3, tokens: 412_300 };
