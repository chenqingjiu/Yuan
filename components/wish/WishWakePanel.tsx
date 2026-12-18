import React, { useCallback, useEffect, useState } from 'react';
import { Lightning } from '@phosphor-icons/react';
import { useOS } from '../../context/OSContext';
import Switch from '../os/Switch';
import { WishScheduler } from '../../utils/wish/scheduler';
import {
    WISH_WINDOWS,
    clampWishBudget,
    loadWishConfig,
    loadWishRuntime,
    saveWishConfig,
    type WishWakeConfig,
    type WishWakeRuntime,
} from '../../utils/wish/config';

function fmtTime(ts: number): string {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const cooldownLeftMin = (rt: WishWakeRuntime): number => {
    const left = 10 * 60 * 1000 - (Date.now() - (rt.manualAt || 0));
    return left > 0 ? Math.ceil(left / 60000) : 0;
};

const WishWakePanel: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
    const { characters, activeCharacterId, addToast } = useOS();
    const [cfg, setCfg] = useState<WishWakeConfig>(() => loadWishConfig());
    const [rt, setRt] = useState<WishWakeRuntime>(() => loadWishRuntime());
    const [busy, setBusy] = useState(() => WishScheduler.isRunning());
    const [tick, setTick] = useState(0);

    const refresh = useCallback(() => {
        setCfg(loadWishConfig());
        setRt(loadWishRuntime());
        setBusy(WishScheduler.isRunning());
        setTick(t => t + 1);
    }, []);

    useEffect(() => {
        const unsub = WishScheduler.subscribe(() => { refresh(); onChanged?.(); });
        const iv = window.setInterval(refresh, 5000);
        window.addEventListener('wish-updated', refresh);
        return () => {
            unsub();
            window.clearInterval(iv);
            window.removeEventListener('wish-updated', refresh);
        };
    }, [refresh, onChanged]);

    useEffect(() => {
        const saved = loadWishConfig();
        if (!saved.charId) {
            const fallback = activeCharacterId || characters[0]?.id || '';
            if (fallback) {
                saveWishConfig({ charId: fallback });
                refresh();
            }
        }
    }, [activeCharacterId, characters, refresh]);

    const charId = cfg.charId || activeCharacterId || characters[0]?.id || '';
    const char = characters.find(c => c.id === charId);

    const toggleAuto = (next: boolean) => {
        if (next && !charId) {
            addToast('先选一个角色', 'error');
            return;
        }
        saveWishConfig({ enabled: next, charId });
        WishScheduler.notify();
        WishScheduler.checkNow();
        refresh();
    };

    const changeChar = (id: string) => {
        saveWishConfig({ charId: id });
        WishScheduler.notify();
        refresh();
        onChanged?.();
    };

    const changeBudget = (n: number) => {
        saveWishConfig({ budget: clampWishBudget(n) });
        WishScheduler.notify();
        refresh();
    };

    const triggerNow = () => {
        const res = WishScheduler.triggerNow();
        if (!res.ok) {
            const r = res.reason || '';
            if (r.startsWith('cooldown:')) addToast(`刚叫醒过，${r.slice(9)} 分钟后再试`, 'error');
            else if (r === 'busy') addToast('他正在折腾，等这一轮结束', 'error');
            else if (r === 'busy-other') addToast('彼方正在活动，稍等一下再试', 'error');
            else if (r === 'no-char') addToast('先选一个角色', 'error');
            else addToast('还没准备好，稍后再试', 'error');
            return;
        }
        addToast(`叫醒${char?.name || '他'}了，稍等片刻`, 'success');
        refresh();
    };

    const windowsText = WISH_WINDOWS.map(w => `${String(w.start).padStart(2, '0')}:00–${String(w.end).padStart(2, '0')}:00`).join('、');
    const cd = cooldownLeftMin(rt);

    return (
        <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-700">自动活动</div>
                    <div className="text-[10px] text-slate-400 leading-relaxed mt-0.5">
                        每天 {windowsText} 各一次（应用开着且到点才触发，错过不补）· 每次 {cfg.budget} 次调用 · 每天 2 次
                    </div>
                </div>
                <Switch aria-label="自动活动" checked={cfg.enabled} onChange={toggleAuto} />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] text-slate-500">角色</span>
                <select
                    className="text-[11px] px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700"
                    value={charId}
                    onChange={e => changeChar(e.target.value)}
                >
                    {characters.length === 0 && <option value="">还没有角色</option>}
                    {characters.map(c => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                </select>
                <span className="text-[11px] text-slate-500 ml-1">预算</span>
                <select
                    className="text-[11px] px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700"
                    value={cfg.budget}
                    onChange={e => changeBudget(Number(e.target.value))}
                >
                    {[2, 3, 4, 5].map(n => <option key={n} value={n}>{n} 次</option>)}
                </select>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
                <button
                    type="button"
                    onClick={triggerNow}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 active:scale-95 transition-transform disabled:opacity-50"
                >
                    <Lightning size={14} weight="fill" />
                    {busy ? '正在忙…' : '现在去看一次'}
                </button>
                {busy && <span className="text-[10px] text-emerald-600">正在活动，跑完这里会刷新</span>}
                {!busy && cd > 0 && <span className="text-[10px] text-slate-400">刚跑过，{cd} 分钟后再试</span>}
            </div>

            {rt.lastStatus && (
                <div className="text-[10px] text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2 leading-relaxed">
                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1.5 align-middle" />
                    上次 {fmtTime(rt.lastRunAt)} · {rt.lastStatus}
                    {rt.failStreak > 0 ? ` · 连续失败 ${rt.failStreak} 次` : ''}
                </div>
            )}
            {!cfg.enabled && rt.lastStatus && rt.lastStatus.includes('自动活动已暂停') && (
                <div className="text-[10px] text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-2.5 py-2 leading-relaxed">
                    连续失败 3 次后自动活动已停用，检查模型配置后可重新打开。
                </div>
            )}
            <div className="text-[10px] text-slate-400 leading-relaxed" data-tick={tick}>
                手动触发不占每天 2 次额度，冷却 10 分钟；自动活动与彼方各自独立，撞上时自动这边顺延。
            </div>
        </div>
    );
};

export default WishWakePanel;
