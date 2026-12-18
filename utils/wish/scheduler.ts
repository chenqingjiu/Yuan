import {
    WISH_FAIL_LIMIT,
    WISH_MANUAL_COOLDOWN_MS,
    findWishWindow,
    loadWishConfig,
    loadWishRuntime,
    pruneOldSlots,
    saveWishConfig,
    saveWishRuntime,
    wishSlotKey,
} from './config';

export interface WishRunResult {
    ok: boolean;
    error?: string;
    summary?: string;
}

export type WishTrigger = (manual: boolean) => Promise<WishRunResult> | WishRunResult;

type Listener = () => void;

let triggerCb: WishTrigger | null = null;
let busy = false;
let busyProbe: () => boolean = () => false;
let timer: ReturnType<typeof setInterval> | null = null;
let visibilityListener: (() => void) | null = null;
let focusListener: (() => void) | null = null;
const listeners = new Set<Listener>();

const CHECK_INTERVAL_MS = 20_000;

function emit() {
    for (const fn of listeners) {
        try { fn(); } catch { /* ignore */ }
    }
}

function check() {
    if (!triggerCb || busy) return;
    const cfg = loadWishConfig();
    if (!cfg.enabled || !cfg.charId) return;
    if (busyProbe()) return;
    const now = new Date();
    const win = findWishWindow(now);
    if (!win) return;
    const runtime = loadWishRuntime();
    const key = wishSlotKey(now, win.id);
    if (runtime.slots[key]) return;
    const slots = pruneOldSlots(runtime.slots, now);
    slots[key] = Date.now();
    saveWishRuntime({ slots });
    void run(false);
}

async function run(manual: boolean) {
    if (busy || !triggerCb) return;
    busy = true;
    emit();
    let result: WishRunResult = { ok: false, error: '没有开始' };
    try {
        result = await triggerCb(manual);
    } catch (e: any) {
        result = { ok: false, error: e?.message ? String(e.message) : '活动出错' };
    } finally {
        busy = false;
    }
    report(result, manual);
    emit();
}

function report(result: WishRunResult, manual: boolean) {
    const runtime = loadWishRuntime();
    const next = {
        ...runtime,
        lastRunAt: Date.now(),
        lastStatus: result.ok ? (result.summary || '刚看过一圈') : (result.error || '这次没跑成'),
    };
    if (result.ok) {
        next.failStreak = 0;
    } else {
        next.failStreak = (runtime.failStreak || 0) + 1;
        if (next.failStreak >= WISH_FAIL_LIMIT) {
            saveWishConfig({ enabled: false });
            next.lastStatus = `连续 ${next.failStreak} 次没跑成，自动活动已暂停`;
        }
    }
    void manual;
    saveWishRuntime(next);
}

function attach() {
    if (timer) return;
    timer = setInterval(check, CHECK_INTERVAL_MS);
    visibilityListener = () => { if (document.visibilityState === 'visible') check(); };
    focusListener = () => check();
    document.addEventListener('visibilitychange', visibilityListener);
    window.addEventListener('focus', focusListener);
}

function detach() {
    if (timer) { clearInterval(timer); timer = null; }
    if (visibilityListener) { document.removeEventListener('visibilitychange', visibilityListener); visibilityListener = null; }
    if (focusListener) { window.removeEventListener('focus', focusListener); focusListener = null; }
}

export const WishScheduler = {
    onTrigger(callback: WishTrigger | null) {
        triggerCb = callback;
        if (callback) {
            attach();
            check();
            emit();
        } else {
            detach();
        }
    },

    setBusyProbe(fn: () => boolean) {
        busyProbe = fn;
    },

    isRunning() {
        return busy;
    },

    subscribe(fn: Listener) {
        listeners.add(fn);
        return () => { listeners.delete(fn); };
    },

    notify() {
        emit();
    },

    checkNow() {
        check();
    },

    triggerNow(): { ok: boolean; reason?: string } {
        if (!triggerCb) return { ok: false, reason: 'not-ready' };
        if (busy) return { ok: false, reason: 'busy' };
        const cfg = loadWishConfig();
        if (!cfg.charId) return { ok: false, reason: 'no-char' };
        if (busyProbe()) return { ok: false, reason: 'busy-other' };
        const runtime = loadWishRuntime();
        const elapsed = Date.now() - (runtime.manualAt || 0);
        if (elapsed < WISH_MANUAL_COOLDOWN_MS) {
            const left = Math.ceil((WISH_MANUAL_COOLDOWN_MS - elapsed) / 60000);
            return { ok: false, reason: `cooldown:${left}` };
        }
        saveWishRuntime({ manualAt: Date.now() });
        void run(true);
        return { ok: true };
    },
};
