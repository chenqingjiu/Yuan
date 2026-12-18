import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useOS } from '../context/OSContext';
import BackButton from '../components/os/BackButton';
import { DB } from '../utils/db';
import { Plus, FloppyDisk, Trash, ArrowLeft } from '@phosphor-icons/react';
import type { EssayRecord } from '../utils/wish/types';

function fmtDate(ts: number): string {
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const EssayApp: React.FC = () => {
    const { closeApp, addToast, characters, userProfile, activeCharacterId } = useOS();
    const [essays, setEssays] = useState<EssayRecord[]>([]);
    const [loaded, setLoaded] = useState(false);
    const [editing, setEditing] = useState<EssayRecord | null>(null);
    const [draftTitle, setDraftTitle] = useState('');
    const [draftContent, setDraftContent] = useState('');
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        try {
            const list = await DB.getEssays();
            setEssays(list);
        } catch {
            addToast('随笔读取失败', 'error');
        } finally {
            setLoaded(true);
        }
    }, [addToast]);

    useEffect(() => { void load(); }, [load]);

    const authorName = useCallback((charId: string): string => {
        if (charId === 'user') return userProfile?.name || '我';
        const c = characters.find(x => x.id === charId);
        return c ? c.name : (userProfile?.name || '我');
    }, [characters, userProfile]);

    const startNew = () => {
        setEditing({ id: '', charId: activeCharacterId || 'user', title: '', content: '', createdAt: Date.now(), updatedAt: Date.now() });
        setDraftTitle('');
        setDraftContent('');
    };

    const openEssay = (e: EssayRecord) => {
        setEditing(e);
        setDraftTitle(e.title || '');
        setDraftContent(e.content || '');
    };

    const save = async () => {
        if (!editing || saving) return;
        const content = draftContent.trim();
        if (!content) {
            addToast('正文还是空的', 'error');
            return;
        }
        setSaving(true);
        try {
            const now = Date.now();
            const rec: EssayRecord = editing.id
                ? { ...editing, title: draftTitle.trim() || '无题', content, updatedAt: now }
                : {
                    id: `es_${now}_${Math.random().toString(36).slice(2, 6)}`,
                    charId: editing.charId || 'user',
                    title: draftTitle.trim() || '无题',
                    content,
                    createdAt: now,
                    updatedAt: now,
                };
            await DB.saveEssay(rec);
            setEditing(null);
            await load();
        } catch {
            addToast('没存上，再试一次', 'error');
        } finally {
            setSaving(false);
        }
    };

    const remove = async () => {
        if (!editing || !editing.id) return;
        if (typeof window !== 'undefined' && !window.confirm('删掉这篇随笔？删了找不回来。')) return;
        try {
            await DB.deleteEssay(editing.id);
            setEditing(null);
            await load();
        } catch {
            addToast('删除失败', 'error');
        }
    };

    const totalChars = useMemo(() => essays.reduce((sum, e) => sum + (e.content?.length || 0), 0), [essays]);

    if (editing) {
        return (
            <div className="h-full w-full bg-[#f6f1e4] flex flex-col text-stone-800">
                <div className="shrink-0 border-b border-stone-300/70 bg-[#f6f1e4]" style={{ paddingTop: 'var(--chrome-top)' }}>
                    <div className="flex items-center gap-2 px-4 py-3">
                        <button
                            type="button"
                            onClick={() => setEditing(null)}
                            className="p-2 -ml-2 rounded-full hover:bg-black/5 active:scale-90 transition-transform text-stone-700"
                            aria-label="返回列表"
                        >
                            <ArrowLeft size={22} />
                        </button>
                        <span className="text-base font-bold tracking-wide text-stone-700" style={{ fontFamily: "'Noto Serif SC',serif" }}>随笔</span>
                        <div className="ml-auto flex items-center gap-2">
                            {editing.id && (
                                <button
                                    type="button"
                                    onClick={() => void remove()}
                                    className="p-2 rounded-full text-stone-400 hover:text-rose-600 hover:bg-rose-50 active:scale-90 transition-transform"
                                    aria-label="删除这篇"
                                >
                                    <Trash size={18} />
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => void save()}
                                disabled={saving}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-stone-800 text-stone-50 text-xs font-bold active:scale-95 transition-transform disabled:opacity-50"
                            >
                                <FloppyDisk size={15} />
                                {saving ? '保存中…' : '保存'}
                            </button>
                        </div>
                    </div>
                </div>
                <div className="flex-1 overflow-y-auto px-5 pb-10" style={{ paddingBottom: 'calc(2.5rem + var(--standalone-safe-area-bottom, 0px))' }}>
                    <div className="pt-4 pb-2 flex items-center gap-2 text-[10px] text-stone-400">
                        <span>{editing.id ? authorName(editing.charId) : authorName(editing.charId || activeCharacterId || 'user')}</span>
                        {editing.id && <span>· 写于 {fmtDate(editing.updatedAt)}</span>}
                    </div>
                    <input
                        value={draftTitle}
                        onChange={e => setDraftTitle(e.target.value)}
                        placeholder="标题（不写就记作无题）"
                        maxLength={80}
                        className="w-full bg-transparent text-xl font-bold text-stone-800 placeholder:text-stone-300 focus:outline-none mb-3"
                        style={{ fontFamily: "'Noto Serif SC',serif" }}
                    />
                    <textarea
                        value={draftContent}
                        onChange={e => setDraftContent(e.target.value)}
                        placeholder="想写什么写什么。"
                        className="w-full min-h-[50vh] bg-transparent resize-none text-[15px] leading-[1.9] text-stone-700 placeholder:text-stone-300 focus:outline-none"
                        style={{ fontFamily: "'Noto Serif SC',serif" }}
                    />
                    <div className="text-right text-[10px] text-stone-400 mt-2">{draftContent.length} 字</div>
                </div>
            </div>
        );
    }

    return (
        <div className="h-full w-full bg-[#f6f1e4] flex flex-col text-stone-800">
            <div className="shrink-0 border-b border-stone-300/70 bg-[#f6f1e4]" style={{ paddingTop: 'var(--chrome-top)' }}>
                <div className="flex items-center gap-2 px-4 py-3">
                    <BackButton onClick={closeApp} className="text-stone-700" />
                    <div className="min-w-0">
                        <h1 className="text-xl font-bold tracking-wide text-stone-800" style={{ fontFamily: "'Noto Serif SC',serif" }}>随笔</h1>
                        <div className="text-[10px] text-stone-400">{essays.length} 篇 · {totalChars} 字</div>
                    </div>
                    <button
                        type="button"
                        onClick={startNew}
                        className="ml-auto inline-flex items-center gap-1 px-3 py-2 rounded-full bg-stone-800 text-stone-50 text-xs font-bold active:scale-95 transition-transform"
                    >
                        <Plus size={15} weight="bold" /> 写一篇
                    </button>
                </div>
            </div>

            <div className="flex-1 overflow-y-auto px-4 pt-4" style={{ paddingBottom: 'calc(2.5rem + var(--standalone-safe-area-bottom, 0px))' }}>
                {!loaded && <div className="text-center text-stone-400 text-sm py-16">正在翻本子…</div>}
                {loaded && essays.length === 0 && (
                    <div className="text-center text-stone-400 text-sm py-16 leading-relaxed" style={{ fontFamily: "'Noto Serif SC',serif" }}>
                        本子还是空的。<br />
                        你可以自己写一篇，他哪天有兴致也会往这儿留东西。
                    </div>
                )}
                <div className="space-y-3">
                    {essays.map(e => (
                        <button
                            key={e.id}
                            type="button"
                            onClick={() => openEssay(e)}
                            className="w-full text-left rounded-2xl border border-stone-300/70 bg-[#fbf8f0] px-4 py-3.5 shadow-[0_1px_0_rgba(0,0,0,0.03)] active:scale-[0.99] transition-transform"
                        >
                            <div className="flex items-center gap-2">
                                <span className="text-[15px] font-bold text-stone-800 truncate" style={{ fontFamily: "'Noto Serif SC',serif" }}>{e.title || '无题'}</span>
                                <span className="ml-auto shrink-0 text-[10px] text-stone-400">{fmtDate(e.updatedAt)}</span>
                            </div>
                            <p className="mt-1.5 text-xs text-stone-500 leading-relaxed line-clamp-3 whitespace-pre-wrap">{e.content.slice(0, 160)}</p>
                            <div className="mt-2 flex items-center gap-2 text-[10px] text-stone-400">
                                <span>{authorName(e.charId)}</span>
                                <span>· {e.content.length} 字</span>
                            </div>
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
};

export default EssayApp;
