import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useOS } from '../context/OSContext';
import BackButton from '../components/os/BackButton';
import { DB } from '../utils/db';
import { CodeBlock, DownloadSimple, Copy, Trash, X, ArrowSquareOut } from '@phosphor-icons/react';
import { formatBytes, utf8Bytes } from '../utils/wish/protocol';
import { buildWorkExport, buildWorkSrcDoc } from '../utils/wish/workRender';
import { WISH_WORK_MAX_COUNT, WISH_WORK_MAX_TOTAL_BYTES, type WishWorkRecord } from '../utils/wish/types';

function fmtDate(ts: number): string {
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const kindLabel: Record<string, string> = { html: 'HTML', svg: 'SVG', js: 'JS' };

const WishStudioApp: React.FC = () => {
    const { closeApp, addToast, characters, activeCharacterId } = useOS();
    const [works, setWorks] = useState<WishWorkRecord[]>([]);
    const [loaded, setLoaded] = useState(false);
    const [selected, setSelected] = useState<WishWorkRecord | null>(null);

    const load = useCallback(async () => {
        try {
            const list = await DB.getWishWorks();
            setWorks(list);
        } catch {
            addToast('作品读取失败', 'error');
        } finally {
            setLoaded(true);
        }
    }, [addToast]);

    useEffect(() => { void load(); }, [load]);
    useEffect(() => {
        const onUpdated = () => { void load(); };
        window.addEventListener('wish-updated', onUpdated);
        return () => window.removeEventListener('wish-updated', onUpdated);
    }, [load]);

    const totalBytes = useMemo(() => works.reduce((sum, w) => sum + utf8Bytes(w.code), 0), [works]);

    const authorName = useCallback((charId: string): string => {
        if (charId === 'user') return '我';
        const c = characters.find(x => x.id === charId);
        return c ? c.name : '';
    }, [characters]);

    const handleExport = (work: WishWorkRecord) => {
        try {
            const { fileName, mime, text } = buildWorkExport(work);
            const blob = new Blob([text], { type: mime });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fileName;
            a.rel = 'noopener';
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 10000);
            addToast(`已导出 ${fileName}，存到手机里点开就能看`, 'success');
        } catch {
            addToast('导出失败，试试复制代码', 'error');
        }
    };

    const handleCopy = async (work: WishWorkRecord) => {
        try {
            await navigator.clipboard.writeText(work.code);
            addToast('代码已复制', 'success');
        } catch {
            addToast('复制失败', 'error');
        }
    };

    const handleDelete = async (work: WishWorkRecord) => {
        if (typeof window !== 'undefined' && !window.confirm(`删掉《${work.title || '无题'}》？删了找不回来。`)) return;
        try {
            await DB.deleteWishWork(work.id);
            if (selected?.id === work.id) setSelected(null);
            await load();
        } catch {
            addToast('删除失败', 'error');
        }
    };

    if (selected) {
        return (
            <div className="relative h-full w-full bg-[#0f1115] flex flex-col text-stone-100">
                <div className="shrink-0 border-b border-white/10 bg-[#0f1115]" style={{ paddingTop: 'var(--chrome-top)' }}>
                    <div className="flex items-center gap-2 px-3 py-2.5">
                        <button
                            type="button"
                            onClick={() => setSelected(null)}
                            className="p-2 rounded-full text-stone-300 hover:bg-white/10 active:scale-90 transition-transform"
                            aria-label="关闭预览"
                        >
                            <X size={20} />
                        </button>
                        <div className="min-w-0 flex-1">
                            <div className="text-sm font-bold truncate">{selected.title || '无题'}</div>
                            <div className="text-[10px] text-stone-400">
                                {kindLabel[selected.kind] || selected.kind} · {formatBytes(utf8Bytes(selected.code))} · {fmtDate(selected.updatedAt)}
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={() => handleExport(selected)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-emerald-600 text-white text-[11px] font-bold active:scale-95 transition-transform"
                        >
                            <DownloadSimple size={16} weight="bold" /> 导出
                        </button>
                    </div>
                </div>
                <iframe
                    key={selected.id + selected.updatedAt}
                    title={selected.title || '作品预览'}
                    sandbox="allow-scripts"
                    srcDoc={buildWorkSrcDoc(selected)}
                    className="flex-1 w-full border-0 bg-[#0f1115]"
                />
                {selected.note && (
                    <div className="shrink-0 px-3 py-2 text-[10px] text-stone-400 border-t border-white/10 bg-[#0f1115]" style={{ paddingBottom: 'calc(0.5rem + var(--standalone-safe-area-bottom, 0px))' }}>
                        {selected.note}
                    </div>
                )}
            </div>
        );
    }

    const char = characters.find(c => c.id === activeCharacterId);

    return (
        <div className="h-full w-full bg-[#f5f3ef] flex flex-col text-stone-800">
            <div className="shrink-0 border-b border-stone-300/70 bg-[#f5f3ef]" style={{ paddingTop: 'var(--chrome-top)' }}>
                <div className="flex items-center gap-2 px-4 py-3">
                    <BackButton onClick={closeApp} className="text-stone-700" />
                    <h1 className="text-xl font-bold tracking-wide text-stone-800 flex items-center gap-1.5">
                        <CodeBlock size={21} weight="bold" className="text-violet-700" /> 愿造所
                    </h1>
                    <div className="ml-auto text-right text-[10px] text-stone-400 leading-tight">
                        <div>{works.length}/{WISH_WORK_MAX_COUNT} 件</div>
                        <div>{formatBytes(totalBytes)}/{formatBytes(WISH_WORK_MAX_TOTAL_BYTES)}</div>
                    </div>
                </div>
                <div className="px-4 pb-2.5 text-[10px] text-stone-500">
                    {char?.name || '他'}做的小东西都放在这里：HTML / SVG / JS 单文件，离线可跑；点开就能看，还能导出存手机。
                </div>
            </div>

            <div className="flex-1 overflow-y-auto px-4 pt-4" style={{ paddingBottom: 'calc(2.5rem + var(--standalone-safe-area-bottom, 0px))' }}>
                {loaded && works.length === 0 && (
                    <div className="text-center text-sm text-stone-400 py-16 leading-relaxed">
                        架子还是空的。<br />
                        他哪天来了兴致，会在这儿放个会动的小东西。
                    </div>
                )}
                <div className="space-y-3">
                    {works.map(w => (
                        <div key={w.id} className="rounded-2xl bg-white border border-stone-200/80 px-4 py-3.5 shadow-[0_1px_0_rgba(0,0,0,0.03)]">
                            <button
                                type="button"
                                onClick={() => setSelected(w)}
                                className="w-full text-left active:opacity-80"
                            >
                                <div className="flex items-center gap-2">
                                    <span className="text-[15px] font-bold text-stone-800 truncate">{w.title || '无题'}</span>
                                    <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 text-[10px] font-bold">{kindLabel[w.kind] || w.kind}</span>
                                    <span className="ml-auto text-[10px] text-stone-400">{formatBytes(utf8Bytes(w.code))}</span>
                                </div>
                                {w.note && <p className="mt-1.5 text-xs text-stone-500 leading-relaxed">{w.note}</p>}
                                <div className="mt-2 flex items-center gap-2 text-[10px] text-stone-400">
                                    <span>{fmtDate(w.updatedAt)}</span>
                                    {authorName(w.charId) && <span>· {authorName(w.charId)}</span>}
                                    <span className="ml-auto inline-flex items-center gap-1 text-violet-600 font-bold">
                                        打开看看 <ArrowSquareOut size={12} weight="bold" />
                                    </span>
                                </div>
                            </button>
                            <div className="mt-2.5 pt-2.5 border-t border-stone-100 flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => handleExport(w)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-stone-100 text-stone-600 text-[11px] font-bold active:scale-95 transition-transform"
                                >
                                    <DownloadSimple size={14} weight="bold" /> 导出
                                </button>
                                <button
                                    type="button"
                                    onClick={() => void handleCopy(w)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-stone-100 text-stone-600 text-[11px] font-bold active:scale-95 transition-transform"
                                >
                                    <Copy size={14} weight="bold" /> 复制代码
                                </button>
                                <button
                                    type="button"
                                    onClick={() => void handleDelete(w)}
                                    className="ml-auto p-1.5 rounded-full text-stone-400 hover:text-rose-600 active:scale-90 transition-transform"
                                    aria-label="删除作品"
                                >
                                    <Trash size={16} />
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
};

export default WishStudioApp;
