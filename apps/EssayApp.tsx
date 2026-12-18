import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOS } from '../context/OSContext';
import { DB } from '../utils/db';
import { Plus, FloppyDisk, Trash, ArrowLeft } from '@phosphor-icons/react';
import type { EssayRecord } from '../utils/wish/types';
import sealImg from '../assets/wish/essay-seal.png';
import butterflyImg from '../assets/wish/essay-butterfly.png';
import fernImg from '../assets/wish/essay-fern.png';
import './essay.css';

function pad2(n: number): string {
    return String(n).padStart(2, '0');
}

function fmtDate(ts: number): string {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fmtTime(ts: number): string {
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

const CN_NUM = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

function cnDay(n: number): string {
    if (n <= 10) return CN_NUM[n] || '一';
    if (n < 20) return `十${CN_NUM[n - 10]}`;
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    return `${CN_NUM[tens]}十${ones ? CN_NUM[ones] : ''}`;
}

function cnMonth(m: number): string {
    if (m <= 10) return CN_NUM[m];
    return `十${CN_NUM[m - 10]}`;
}

function cnDate(ts: number): string {
    const d = new Date(ts);
    return `${cnMonth(d.getMonth() + 1)}月${cnDay(d.getDate())}日`;
}

const Corner: React.FC<{ className: string }> = ({ className }) => (
    <span className={`essay-corner ${className}`} aria-hidden="true">
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.1">
            <path d="M1 7C1 3.7 3.7 1 7 1" />
            <path d="M1 11c4-1 7-4 8-8" />
            <circle cx="3" cy="3" r="1.2" fill="currentColor" stroke="none" />
        </svg>
    </span>
);

const EssayApp: React.FC = () => {
    const { closeApp, addToast, characters, userProfile, activeCharacterId } = useOS();
    const [essays, setEssays] = useState<EssayRecord[]>([]);
    const [loaded, setLoaded] = useState(false);
    const [editing, setEditing] = useState<EssayRecord | null>(null);
    const [draftTitle, setDraftTitle] = useState('');
    const [draftContent, setDraftContent] = useState('');
    const [saving, setSaving] = useState(false);
    const bodyRef = useRef<HTMLTextAreaElement | null>(null);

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

    useEffect(() => {
        const el = bodyRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight}px`;
    }, [draftContent, editing]);

    const authorName = useCallback((charId: string): string => {
        if (charId === 'user') return userProfile?.name || '我';
        const c = characters.find(x => x.id === charId);
        return c ? c.name : (userProfile?.name || '我');
    }, [characters, userProfile]);

    const numberByEssay = useMemo(() => {
        const map = new Map<string, number>();
        [...essays]
            .sort((a, b) => a.createdAt - b.createdAt)
            .forEach((e, i) => map.set(e.id, i + 1));
        return map;
    }, [essays]);

    const essayNo = (e: EssayRecord | null): number => {
        if (!e || !e.id) return essays.length + 1;
        return numberByEssay.get(e.id) || essays.length + 1;
    };

    const noText = (e: EssayRecord | null): string => `No.${String(essayNo(e)).padStart(3, '0')}`;

    const startNew = () => {
        const now = Date.now();
        setEditing({ id: '', charId: activeCharacterId || 'user', title: '', content: '', createdAt: now, updatedAt: now });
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
        const authorId = editing.charId || activeCharacterId || 'user';
        return (
            <div className="essay-root essay-write-page">
                <div className="ew-desk-lines" aria-hidden="true" />
                <div className="ew-grain" aria-hidden="true" />
                <div className="ew-vignette" aria-hidden="true" />

                <div className="ew-top" style={{ paddingTop: 'calc(var(--chrome-top) + 8px)' }}>
                    <button type="button" onClick={() => setEditing(null)} className="ew-back" aria-label="返回列表">
                        <ArrowLeft size={17} weight="bold" />
                    </button>
                    <div className="ew-head-txt">
                        <div className="ew-head-title">写随笔</div>
                        <div className="ew-head-sub">{authorName(authorId)} · 第 {essayNo(editing)} 篇</div>
                    </div>
                    {editing.id && (
                        <button type="button" onClick={() => void remove()} className="ew-del" aria-label="删除这篇">
                            <Trash size={16} weight="bold" />
                        </button>
                    )}
                    <button type="button" onClick={() => void save()} disabled={saving} className="ew-save">
                        <FloppyDisk size={15} weight="bold" />
                        {saving ? '保存中…' : '保存'}
                    </button>
                </div>

                <div className="ew-page-wrap">
                    <div className="ew-stage">
                        <div className="ew-sheet">
                            <div className="ew-inner">
                                <input
                                    value={draftTitle}
                                    onChange={e => setDraftTitle(e.target.value)}
                                    placeholder="标题（不写就记作无题）"
                                    maxLength={80}
                                    className="ew-title-input"
                                />
                                <div className="ew-meta">
                                    <i className="dot" />
                                    <span>{authorName(authorId)}</span>
                                    <span>·</span>
                                    <span>{fmtDate(editing.createdAt)}</span>
                                    <span className="right">{draftContent.length} 字</span>
                                </div>
                                <textarea
                                    ref={bodyRef}
                                    value={draftContent}
                                    onChange={e => setDraftContent(e.target.value)}
                                    placeholder="想写什么写什么。"
                                    className="ew-body-input"
                                />
                                <div className="ew-foot">
                                    <span>随笔</span>
                                    <span>·</span>
                                    <span>手记 {noText(editing)}</span>
                                    <span className="len">{editing.id ? `写于 ${fmtTime(editing.updatedAt)}` : '还没存'}</span>
                                </div>
                            </div>
                        </div>

                        <div className="ew-note">{cnDate(editing.createdAt || Date.now())}</div>
                        <svg className="ew-clip" viewBox="0 0 24 56" fill="none" stroke="#7b7670" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                            <path d="M17 14v26a5 5 0 0 1-10 0V10a3.3 3.3 0 0 1 6.6 0v26a1.8 1.8 0 0 1-3.6 0V16" stroke="#98928b" strokeWidth="2.8" />
                            <path d="M17 14v26a5 5 0 0 1-10 0V10a3.3 3.3 0 0 1 6.6 0v26a1.8 1.8 0 0 1-3.6 0V16" stroke="#5e5a55" strokeWidth="1" opacity="0.55" />
                        </svg>
                        <div className="ew-tape" aria-hidden="true" />
                        <img className="ew-butterfly" src={butterflyImg} alt="" aria-hidden="true" />
                        <img className="ew-fern" src={fernImg} alt="" aria-hidden="true" />
                        <div className="ew-stem-tape">标本 · {noText(editing)}</div>
                        <div className="ew-tag">随笔 · {noText(editing)}</div>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="essay-root essay-list-page">
            <div className="essay-ruled" aria-hidden="true" />
            <div className="essay-grain" aria-hidden="true" />

            <div className="essay-top" style={{ paddingTop: 'calc(var(--chrome-top) + 10px)' }}>
                <button type="button" onClick={closeApp} className="essay-back" aria-label="返回">
                    <ArrowLeft size={17} weight="bold" />
                </button>
                <div className="essay-title-wrap">
                    <div className="essay-title">随笔<span className="essay-seal">笺</span></div>
                    <div className="essay-sub">{essays.length} 篇 · {totalChars} 字</div>
                </div>
                <button type="button" onClick={startNew} className="essay-new-btn">
                    <Plus size={15} weight="bold" /> 写一篇
                </button>
            </div>

            <div className="essay-list">
                {!loaded && <div className="essay-empty">正在翻本子…</div>}
                {loaded && essays.length === 0 && (
                    <div className="essay-empty">
                        本子还是空的。<br />
                        你可以自己写一篇，他哪天有兴致也会往这儿留东西。
                    </div>
                )}
                {essays.map(e => (
                    <button key={e.id} type="button" onClick={() => openEssay(e)} className="essay-card">
                        <Corner className="tl" />
                        <Corner className="tr" />
                        <Corner className="br" />
                        <Corner className="bl" />
                        <img className="essay-wax" src={sealImg} alt="" aria-hidden="true" />
                        <div className="essay-card-head">
                            <div className="essay-card-title">{e.title || '无题'}</div>
                        </div>
                        <p className="essay-excerpt">{e.content}</p>
                        <div className="essay-card-foot">
                            <span className="essay-author"><i className="essay-dot" />{authorName(e.charId)}</span>
                            <span>·</span>
                            <span>{e.content.length} 字</span>
                            <span className="essay-words">{fmtDate(e.updatedAt)}</span>
                        </div>
                    </button>
                ))}
            </div>

            <div className="essay-page-stamp">随笔 · 手记</div>
        </div>
    );
};

export default EssayApp;
