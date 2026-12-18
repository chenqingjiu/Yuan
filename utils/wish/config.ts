export interface WishWakeWindow {
    id: string;
    start: number;
    end: number;
}

export const WISH_WINDOWS: WishWakeWindow[] = [
    { id: 'morning', start: 9, end: 12 },
    { id: 'afternoon', start: 14, end: 17 },
];

export const WISH_DEFAULT_BUDGET = 4;
export const WISH_MANUAL_COOLDOWN_MS = 10 * 60 * 1000;
export const WISH_FAIL_LIMIT = 3;

export interface WishWakeConfig {
    enabled: boolean;
    charId: string;
    budget: number;
}

export interface WishWakeRuntime {
    slots: Record<string, number>;
    manualAt: number;
    failStreak: number;
    lastRunAt: number;
    lastStatus: string;
}

const CONFIG_KEY = 'wish_wake_config_v1';
const RUNTIME_KEY = 'wish_wake_runtime_v1';

const defaultConfig = (): WishWakeConfig => ({ enabled: false, charId: '', budget: WISH_DEFAULT_BUDGET });
const defaultRuntime = (): WishWakeRuntime => ({ slots: {}, manualAt: 0, failStreak: 0, lastRunAt: 0, lastStatus: '' });

export function clampWishBudget(value: unknown): number {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) return WISH_DEFAULT_BUDGET;
    return Math.min(5, Math.max(2, Math.round(n)));
}

export function loadWishConfig(): WishWakeConfig {
    try {
        const raw = localStorage.getItem(CONFIG_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return {
            enabled: parsed?.enabled === true,
            charId: typeof parsed?.charId === 'string' ? parsed.charId : '',
            budget: clampWishBudget(parsed?.budget),
        };
    } catch {
        return defaultConfig();
    }
}

export function saveWishConfig(patch: Partial<WishWakeConfig>): WishWakeConfig {
    const next: WishWakeConfig = { ...loadWishConfig(), ...patch };
    next.budget = clampWishBudget(next.budget);
    try { localStorage.setItem(CONFIG_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    return next;
}

export function loadWishRuntime(): WishWakeRuntime {
    try {
        const raw = localStorage.getItem(RUNTIME_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return {
            slots: parsed?.slots && typeof parsed.slots === 'object' ? parsed.slots : {},
            manualAt: Number(parsed?.manualAt) || 0,
            failStreak: Number(parsed?.failStreak) || 0,
            lastRunAt: Number(parsed?.lastRunAt) || 0,
            lastStatus: typeof parsed?.lastStatus === 'string' ? parsed.lastStatus : '',
        };
    } catch {
        return defaultRuntime();
    }
}

export function saveWishRuntime(patch: Partial<WishWakeRuntime>): WishWakeRuntime {
    const next = { ...loadWishRuntime(), ...patch };
    try { localStorage.setItem(RUNTIME_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    return next;
}

export function localDateKey(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

export function wishSlotKey(now: Date, windowId: string): string {
    return `${localDateKey(now)}:${windowId}`;
}

export function findWishWindow(now: Date): WishWakeWindow | null {
    const hour = now.getHours();
    return WISH_WINDOWS.find(w => hour >= w.start && hour < w.end) || null;
}

export function pruneOldSlots(slots: Record<string, number>, now: Date): Record<string, number> {
    const today = localDateKey(now);
    const yesterday = localDateKey(new Date(now.getTime() - 24 * 60 * 60 * 1000));
    const out: Record<string, number> = {};
    for (const [key, ts] of Object.entries(slots)) {
        const day = key.split(':')[0];
        if (day === today || day === yesterday) out[key] = ts;
    }
    return out;
}
