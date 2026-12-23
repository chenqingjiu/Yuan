import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOS } from '../context/OSContext';
import { DB } from '../utils/db';
import { ArrowLeft, CodeBlock, DownloadSimple, Copy, Trash, X, ArrowSquareOut, UploadSimple } from '@phosphor-icons/react';
import { formatBytes, utf8Bytes } from '../utils/wish/protocol';
import { buildWorkExport, buildWorkSrcDoc } from '../utils/wish/workRender';
import { shareOrDownloadBlob } from '../utils/shareExport';
import { WISH_WORK_MAX_COUNT, WISH_WORK_MAX_TOTAL_BYTES, type WishWorkRecord } from '../utils/wish/types';
import { buildImportedWork, findWorkScriptSyntaxError } from '../utils/wish/workImport';
import './wishStudio.css';

function fmtDate(ts: number): string {
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const kindLabel: Record<string, string> = { html: 'HTML', svg: 'SVG', js: 'JS' };

const StudioCircuits: React.FC = () => (
    <svg className="studio-circuits" viewBox="0 0 390 240" preserveAspectRatio="none" aria-hidden="true">
        <defs>
            <filter id="studioGlowWide" x="-80%" y="-80%" width="260%" height="260%">
                <feGaussianBlur stdDeviation="7" />
            </filter>
            <filter id="studioGlowMid" x="-60%" y="-60%" width="220%" height="220%">
                <feGaussianBlur stdDeviation="2.8" />
            </filter>
        </defs>
        <g fill="none" stroke="#1fff6a" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" opacity="0.32" filter="url(#studioGlowWide)">
            <path d="M0 198 H55 L76 178 H106 L130 156 H190" />
            <path d="M390 32 H346 L330 48 V86 L318 98" />
        </g>
        <g fill="none" stroke="#2bff74" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" opacity="0.62" filter="url(#studioGlowMid)">
            <path d="M0 198 H55 L76 178 H106 L130 156 H190" />
            <path d="M390 32 H346 L330 48 V86 L318 98" />
        </g>
        <g fill="none" stroke="#1ecdf2" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" opacity="0.3" filter="url(#studioGlowWide)">
            <path d="M0 96 H34 L58 120 H130" />
            <path d="M390 78 H350 L338 90 V140 L308 168 H272" />
        </g>
        <g fill="none" stroke="#2fd8f5" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.6" filter="url(#studioGlowMid)">
            <path d="M0 96 H34 L58 120 H130" />
            <path d="M390 78 H350 L338 90 V140 L308 168 H272" />
        </g>
        <g fill="#2bff74" opacity="0.55" filter="url(#studioGlowWide)">
            <circle cx="194" cy="156" r="8" />
            <circle cx="316" cy="98" r="8" />
        </g>
        <g fill="#2fd8f5" opacity="0.55" filter="url(#studioGlowWide)">
            <circle cx="270" cy="168" r="8" />
        </g>
        <g fill="none" stroke="#2bff74" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M0 198 H55 L76 178 H106 L130 156 H190" />
            <path d="M390 32 H346 L330 48 V86 L318 98" />
        </g>
        <g fill="none" stroke="#2fd8f5" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M0 96 H34 L58 120 H130" />
            <path d="M390 78 H350 L338 90 V140 L308 168 H272" />
        </g>
        <g fill="none" stroke="#f6fff9" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M0 96 H16" />
            <path d="M80 178 H100" />
        </g>
        <g fill="none" stroke="#f0fdff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M330 68 V86" />
            <path d="M338 110 V130" />
            <path d="M292 168 H274" />
        </g>
        <g>
            <circle cx="132" cy="120" r="3.8" fill="#f4fff9" />
            <circle cx="194" cy="156" r="4" fill="#2bff74" />
            <circle cx="316" cy="98" r="4" fill="#2bff74" />
            <circle cx="270" cy="168" r="3.8" fill="#2fd8f5" />
        </g>
        <g stroke="#2eff75" strokeWidth="1.2" opacity="0.22">
            <path d="M22 220 h12 v12 h-12 z" />
        </g>
    </svg>
);

const StudioBackdrop: React.FC = () => (
    <div className="studio-bg" aria-hidden="true">
        <div className="studio-grid" />
        <div className="studio-scan" />
        <div className="studio-vignette" />
    </div>
);

const WishStudioApp: React.FC = () => {
    const { closeApp, addToast, characters, activeCharacterId } = useOS();
    const [works, setWorks] = useState<WishWorkRecord[]>([]);
    const [loaded, setLoaded] = useState(false);
    const [selected, setSelected] = useState<WishWorkRecord | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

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

    const handleExport = async (work: WishWorkRecord) => {
        try {
            const { fileName, mime, text } = buildWorkExport(work);
            const blob = new Blob([text], { type: mime });
            const result = await shareOrDownloadBlob({ blob, fileName, shareTitle: fileName });
            if (result !== 'cancelled') addToast(`已导出 ${fileName}，存到手机里点开就能看`, 'success');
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

    const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        try {
            const code = await file.text();
            const result = buildImportedWork({ fileName: file.name, code, existing: works });
            if (!result.ok) {
                addToast(`导入失败：${result.error}`, 'error');
                return;
            }
            await DB.saveWishWork(result.work);
            await load();
            if (result.syntaxError) {
                addToast(`已导入《${result.work.title}》，脚本语法错误：${result.syntaxError}`, 'error');
            } else {
                addToast(`已导入《${result.work.title}》`, 'success');
            }
        } catch {
            addToast('导入失败，文件读不出来', 'error');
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
        const selectedSyntaxError = findWorkScriptSyntaxError(selected.kind, selected.code);
        return (
            <div className="studio-root">
                <div className="studio-bg" aria-hidden="true">
                    <div className="studio-grid" />
                    <div className="studio-scan" />
                    <div className="studio-vignette" />
                </div>
                <div className="studio-preview-top" style={{ paddingTop: 'calc(var(--chrome-top) + 8px)' }}>
                    <button
                        type="button"
                        onClick={() => setSelected(null)}
                        className="studio-preview-close"
                        aria-label="关闭预览"
                    >
                        <X size={18} weight="bold" />
                    </button>
                    <div className="studio-preview-info">
                        <div className="studio-preview-title">{selected.title || '无题'}</div>
                        <div className="studio-preview-meta">
                            {kindLabel[selected.kind] || selected.kind} · {formatBytes(utf8Bytes(selected.code))} · {fmtDate(selected.updatedAt)}
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => handleExport(selected)}
                        className="studio-export-btn"
                    >
                        <DownloadSimple size={14} weight="bold" /> 导出
                    </button>
                </div>
                {selectedSyntaxError && (
                    <div className="studio-syntax-warning">
                        脚本语法错误：{selectedSyntaxError}。预览可能无法运行，可导出或复制代码修复。
                    </div>
                )}
                <iframe
                    key={selected.id + selected.updatedAt}
                    title={selected.title || '作品预览'}
                    sandbox="allow-scripts"
                    srcDoc={buildWorkSrcDoc(selected)}
                    className="studio-preview-frame"
                />
                {selected.note && (
                    <div className="studio-preview-note">
                        {selected.note}
                    </div>
                )}
            </div>
        );
    }

    const char = characters.find(c => c.id === activeCharacterId);

    return (
        <div className="studio-root">
            <StudioBackdrop />
            <input
                ref={fileInputRef}
                type="file"
                className="studio-file-input"
                accept=".html,.htm,.svg,.js,text/html,image/svg+xml,text/javascript,application/javascript"
                onChange={e => { void handleImportFile(e); }}
            />

            <div className="studio-top" style={{ paddingTop: 'var(--chrome-top)' }}>
                <div className="studio-top-row">
                    <button type="button" onClick={closeApp} className="studio-back" aria-label="返回">
                        <ArrowLeft size={16} weight="bold" />
                    </button>
                    <div className="studio-title-box">
                        <div className="studio-title-icon">
                            <CodeBlock size={22} weight="bold" />
                        </div>
                        <div className="studio-title">愿造所</div>
                    </div>
                    <div className="studio-quota">
                        <div><b>{works.length}</b><span className="dim">/{WISH_WORK_MAX_COUNT}</span> 件</div>
                        <div><b>{formatBytes(totalBytes)}</b><span className="dim">/{formatBytes(WISH_WORK_MAX_TOTAL_BYTES)}</span></div>
                    </div>
                </div>
                <div className="studio-subline">
                    <span className="studio-subline-text">{char?.name || '他'}做的小东西都放在这里 · HTML / SVG / JS 单文件 · 离线可跑</span>
                    <button
                        type="button"
                        className="studio-import-btn"
                        onClick={() => fileInputRef.current?.click()}
                    >
                        <UploadSimple size={13} weight="bold" /> 导入
                    </button>
                </div>
            </div>

            <div className="studio-list">
                {loaded && works.length === 0 && (
                    <div className="studio-empty">
                        架子还是空的。<br />
                        他哪天来了兴致，会在这儿放个会动的小东西。<br />
                        <button
                            type="button"
                            className="studio-import-btn"
                            onClick={() => fileInputRef.current?.click()}
                        >
                            <UploadSimple size={13} weight="bold" /> 导入已有作品
                        </button>
                    </div>
                )}
                {works.map((w, i) => {
                    const syntaxError = findWorkScriptSyntaxError(w.kind, w.code);
                    return (
                    <div key={w.id} className="studio-card">
                        <button
                            type="button"
                            onClick={() => setSelected(w)}
                            className="studio-card-main"
                        >
                            <div className="studio-card-top">
                                <span className="studio-card-title">{w.title || '无题'}</span>
                                <span className={`studio-badge${i % 2 === 1 ? ' mag' : ''}`}>{kindLabel[w.kind] || w.kind}</span>
                                {syntaxError && <span className="studio-badge warn">语法错误</span>}
                                <span className="studio-size">{formatBytes(utf8Bytes(w.code))}</span>
                            </div>
                            {w.note && <p className="studio-desc">{w.note}</p>}
                            {syntaxError && <p className="studio-syntax-line">脚本语法错误：{syntaxError}</p>}
                            <div className="studio-meta">
                                <span>{fmtDate(w.updatedAt)}</span>
                                {authorName(w.charId) && <><span>·</span><span className="char">{authorName(w.charId)}</span></>}
                                <span className="studio-open-link">
                                    打开看看 <ArrowSquareOut size={12} weight="bold" />
                                </span>
                            </div>
                        </button>
                        <div className="studio-actions">
                            <button
                                type="button"
                                onClick={() => handleExport(w)}
                                className="studio-btn"
                            >
                                <DownloadSimple size={13} weight="bold" /> 导出
                            </button>
                            <button
                                type="button"
                                onClick={() => void handleCopy(w)}
                                className="studio-btn mag"
                            >
                                <Copy size={13} weight="bold" /> 复制代码
                            </button>
                            <button
                                type="button"
                                onClick={() => void handleDelete(w)}
                                className="studio-btn danger"
                                aria-label="删除作品"
                            >
                                <Trash size={14} weight="bold" />
                            </button>
                        </div>
                    </div>
                    );
                })}
                <div className="studio-footer">
                    <div className="studio-footer-line">STUDIO TERMINAL · 001</div>
                    <StudioCircuits />
                </div>
            </div>
        </div>
    );
};

export default WishStudioApp;
