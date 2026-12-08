/**
 * 音乐人格档案 · 手动编辑
 *
 * 为什么需要：LLM 生成的品味档案经常"差点意思" —— 艺人不对、歌单撞主题、签名不像 ta。
 * 与其反复重新生成（还清空已有歌），不如让用户直接改。
 *
 * 支持两种填法：
 * 1. 逐项手改（bio / 曲风 / 钟爱的人 / 歌单增删改）
 * 2. 从文本导入 —— 把 AI 写好的 JSON 或「歌单名 | 描述」清单粘进来，一键填表
 *
 * 只改"品味档案"这一层。歌单里的歌不动（歌的增删仍在拜访页的歌单详情里做）。
 */
import React, { useMemo, useRef, useState } from 'react';
import { ArrowLeft, Plus, Trash, Check, ArrowDown, X } from '@phosphor-icons/react';
import type { CharMusicProfile, CharPlaylist, SongMood } from '../../types';
import { C } from './MusicUI';

const MOODS: { value: SongMood; label: string }[] = [
    { value: 'happy', label: '愉快' },
    { value: 'sad', label: '难过' },
    { value: 'romantic', label: '浪漫' },
    { value: 'angry', label: '宣泄' },
    { value: 'chill', label: '慵懒' },
    { value: 'epic', label: '壮阔' },
    { value: 'nostalgic', label: '怀旧' },
    { value: 'dreamy', label: '梦境' },
];

interface PlaylistDraft {
    /** 老歌单的 id；新建的为空 */
    id?: string;
    title: string;
    description: string;
    mood?: SongMood;
    /** 已有歌曲数，仅用于删除提示 */
    songCount: number;
}

interface Draft {
    bio: string;
    genres: string[];
    artists: string[];
    playlists: PlaylistDraft[];
}

const toDraft = (profile: CharMusicProfile): Draft => ({
    bio: profile.bio || '',
    genres: [...(profile.genreTags || [])],
    artists: (profile.signatureArtists || []).map(a => a.name).filter(Boolean),
    playlists: (profile.playlists || []).map(p => ({
        id: p.id, title: p.title, description: p.description, mood: p.mood, songCount: p.songs?.length || 0,
    })),
});

/** 极简解析：优先 JSON，失败则按「标题 | 描述」逐行收 */
const parseIncoming = (raw: string): Partial<Draft> | null => {
    const text = (raw || '').trim();
    if (!text) return null;

    // 1) JSON（容忍代码围栏、全角引号、尾逗号）
    let candidate = text.replace(/^```(?:json|JSON)?/i, '').replace(/```$/, '').trim();
    const braceStart = candidate.indexOf('{');
    const braceEnd = candidate.lastIndexOf('}');
    if (braceStart >= 0 && braceEnd > braceStart) candidate = candidate.slice(braceStart, braceEnd + 1);
    const repaired = candidate
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/,\s*([}\]])/g, '$1');
    try {
        const obj = JSON.parse(repaired);
        const out: Partial<Draft> = {};
        if (typeof obj?.bio === 'string') out.bio = obj.bio.trim().slice(0, 120);
        if (Array.isArray(obj?.genreTags)) out.genres = obj.genreTags.filter((t: any) => typeof t === 'string' && t.trim()).map((t: string) => t.trim().slice(0, 20));
        if (Array.isArray(obj?.signatureArtists)) {
            out.artists = obj.signatureArtists
                .map((a: any) => (typeof a === 'string' ? a : a?.name))
                .filter((n: any) => typeof n === 'string' && n.trim())
                .map((n: string) => n.trim().slice(0, 30));
        }
        if (Array.isArray(obj?.playlists)) {
            out.playlists = obj.playlists.slice(0, 8).map((p: any, i: number) => ({
                title: String(p?.title || `歌单 ${i + 1}`).trim().slice(0, 30),
                description: String(p?.description || '').trim().slice(0, 200),
                mood: MOODS.some(m => m.value === p?.mood) ? p.mood : undefined,
                songCount: 0,
            }));
        }
        return (out.bio || out.genres || out.artists || out.playlists) ? out : null;
    } catch { /* 走纯文本 */ }

    // 2) 纯文本：每行「歌单名 | 描述」或「歌单名 - 描述」
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const rows = lines
        .map(l => l.replace(/^[-*\d.、)\s]+/, ''))
        .map(l => {
            const m = l.split(/\s*[|｜]\s*/);
            if (m.length >= 2) return { title: m[0].trim().slice(0, 30), description: m.slice(1).join(' | ').trim().slice(0, 200), songCount: 0 };
            const n = l.split(/\s+[-—–]{1,2}\s+/);
            if (n.length >= 2) return { title: n[0].trim().slice(0, 30), description: n.slice(1).join(' - ').trim().slice(0, 200), songCount: 0 };
            return null;
        })
        .filter((r): r is PlaylistDraft => !!r && !!r.title);
    if (rows.length === 0) return null;
    return { playlists: rows.slice(0, 8) };
};

