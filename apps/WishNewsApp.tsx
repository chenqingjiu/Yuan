import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useOS } from '../context/OSContext';
import BackButton from '../components/os/BackButton';
import { DB } from '../utils/db';
import { ArrowSquareOut, RssSimple, Lightning, PaperPlaneTilt, X } from '@phosphor-icons/react';
import { WishScheduler } from '../utils/wish/scheduler';
import { loadWishConfig, loadWishRuntime, localDateKey, saveWishConfig } from '../utils/wish/config';
import { rssArticleExpired, type RssArticleRecord } from '../utils/wish/types';
import { fetchArticleFullText } from '../utils/wish/articleFullText';
import { AppID, type CharacterProfile } from '../types';
import WishWakePanel from '../components/wish/WishWakePanel';

function fmtClock(ts: number): string {
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function dayLabel(dateKey: string): string {
    const today = localDateKey(new Date());
    const yesterday = localDateKey(new Date(Date.now() - 24 * 60 * 60 * 1000));
    if (dateKey === today) return `今天 · ${dateKey}`;
    if (dateKey === yesterday) return `昨天 · ${dateKey}`;
    return dateKey;
}

const WishNewsApp: React.FC = () => {
    const { closeApp, activeCharacterId, characters, addToast, setActiveCharacterId, openApp } = useOS();
    const [articles, setArticles] = useState<RssArticleRecord[]>([]);
    const [loaded, setLoaded] = useState(false);
    const [busy, setBusy] = useState(() => WishScheduler.isRunning());
    const [showSettings, setShowSettings] = useState(false);
    const [rt, setRt] = useState(() => loadWishRuntime());
    const [shareArticle, setShareArticle] = useState<RssArticleRecord | null>(null);
    const [shareLoading, setShareLoading] = useState(false);

    const load = useCallback(async () => {
        const cfg = loadWishConfig();
        const cid = cfg.charId || activeCharacterId || characters[0]?.id || '';
        try {
            const list = cid ? await DB.getRssArticles(cid) : [];
            const now = Date.now();
            setArticles(list.filter(a => !rssArticleExpired(a.readAt, now)));
        } catch {
            setArticles([]);
        } finally {
            setLoaded(true);
            setRt(loadWishRuntime());
            setBusy(WishScheduler.isRunning());
        }
    }, [activeCharacterId, characters]);

    useEffect(() => { void load(); }, [load]);
    useEffect(() => {
        const saved = loadWishConfig();
        if (!saved.charId) {
            const fallback = activeCharacterId || characters[0]?.id || '';
            if (fallback) {
                saveWishConfig({ charId: fallback });
                void load();
            }
        }
    }, [activeCharacterId, characters, load]);

    useEffect(() => {
        const unsub = WishScheduler.subscribe(() => {
            const running = WishScheduler.isRunning();
            setBusy(running);
            if (!running) void load();
        });
        const onUpdated = () => { void load(); };
        window.addEventListener('wish-updated', onUpdated);
        return () => {
            unsub();
            window.removeEventListener('wish-updated', onUpdated);
        };
    }, [load]);


    const shareTo = async (role: CharacterProfile, article: RssArticleRecord) => {
        if (shareLoading) return;
        setShareLoading(true);
        try {
            const full = article.fullText
                ? { fullText: article.fullText, truncated: !!article.fullTextTruncated }
                : await fetchArticleFullText({ link: article.link }).catch(() => ({ fullText: '', truncated: false }));
            if (full.fullText && full.fullText !== article.fullText) {
                const updated = { ...article, fullText: full.fullText, fullTextTruncated: full.truncated };
                setArticles(prev => prev.map(a => a.id === updated.id ? updated : a));
                await DB.saveRssArticles([updated]).catch(() => undefined);
            }
            await DB.saveMessage({
                charId: role.id,
                role: 'user',
                type: 'rss_share',
                content: `分享了《${article.title}》`,
                metadata: {
                    rssShare: {
                        title: article.title,
                        feed: article.feed,
                        category: article.category,
                        kind: article.kind,
                        link: article.link,
                        summary: article.summary,
                        fullText: full.fullText || '',
                        fullTextTruncated: !!full.truncated,
                        thought: article.thought || '',
                        sharedByUser: true,
                    },
                },
            });
            setShareArticle(null);
            setActiveCharacterId(role.id);
            openApp(AppID.Chat);
            addToast(full.fullText
                ? `已分享给 ${role.name}，正文全文一起送出，让 ta 给你讲讲`
                : `已分享给 ${role.name}，没抓到正文，只带了摘要`, 'success');
        } catch {
            addToast('分享失败，再试一次', 'error');
        } finally {
            setShareLoading(false);
        }
    };

    const triggerNow = () => {
        const res = WishScheduler.triggerNow();
        if (!res.ok) {
            const r = res.reason || '';
            if (r.startsWith('cooldown:')) addToast(`刚叫醒过，${r.slice(9)} 分钟后再试`, 'error');
            else if (r === 'busy') addToast('他正在折腾，等这一轮结束', 'error');
            else if (r === 'busy-other') addToast('彼方正在活动，稍等一下再试', 'error');
            else if (r === 'no-char') addToast('先在设置里选一个角色', 'error');
            else addToast('还没准备好，稍后再试', 'error');
            return;
        }
        addToast('叫醒他了，稍等片刻', 'success');
        setBusy(true);
    };

    const groups = useMemo(() => {
        const map = new Map<string, RssArticleRecord[]>();
        for (const a of articles) {
            const key = localDateKey(new Date(a.readAt));
            if (!map.has(key)) map.set(key, []);
            map.get(key)!.push(a);
        }
        return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
    }, [articles]);

    const charId = loadWishConfig().charId || activeCharacterId || characters[0]?.id || '';
    const char = characters.find(c => c.id === charId);
    const sharedCount = articles.filter(a => a.shared).length;

    return (
        <div className="relative h-full w-full bg-[#f7f4ee] flex flex-col text-stone-800">
            <div className="shrink-0 border-b border-stone-300/70 bg-[#f7f4ee]" style={{ paddingTop: 'var(--chrome-top)' }}>
                <div className="flex items-center gap-2 px-4 py-3">
                    <BackButton onClick={closeApp} className="text-stone-700" />
                    <h1 className="text-xl font-bold tracking-wide text-stone-800 flex items-center gap-1.5" style={{ fontFamily: "'Noto Serif SC',serif" }}>
                        <RssSimple size={21} weight="bold" className="text-emerald-700" /> 愿闻
                    </h1>
                    <div className="ml-auto flex items-center gap-1">
                        <button
                            type="button"
                            onClick={triggerNow}
                            disabled={busy}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-bold text-white bg-emerald-600 active:scale-95 transition-transform disabled:opacity-50"
                        >
                            <Lightning size={13} weight="fill" />
                            {busy ? '在看…' : '现在去看一次'}
                        </button>
                        <button
                            type="button"
                            onClick={() => setShowSettings(s => !s)}
                            className="px-2.5 py-1.5 rounded-full text-[11px] font-bold text-stone-500 bg-stone-200/70 active:scale-95 transition-transform"
                        >
                            设置
                        </button>
                    </div>
                </div>
                <div className="px-4 pb-2.5 text-[10px] text-stone-500 flex items-center gap-1.5">
                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    {busy
                        ? `${char?.name || '他'}这会儿正在自己折腾…`
                        : rt.lastStatus
                            ? `${char?.name || '他'}上次：${rt.lastStatus}`
                            : `${char?.name || '他'}还没看过。每天 09:00–12:00、14:00–17:00 自动看；也能点右上角立刻叫醒`}
                </div>
                {showSettings && (
                    <div className="mx-4 mb-3 rounded-2xl bg-white border border-stone-200/80 px-3 py-3">
                        <WishWakePanel onChanged={load} />
                    </div>
                )}
            </div>

            <div className="flex-1 overflow-y-auto px-4 pt-4" style={{ paddingBottom: 'calc(2.5rem + var(--standalone-safe-area-bottom, 0px))' }}>
                {loaded && groups.length === 0 && (
                    <div className="text-center text-sm text-stone-400 py-16 leading-relaxed" style={{ fontFamily: "'Noto Serif SC',serif" }}>
                        还没有读过的东西。<br />
                        等他自己去翻，或者点上面的「现在去看一次」。
                    </div>
                )}
                {groups.map(([day, list]) => (
                    <div key={day} className="mb-5">
                        <div className="flex items-center gap-2 mb-2">
                            <span className="text-[11px] font-bold tracking-wide text-stone-500">{dayLabel(day)}</span>
                            <span className="text-[10px] text-stone-400">{list.length} 篇</span>
                            {sharedCount > 0 && day === localDateKey(new Date()) && (
                                <span className="ml-auto text-[10px] text-emerald-700">今天分享了 {list.filter(a => a.shared).length} 篇</span>
                            )}
                        </div>
                        <div className="space-y-3">
                            {list.map(a => (
                                <article key={a.id} className="rounded-2xl bg-white border border-stone-200/80 px-4 py-3.5 shadow-[0_1px_0_rgba(0,0,0,0.03)]">
                                    <div className="flex items-center gap-2 text-[10px] text-stone-400 flex-wrap">
                                        <span className="inline-flex items-center gap-1 text-emerald-700">
                                            <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                            已读
                                        </span>
                                        <span className="text-stone-500 font-semibold">{a.feed}</span>
                                        <span className="px-1.5 py-0.5 rounded bg-stone-100 text-stone-500">{a.category}</span>
                                        {a.kind === 'podcast' && <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">播客{a.duration ? ` · ${a.duration}` : ''}</span>}
                                        <span className="ml-auto">{fmtClock(a.readAt)}</span>
                                        {a.shared && <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">已分享</span>}
                                    </div>
                                    <h2 className="mt-2 text-[15px] leading-snug font-bold text-stone-800" style={{ fontFamily: "'Noto Serif SC',serif" }}>
                                        {a.title}
                                    </h2>
                                    {a.summary && (
                                        <p className="mt-1.5 text-xs text-stone-500 leading-relaxed line-clamp-3">{a.summary}</p>
                                    )}
                                    {a.thought && (
                                        <blockquote className="mt-2.5 border-l-2 border-emerald-600/50 pl-2.5 text-[12px] text-stone-600 leading-relaxed whitespace-pre-wrap" style={{ fontFamily: "'Noto Serif SC',serif" }}>
                                            {a.thought}
                                        </blockquote>
                                    )}
                                    <div className="mt-2.5 flex items-center gap-3">
                                        <a
                                            href={a.link}
                                            target="_blank"
                                            rel="noreferrer noopener"
                                            className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 active:opacity-70"
                                        >
                                            查看原文 <ArrowSquareOut size={13} weight="bold" />
                                        </a>
                                        <button
                                            type="button"
                                            onClick={() => setShareArticle(a)}
                                            className="inline-flex items-center gap-1 text-[11px] font-bold text-stone-600 active:opacity-70"
                                        >
                                            <PaperPlaneTilt size={13} weight="bold" /> 分享给他
                                        </button>
                                        <span className="ml-auto text-[10px] text-stone-300">来源 · {a.feed}</span>
                                    </div>
                                </article>
                            ))}
                        </div>
                    </div>
                ))}
            </div>

            {shareArticle && (
                <div className="absolute inset-0 z-50 bg-black/30 flex items-end" onClick={() => setShareArticle(null)}>
                    <div className="w-full max-h-[80%] overflow-y-auto rounded-t-3xl bg-[#fbfaf6] border-t border-stone-200 px-4 pt-4" style={{ paddingBottom: 'calc(1.5rem + var(--safe-bottom, 0px))' }} onClick={e => e.stopPropagation()}>
                        <div className="flex items-start gap-3 mb-3">
                            <div className="min-w-0 flex-1">
                                <h3 className="text-sm font-bold text-stone-800" style={{ fontFamily: "'Noto Serif SC',serif" }}>{shareLoading ? '正在抓取文章正文…' : '分享给谁，让 ta 给你讲解？'}</h3>
                                <p className="mt-1 text-[10px] text-stone-500 truncate">《{shareArticle.title}》</p>
                            </div>
                            <button type="button" onClick={() => setShareArticle(null)} className="shrink-0 p-1.5 rounded-full bg-stone-200/70 text-stone-500 active:scale-95 transition-transform" aria-label="关闭">
                                <X size={14} weight="bold" />
                            </button>
                        </div>
                        <div className="space-y-2">
                            {characters.length === 0 && <div className="py-6 text-center text-xs text-stone-400">还没有角色</div>}
                            {characters.map(role => (
                                <button
                                    key={role.id}
                                    type="button"
                                    disabled={shareLoading}
                                    onClick={() => void shareTo(role, shareArticle)}
                                    className="w-full flex items-center gap-3 rounded-2xl bg-white border border-stone-200/80 px-3 py-2.5 text-left active:scale-[0.99] transition-transform disabled:opacity-50"
                                >
                                    {role.avatar
                                        ? <img src={role.avatar} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
                                        : <div className="w-9 h-9 rounded-full bg-stone-200 flex items-center justify-center text-xs font-bold text-stone-500 shrink-0">{(role.name || '?').slice(0, 1)}</div>}
                                    <span className="min-w-0 flex-1">
                                        <strong className="block text-xs font-bold text-stone-800 truncate">{role.name}</strong>
                                        <em className="block not-italic text-[10px] text-stone-400 truncate mt-0.5">{role.description || '一个你熟悉的角色'}</em>
                                    </span>
                                    <PaperPlaneTilt size={15} weight="bold" className="text-emerald-600 shrink-0" />
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default WishNewsApp;
