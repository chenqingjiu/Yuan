import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOS } from '../context/OSContext';
import { DB } from '../utils/db';
import { AppID, type CharacterProfile } from '../types';
import { Plus, FloppyDisk, Trash, ArrowLeft, PaperPlaneTilt, X } from '@phosphor-icons/react';
import type { EssayNote, EssayRecord } from '../utils/wish/types';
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

function fmtShort(ts: number): string {
    const d = new Date(ts);
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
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

type ForwardContext = { kind: 'essay' } | { kind: 'note'; noteId: string };

const NOTE_ROTATIONS = [-1.4, 1.1, -0.7, 1.5, -1.0, 0.8];

const EssayApp: React.FC = () => {
    const {
        closeApp, addToast, characters, userProfile,
        updateCharacter, setActiveCharacterId, openApp,
    } = useOS();
    const [essays, setEssays] = useState<EssayRecord[]>([]);
    const [loaded, setLoaded] = useState(false);
    const [editing, setEditing] = useState<EssayRecord | null>(null);
    const [draftTitle, setDraftTitle] = useState('');
    const [draftContent, setDraftContent] = useState('');
    const [saving, setSaving] = useState(false);
    const [authorPickerOpen, setAuthorPickerOpen] = useState(false);
    const [draftNote, setDraftNote] = useState('');
    const [noteSaving, setNoteSaving] = useState(false);
    const [forwardCtx, setForwardCtx] = useState<ForwardContext | null>(null);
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
        setEditing({ id: '', charId: 'user', title: '', content: '', createdAt: now, updatedAt: now });
        setDraftTitle('');
        setDraftContent('');
        setDraftNote('');
        setAuthorPickerOpen(false);
    };

    const openEssay = (e: EssayRecord) => {
        setEditing(e);
        setDraftTitle(e.title || '');
        setDraftContent(e.content || '');
        setDraftNote('');
        setAuthorPickerOpen(false);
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

    const addNote = async () => {
        if (!editing?.id) {
            addToast('先保存这篇随笔，再贴便签', 'info');
            return;
        }
        const content = draftNote.trim();
        if (!content || noteSaving) return;
        setNoteSaving(true);
        try {
            const all = await DB.getEssays();
            const fresh = all.find(e => e.id === editing.id) || editing;
            const now = Date.now();
            const note: EssayNote = {
                id: `en_${now}_${Math.random().toString(36).slice(2, 6)}`,
                authorId: 'user',
                content: content.slice(0, 400),
                createdAt: now,
            };
            const updated: EssayRecord = { ...fresh, charId: editing.charId || fresh.charId, notes: [...(fresh.notes || []), note] };
            await DB.saveEssay(updated);
            setEditing(updated);
            setDraftNote('');
            await load();
        } catch {
            addToast('便签没贴上，再试一次', 'error');
        } finally {
            setNoteSaving(false);
        }
    };

    const removeNote = async (noteId: string) => {
        if (!editing?.id) return;
        if (typeof window !== 'undefined' && !window.confirm('撕掉这张便签？')) return;
        try {
            const all = await DB.getEssays();
            const fresh = all.find(e => e.id === editing.id) || editing;
            const updated: EssayRecord = { ...fresh, charId: editing.charId || fresh.charId, notes: (fresh.notes || []).filter(n => n.id !== noteId) };
            await DB.saveEssay(updated);
            setEditing(updated);
            await load();
        } catch {
            addToast('没撕下来，再试一次', 'error');
        }
    };

    const openEssayForward = () => {
        if (!editing?.id) return;
        if (editing.content !== draftContent.trim() || (editing.title || '无题') !== (draftTitle.trim() || '无题')) {
            addToast('先保存这篇随笔，再转发', 'info');
            return;
        }
        setForwardCtx({ kind: 'essay' });
    };

    const forwardTo = async (role: CharacterProfile) => {
        if (!editing?.id || !forwardCtx) return;
        const title = editing.title || '无题';
        const body = editing.content || '';
        const essayAuthor = authorName(editing.charId);
        const dateStr = new Date().toISOString().slice(0, 10);
        try {
            if (forwardCtx.kind === 'essay') {
                const flatBody = body.replace(/\s+/g, ' ').trim();
                const excerpt = `${flatBody.slice(0, 120)}${flatBody.length > 120 ? '…' : ''}`;
                updateCharacter(role.id, {
                    memories: [...(role.memories || []), {
                        id: `mem-essay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                        date: dateStr,
                        summary: `「${title}」是${essayAuthor}写的一篇随笔：${excerpt}`,
                        mood: 'creative',
                    }],
                });
                await DB.saveMessage({
                    charId: role.id,
                    role: 'user',
                    type: 'essay_card',
                    content: title,
                    metadata: {
                        essayShare: {
                            id: editing.id,
                            title,
                            content: body,
                            authorId: editing.charId,
                            authorName: essayAuthor,
                            createdAt: editing.createdAt,
                            updatedAt: editing.updatedAt,
                        },
                    },
                });
                addToast(`已转发给 ${role.name}，ta 已经读到这篇随笔`, 'success');
            } else {
                const note = (editing.notes || []).find(n => n.id === forwardCtx.noteId);
                if (!note) {
                    addToast('找不到这张便签', 'error');
                    return;
                }
                const noteAuthor = authorName(note.authorId);
                const flatBody = body.replace(/\s+/g, ' ').trim();
                const excerpt = `${flatBody.slice(0, 120)}${flatBody.length > 120 ? '…' : ''}`;
                updateCharacter(role.id, {
                    memories: [...(role.memories || []), {
                        id: `mem-essay-note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                        date: dateStr,
                        summary: `随笔《${title}》下有一张${noteAuthor}写的便签：${note.content.replace(/\s+/g, ' ').slice(0, 120)}`,
                        mood: 'creative',
                    }],
                });
                await DB.saveMessage({
                    charId: role.id,
                    role: 'user',
                    type: 'essay_note_card',
                    content: `《${title}》的便签`,
                    metadata: {
                        essayNoteShare: {
                            essayId: editing.id,
                            essayTitle: title,
                            essayContent: body,
                            essayExcerpt: flatBody.slice(0, 500),
                            noteId: note.id,
                            content: note.content,
                            authorId: note.authorId,
                            authorName: noteAuthor,
                            essayAuthorName: essayAuthor,
                            createdAt: note.createdAt,
                        },
                    },
                });
                addToast(`已把便签转发给 ${role.name}`, 'success');
            }
            setForwardCtx(null);
            setActiveCharacterId(role.id);
            openApp(AppID.Chat);
        } catch {
            addToast('转发失败，再试一次', 'error');
        }
    };

    const totalChars = useMemo(() => essays.reduce((sum, e) => sum + (e.content?.length || 0), 0), [essays]);

    if (editing) {
        const authorId = editing.charId || 'user';
        const notes = [...(editing.notes || [])].sort((a, b) => b.createdAt - a.createdAt);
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
                        <button type="button" onClick={openEssayForward} className="ew-share" aria-label="转发这篇随笔">
                            <PaperPlaneTilt size={16} weight="bold" />
                        </button>
                    )}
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
                                    <button
                                        type="button"
                                        className="ew-author-btn"
                                        onClick={() => setAuthorPickerOpen(v => !v)}
                                        aria-expanded={authorPickerOpen}
                                    >
                                        {authorName(authorId)}
                                    </button>
                                    {authorPickerOpen && (
                                        <div className="ew-author-pop">
                                            <button
                                                type="button"
                                                className={authorId === 'user' ? 'on' : ''}
                                                onClick={() => {
                                                    setEditing({ ...editing, charId: 'user' });
                                                    setAuthorPickerOpen(false);
                                                }}
                                            >
                                                {userProfile?.name || '我'}
                                            </button>
                                            {characters.map(c => (
                                                <button
                                                    key={c.id}
                                                    type="button"
                                                    className={authorId === c.id ? 'on' : ''}
                                                    onClick={() => {
                                                        setEditing({ ...editing, charId: c.id });
                                                        setAuthorPickerOpen(false);
                                                    }}
                                                >
                                                    {c.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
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

                    <section className="ew-notes" aria-label="便签墙">
                        <div className="ew-notes-head">
                            <div className="ew-notes-title">便签墙<span>批注</span></div>
                            <div className="ew-notes-sub">{editing.id ? `${notes.length} 张便签` : '保存这篇后可以贴便签'}</div>
                        </div>

                        {editing.id ? (
                            <div className="ew-note-form">
                                <textarea
                                    value={draftNote}
                                    onChange={e => setDraftNote(e.target.value)}
                                    placeholder="在页脚贴一张便签，写点批注或想说的话…"
                                    maxLength={400}
                                    rows={2}
                                />
                                <button
                                    type="button"
                                    onClick={() => void addNote()}
                                    disabled={noteSaving || !draftNote.trim()}
                                >
                                    {noteSaving ? '贴着…' : '贴便签'}
                                </button>
                            </div>
                        ) : (
                            <div className="ew-note-empty">先把这篇随笔保存下来，便签墙就会出现在这里。</div>
                        )}

                        {notes.length > 0 && (
                            <div className="ew-notes-wall">
                                {notes.map((n, i) => (
                                    <div
                                        key={n.id}
                                        className={`ew-note-card ${n.authorId === 'user' ? 'mine' : 'theirs'}`}
                                        style={{ transform: `rotate(${NOTE_ROTATIONS[i % NOTE_ROTATIONS.length]}deg)` }}
                                    >
                                        <div className="ew-note-pin" aria-hidden="true" />
                                        <div className="ew-note-head">
                                            <span className="ew-note-author">{authorName(n.authorId)}</span>
                                            <span className="ew-note-time">{fmtShort(n.createdAt)}</span>
                                        </div>
                                        <p className="ew-note-text">{n.content}</p>
                                        <div className="ew-note-actions">
                                            <button
                                                type="button"
                                                onClick={() => setForwardCtx({ kind: 'note', noteId: n.id })}
                                                aria-label="转发这张便签"
                                            >
                                                <PaperPlaneTilt size={13} weight="bold" /> 转给他
                                            </button>
                                            <button
                                                type="button"
                                                className="danger"
                                                onClick={() => void removeNote(n.id)}
                                                aria-label="撕掉这张便签"
                                            >
                                                <X size={13} weight="bold" />
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>
                </div>

                {forwardCtx && (
                    <div className="ew-forward-mask" onClick={() => setForwardCtx(null)}>
                        <div className="ew-forward-sheet" onClick={e => e.stopPropagation()}>
                            <div className="ew-forward-handle" aria-hidden="true" />
                            <div className="ew-forward-head">
                                <div>
                                    <h3>{forwardCtx.kind === 'essay' ? '把这篇随笔转发给谁？' : '把这张便签转发给谁？'}</h3>
                                    <p>{forwardCtx.kind === 'essay' ? '转发的角色会读到随笔全文，并记进自己的记忆' : '会带上便签内容和它贴着的随笔全文'}</p>
                                </div>
                                <button type="button" className="ew-forward-close" onClick={() => setForwardCtx(null)} aria-label="关闭">
                                    <X size={16} weight="bold" />
                                </button>
                            </div>
                            <div className="ew-forward-list">
                                {characters.length === 0 && <div className="ew-note-empty">还没有角色</div>}
                                {characters.map(role => (
                                    <button
                                        key={role.id}
                                        type="button"
                                        className="ew-forward-char"
                                        onClick={() => void forwardTo(role)}
                                    >
                                        <img src={role.avatar} alt="" />
                                        <span className="txt">
                                            <strong>{role.name}</strong>
                                            <em>{role.description || '一个你熟悉的角色'}</em>
                                        </span>
                                        <PaperPlaneTilt size={15} weight="bold" />
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                )}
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
                            {(e.notes?.length || 0) > 0 && <span>· {e.notes!.length} 张便签</span>}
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