const inputStyle: React.CSSProperties = {
    width: '100%', padding: '8px 10px', borderRadius: 10, fontSize: 12,
    background: 'rgba(255,255,255,0.7)', border: `1px solid ${C.faint}55`,
    color: C.text, outline: 'none',
};

const MusicPersonaEditor: React.FC<{
    profile: CharMusicProfile;
    charName: string;
    onClose: () => void;
    onSave: (next: CharMusicProfile) => void;
}> = ({ profile, charName, onClose, onSave }) => {
    const [draft, setDraft] = useState<Draft>(() => toDraft(profile));
    const [tagInput, setTagInput] = useState('');
    const [artistInput, setArtistInput] = useState('');
    const [confirmDelete, setConfirmDelete] = useState<{ index: number; title: string; count: number } | null>(null);
    const [importOpen, setImportOpen] = useState(false);
    const [importText, setImportText] = useState('');
    const [importNote, setImportNote] = useState('');
    const importRef = useRef<HTMLTextAreaElement>(null);

    const patch = (next: Partial<Draft>) => setDraft(prev => ({ ...prev, ...next }));

    const addTag = () => {
        const v = tagInput.trim().replace(/^#/, '');
        if (!v) return;
        if (draft.genres.includes(v)) { setTagInput(''); return; }
        patch({ genres: [...draft.genres, v].slice(0, 12) });
        setTagInput('');
    };

    const addArtist = () => {
        const v = artistInput.trim();
        if (!v) return;
        if (draft.artists.includes(v)) { setArtistInput(''); return; }
        patch({ artists: [...draft.artists, v].slice(0, 12) });
        setArtistInput('');
    };

    const updatePlaylist = (index: number, next: Partial<PlaylistDraft>) => {
        const list = draft.playlists.map((p, i) => (i === index ? { ...p, ...next } : p));
        patch({ playlists: list });
    };

    const removePlaylist = (index: number) => {
        const pl = draft.playlists[index];
        // 有歌的歌单先问一句；无歌的直接删，不打扰
        if (pl.songCount > 0) { setConfirmDelete({ index, title: pl.title || '这个歌单', count: pl.songCount }); return; }
        patch({ playlists: draft.playlists.filter((_, i) => i !== index) });
    };
    const confirmRemove = () => {
        if (!confirmDelete) return;
        const { index } = confirmDelete;
        patch({ playlists: draft.playlists.filter((_, i) => i !== index) });
        setConfirmDelete(null);
    };

    const addPlaylist = () => {
        if (draft.playlists.length >= 12) return;
        patch({ playlists: [...draft.playlists, { title: '', description: '', songCount: 0 }] });
    };

    const applyImport = () => {
        const parsed = parseIncoming(importText);
        if (!parsed) {
            setImportNote('没认出来。可以粘 JSON，或者每行一句「歌单名 | 描述」。');
            return;
        }
        const parts: string[] = [];
        if (parsed.bio !== undefined) { patch({ bio: parsed.bio }); parts.push('签名'); }
        if (parsed.genres?.length) { patch({ genres: parsed.genres }); parts.push(`${parsed.genres.length} 个曲风`); }
        if (parsed.artists?.length) { patch({ artists: parsed.artists }); parts.push(`${parsed.artists.length} 位艺人`); }
        if (parsed.playlists?.length) { patch({ playlists: parsed.playlists }); parts.push(`${parsed.playlists.length} 个歌单`); }
        setImportNote(`已填入：${parts.join('、')}。检查后点右上角保存。`);
    };

    const doSave = () => {
        const now = Date.now();
        const oldByName = new Map((profile.signatureArtists || []).map(a => [a.name, a]));
        const artists = draft.artists
            .map(name => name.trim())
            .filter(Boolean)
            .map(name => oldByName.get(name) || { name });

        const playlists: CharPlaylist[] = draft.playlists.map((p, i) => {
            const old = p.id ? profile.playlists.find(x => x.id === p.id) : undefined;
            if (old) {
                return {
                    ...old,
                    title: p.title.trim() || old.title,
                    description: p.description.trim(),
                    mood: p.mood,
                    updatedAt: now,
                };
            }
            return {
                id: `pl-${now}-${i}-${Math.random().toString(36).slice(2, 6)}`,
                title: p.title.trim() || `歌单 ${i + 1}`,
                description: p.description.trim(),
                coverStyle: `gradient-0${(i % 6) + 1}`,
                songs: [],
                mood: p.mood,
                createdAt: now,
                updatedAt: now,
            };
        });

        onSave({
            ...profile,
            bio: draft.bio.trim(),
            genreTags: draft.genres.map(g => g.trim()).filter(Boolean),
            signatureArtists: artists,
            playlists,
            updatedAt: now,
        });
    };

    const canSave = useMemo(() => draft.genres.filter(Boolean).length > 0 && draft.playlists.length > 0, [draft]);

    return (
        <div className="fixed inset-0 z-[60] flex flex-col" style={{ background: C.bg }}>
            {/* 顶栏 */}
            <div className="shrink-0 flex items-center gap-2 px-3 py-3 border-b"
                style={{ borderColor: `${C.faint}35`, background: C.bg }}>
                <button onClick={onClose} className="p-1.5 rounded-full active:scale-90 transition-transform">
                    <ArrowLeft size={18} color={C.text} />
                </button>
                <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold truncate" style={{ color: C.text, fontFamily: `'Noto Serif', serif` }}>
                        编辑音乐档案
                    </div>
                    <div className="text-[9px] truncate" style={{ color: C.faint }}>{charName}</div>
                </div>
                <button
                    onClick={doSave}
                    disabled={!canSave}
                    className="px-3 py-1.5 rounded-full text-[11px] text-white disabled:opacity-40 flex items-center gap-1"
                    style={{ background: `linear-gradient(135deg, ${C.primary}, ${C.accent})` }}
                >
                    <Check size={12} weight="bold" /> 保存
                </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5 shizuku-scrollbar">
                {/* 从文本导入 */}
                <div className="rounded-2xl p-3" style={{ background: `${C.soft}55`, border: `1px solid ${C.faint}35` }}>
                    <button onClick={() => { setImportOpen(v => !v); setTimeout(() => importRef.current?.focus(), 60); }}
                        className="w-full flex items-center justify-between text-left">
                        <span className="text-[11px] font-medium" style={{ color: C.primary }}>
                            从文本导入（让 AI 写好，粘进来）
                        </span>
                        <ArrowDown size={12} color={C.muted}
                            style={{ transform: importOpen ? 'rotate(180deg)' : 'none', transition: 'transform .18s' }} />
                    </button>
                    {importOpen && (
                        <div className="mt-2 space-y-2">
                            <textarea
                                ref={importRef}
                                value={importText}
                                onChange={e => { setImportText(e.target.value); setImportNote(''); }}
                                placeholder={'粘 JSON：{"bio":"...","genreTags":["..."],"signatureArtists":[{"name":"..."}],"playlists":[{"title":"...","description":"...","mood":"chill"}]}\n\n或者每行一句：\n深夜独处 | 凌晨三点还醒着的时候听\n清晨通勤 - 地铁上把脑子放空'}
                                rows={5}
                                className="w-full text-[11px] leading-relaxed p-2 rounded-lg resize-y"
                                style={{ ...inputStyle, fontFamily: 'ui-monospace, monospace' }}
                            />
                            <div className="flex items-center gap-2">
                                <button onClick={applyImport}
                                    className="px-3 py-1.5 rounded-full text-[11px] text-white"
                                    style={{ background: C.primary }}>
                                    解析并填入
                                </button>
                                <button onClick={() => { setImportText(''); setImportNote(''); }}
                                    className="px-3 py-1.5 rounded-full text-[11px]"
                                    style={{ color: C.muted, background: 'rgba(255,255,255,0.7)' }}>
                                    清空
                                </button>
                            </div>
                            {importNote && <div className="text-[10px] leading-relaxed" style={{ color: C.primary }}>{importNote}</div>}
                            <div className="text-[9px] leading-relaxed" style={{ color: C.faint }}>
                                导入会覆盖签名、曲风、钟爱的人和歌单列表；歌单里已收藏的歌不会被动。
                            </div>
                        </div>
                    )}
                </div>

                {/* 签名 */}
                <section>
                    <div className="text-[10px] tracking-[0.2em] uppercase mb-1.5" style={{ color: C.muted }}>音乐签名</div>
                    <input
                        value={draft.bio}
                        onChange={e => patch({ bio: e.target.value })}
                        placeholder="用 ta 的口吻写一句话"
                        maxLength={60}
                        style={inputStyle}
                    />
                    <div className="text-[9px] mt-1 text-right" style={{ color: C.faint }}>{draft.bio.length}/60</div>
                </section>

                {/* 曲风 */}
                <section>
                    <div className="text-[10px] tracking-[0.2em] uppercase mb-1.5" style={{ color: C.muted }}>曲风标签</div>
                    <div className="flex flex-wrap gap-1.5 mb-2">
                        {draft.genres.map(tag => (
                            <span key={tag} className="inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded-full"
                                style={{ background: `${C.accent}22`, color: C.primary, border: `1px solid ${C.accent}30` }}>
                                #{tag}
                                <button onClick={() => patch({ genres: draft.genres.filter(t => t !== tag) })} aria-label={`删除 ${tag}`}>
                                    <X size={10} weight="bold" />
                                </button>
                            </span>
                        ))}
                        {draft.genres.length === 0 && <span className="text-[10px]" style={{ color: C.faint }}>还没有标签</span>}
                    </div>
                    <div className="flex gap-2">
                        <input
                            value={tagInput}
                            onChange={e => setTagInput(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }}
                            placeholder="如 shoegaze、city-pop"
                            style={inputStyle}
                        />
                        <button onClick={addTag} className="px-3 rounded-lg shrink-0"
                            style={{ background: `${C.accent}30`, color: C.primary }}>
                            <Plus size={14} weight="bold" />
                        </button>
                    </div>
                </section>

                {/* 钟爱的人 */}
                <section>
                    <div className="text-[10px] tracking-[0.2em] uppercase mb-1.5" style={{ color: C.muted }}>钟爱的人（艺人）</div>
                    <div className="flex flex-wrap gap-1.5 mb-2">
                        {draft.artists.map(name => (
                            <span key={name} className="inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded-full"
                                style={{ background: `${C.sakura}30`, color: C.text, border: `1px solid ${C.sakura}55` }}>
                                {name}
                                <button onClick={() => patch({ artists: draft.artists.filter(a => a !== name) })} aria-label={`删除 ${name}`}>
                                    <X size={10} weight="bold" />
                                </button>
                            </span>
                        ))}
                        {draft.artists.length === 0 && <span className="text-[10px]" style={{ color: C.faint }}>还没有艺人</span>}
                    </div>
                    <div className="flex gap-2">
                        <input
                            value={artistInput}
                            onChange={e => setArtistInput(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addArtist(); } }}
                            placeholder="真实艺人名，如 户川纯"
                            style={inputStyle}
                        />
                        <button onClick={addArtist} className="px-3 rounded-lg shrink-0"
                            style={{ background: `${C.sakura}55`, color: C.text }}>
                            <Plus size={14} weight="bold" />
                        </button>
                    </div>
                </section>

                {/* 歌单 */}
                <section>
                    <div className="flex items-center justify-between mb-1.5">
                        <div className="text-[10px] tracking-[0.2em] uppercase" style={{ color: C.muted }}>
                            歌单 · {draft.playlists.length}
                        </div>
                        <button onClick={addPlaylist} className="inline-flex items-center gap-1 text-[10px]" style={{ color: C.primary }}>
                            <Plus size={11} weight="bold" /> 新增歌单
                        </button>
                    </div>
                    <div className="space-y-2">
                        {draft.playlists.map((pl, i) => (
                            <div key={pl.id || `new-${i}`} className="rounded-2xl p-3 space-y-2"
                                style={{ background: 'rgba(255,255,255,0.66)', border: `1px solid ${C.faint}35` }}>
                                <div className="flex items-center gap-2">
                                    <span className="text-[9px] w-4 shrink-0" style={{ color: C.faint }}>{i + 1}</span>
                                    <input
                                        value={pl.title}
                                        onChange={e => updatePlaylist(i, { title: e.target.value })}
                                        placeholder="歌单名"
                                        maxLength={30}
                                        style={{ ...inputStyle, fontWeight: 600 }}
                                    />
                                    <button onClick={() => removePlaylist(i)} aria-label={`删除歌单 ${pl.title || i + 1}`}
                                        className="p-1.5 shrink-0" style={{ color: C.danger }}>
                                        <Trash size={13} weight="bold" />
                                    </button>
                                </div>
                                <textarea
                                    value={pl.description}
                                    onChange={e => updatePlaylist(i, { description: e.target.value })}
                                    placeholder="角色口吻：什么时候听、为什么"
                                    rows={2}
                                    maxLength={200}
                                    className="resize-y"
                                    style={{ ...inputStyle, fontSize: 11 }}
                                />
                                <div className="flex items-center gap-2">
                                    <span className="text-[9px] shrink-0" style={{ color: C.faint }}>mood</span>
                                    <select
                                        value={pl.mood || ''}
                                        onChange={e => updatePlaylist(i, { mood: (e.target.value || undefined) as SongMood | undefined })}
                                        style={{ ...inputStyle, width: 'auto', flex: 1 }}
                                    >
                                        <option value="">不设</option>
                                        {MOODS.map(m => <option key={m.value} value={m.value}>{m.label}（{m.value}）</option>)}
                                    </select>
                                    {pl.songCount > 0 && (
                                        <span className="text-[9px] shrink-0" style={{ color: C.faint }}>{pl.songCount} 首</span>
                                    )}
                                </div>
                            </div>
                        ))}
                        {draft.playlists.length === 0 && (
                            <div className="text-[10px] py-3 text-center" style={{ color: C.faint }}>
                                至少要留一个歌单，否则页面会空掉。
                            </div>
                        )}
                    </div>
                    <div className="text-[9px] mt-2 leading-relaxed" style={{ color: C.faint }}>
                        这里只改歌单的名字、简介和 mood。歌单里的歌在拜访页展开歌单后增删。
                    </div>
                </section>

                <div className="h-4" />
            </div>

            {confirmDelete && (
                <div className="absolute inset-0 z-10 flex items-center justify-center px-6"
                    style={{ background: 'rgba(20,18,28,0.32)' }}
                    onClick={() => setConfirmDelete(null)}>
                    <div className="w-full max-w-[300px] rounded-2xl p-4 space-y-3"
                        style={{ background: C.bg, boxShadow: '0 16px 48px rgba(0,0,0,0.18)' }}
                        onClick={e => e.stopPropagation()}>
                        <div className="text-[13px] font-semibold" style={{ color: C.text }}>删掉「{confirmDelete.title}」？</div>
                        <div className="text-[11px] leading-relaxed" style={{ color: C.muted }}>
                            里面还有 {confirmDelete.count} 首歌，会一起消失。删掉后要用「让 ta 挑几首」重新找回来。
                        </div>
                        <div className="flex gap-2 pt-1">
                            <button onClick={() => setConfirmDelete(null)}
                                className="flex-1 py-2 rounded-xl text-[12px]"
                                style={{ background: 'rgba(255,255,255,0.8)', color: C.muted, border: `1px solid ${C.faint}45` }}>
                                留着
                            </button>
                            <button onClick={confirmRemove}
                                className="flex-1 py-2 rounded-xl text-[12px] text-white"
                                style={{ background: C.danger }}>
                                删除歌单
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default MusicPersonaEditor;
