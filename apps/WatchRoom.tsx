/**
 * 观影室 · 和角色同步看一部本地影片。
 *
 * 形态：全屏横屏，左侧画面，右侧窄条聊天（28%）。
 * 关系：对话直接写进主聊天记录 —— 和聊天、同行是同一个角色、同一份记忆，只是感官不同
 *       （同行给它眼睛，观影室给它耳朵）。
 *
 * 片源：本地文件 / 录屏。视频不出设备，只有 15 秒的音频片段会发给语音识别服务。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOS } from '../context/OSContext';
import { DB } from '../utils/db';
import { ContextBuilder } from '../utils/context';
import { resolveDialogueApi } from '../utils/characterApi';
import { LiveTranscript } from '../utils/watchRoom/liveTranscript';
import type { Message } from '../types';
import { CaretLeft, FilmSlate, UploadSimple } from '@phosphor-icons/react';

const fmtTime = (s: number): string => {
    if (!Number.isFinite(s) || s < 0) return '00:00';
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = Math.floor(s % 60);
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
};

const WatchRoomApp: React.FC = () => {
    const { characters, activeCharacterId, apiConfig, userProfile, closeApp } = useOS();
    const char = characters.find(c => c.id === activeCharacterId) || null;

    const [videoUrl, setVideoUrl] = useState('');
    const [title, setTitle] = useState('');
    const [msgs, setMsgs] = useState<Message[]>([]);
    const [input, setInput] = useState('');
    const [busy, setBusy] = useState(false);
    const [rotated, setRotated] = useState(false);
    const [err, setErr] = useState('');
    const [heard, setHeard] = useState(0);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const listRef = useRef<HTMLDivElement | null>(null);
    const urlRef = useRef('');
    const trRef = useRef<LiveTranscript | null>(null);
    if (!trRef.current) trRef.current = new LiveTranscript();

    // 语音识别复用「视频理解」那份硅基流动的 Key，不新增配置入口
    const asrKey = useMemo(() => {
        const cfg = apiConfig as any;
        return String(cfg?.videoApi?.apiKey || cfg?.visionApi?.apiKey || '').trim();
    }, [apiConfig]);

    useEffect(() => {
        const tr = trRef.current!;
        tr.onLine = () => setHeard(tr.heardUntil);
        tr.onError = m => setErr(m);
        return () => tr.stop();
    }, []);

    // 全屏观看时藏掉状态栏，退出时恢复
    useEffect(() => {
        const root = document.documentElement;
        root.classList.add('sully-statusbar-hidden');
        return () => { root.classList.remove('sully-statusbar-hidden'); };
    }, []);

    // 竖屏设备转 90° 当横屏用；桌面/已经是横屏的容器不转，免得要歪头看。
    useEffect(() => {
        const check = () => setRotated(window.innerHeight > window.innerWidth);
        check();
        window.addEventListener('resize', check);
        window.addEventListener('orientationchange', check);
        return () => {
            window.removeEventListener('resize', check);
            window.removeEventListener('orientationchange', check);
        };
    }, []);

    // 载入这个角色最近的对话，进观影室能接上前文
    useEffect(() => {
        if (!char) return;
        let alive = true;
        DB.getMessagesByCharId(char.id)
            .then(all => { if (alive) setMsgs(all.slice(-30)); })
            .catch(() => { /* 读不到历史不影响看电影 */ });
        return () => { alive = false; };
    }, [char?.id]);

    useEffect(() => {
        const el = listRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [msgs.length, busy]);

    // 卸载时释放对象 URL，否则这个 Blob 会一直被钉在内存里
    useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

    const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        const url = URL.createObjectURL(file);
        urlRef.current = url;
        setVideoUrl(url);
        setTitle(file.name.replace(/\.[^.]+$/, ''));
        setErr('');
        setHeard(0);
        if (trRef.current) {
            trRef.current.clear();
            trRef.current.resetCursor(0);
        }
    };

    const resetFilm = () => {
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = '';
        setVideoUrl('');
        setTitle('');
        setHeard(0);
        // 换片不能沿用上一部听到的台词，否则会串味
        if (trRef.current) {
            trRef.current.clear();
            trRef.current.resetCursor(0);
        }
    };

    const send = useCallback(async () => {
        const text = input.trim();
        if (!text || !char || busy) return;
        setInput('');
        setBusy(true);
        setErr('');
        const at = videoRef.current?.currentTime || 0;

        try {
            const meta = { watch: { title: title || '未命名影片', at } };
            const uid = await DB.saveMessage({
                charId: char.id, role: 'user', type: 'text', content: text, metadata: meta,
            });
            const userMsg: Message = {
                id: uid, charId: char.id, role: 'user', type: 'text', content: text,
                timestamp: Date.now(), metadata: meta,
            };
            setMsgs(prev => [...prev, userMsg]);

            const api = resolveDialogueApi(apiConfig, char as any);
            const heardText = trRef.current?.around(at) || '';
            const scene = `【观影场景】你正和${userProfile.name}一起在观影室看《${title || '一部影片'}》，现在播放到 ${fmtTime(at)}。你只能听到声音、看不到画面。${heardText ? `刚听到的台词：「${heardText}」` : '这一段的声音还没听清，别硬猜剧情。'}聊天要自然，像坐在旁边小声说话，不要复述剧情简介。`;
            const history = [...msgs.slice(-12), userMsg]
                .filter(m => m.type === 'text' && m.content)
                .map(m => ({
                    role: (m.role === 'assistant' ? 'assistant' : 'user') as 'assistant' | 'user',
                    content: m.content,
                }));
            // 场景说明只挂在最后这一条上，历史保持原样，避免每轮都重复一大段
            const withScene = history.map((m, i) =>
                i === history.length - 1 ? { ...m, content: `${scene}\n\n${m.content}` } : m
            );

            const built = await ContextBuilder.buildCharacterRequest(
                { char: char as any, user: userProfile, includeDetailedMemories: true, scene: 'apps.watchroom' } as any,
                withScene as any,
            );

            const res = await fetch(`${(api.baseUrl || '').replace(/\/+$/, '')}/chat/completions`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${api.apiKey}`,
                },
                body: JSON.stringify({ model: api.model, messages: built, stream: false }),
            });
            if (!res.ok) throw new Error(`模型返回 ${res.status}`);
            const data = await res.json();
            const reply = String(data?.choices?.[0]?.message?.content || '').trim();
            if (!reply) throw new Error('模型没有返回内容');

            const rid = await DB.saveMessage({
                charId: char.id, role: 'assistant', type: 'text', content: reply,
                metadata: { watch: { title: title || '未命名影片', at } },
            });
            setMsgs(prev => [...prev, {
                id: rid, charId: char.id, role: 'assistant', type: 'text', content: reply,
                timestamp: Date.now(),
            }]);
        } catch (e: any) {
            setErr(e?.message ? String(e.message) : '发送失败');
            setInput(text);
        } finally {
            setBusy(false);
        }
    }, [input, char, busy, apiConfig, userProfile, title, msgs]);

    const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void send();
        }
    };

    const stage: React.CSSProperties = rotated
        ? {
            position: 'absolute', top: '50%', left: '50%',
            width: '100vh', height: '100vw',
            transform: 'translate(-50%, -50%) rotate(90deg)',
            display: 'flex', overflow: 'hidden',
        }
        : { position: 'absolute', inset: 0, display: 'flex', overflow: 'hidden' };

    // 挂到 body 上：手机壳里有 transform / 安全区 padding，留在里面会被裁掉一条
    return createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 300, background: '#07070a', color: '#e8e6e1', fontFamily: 'system-ui,-apple-system,"PingFang SC",sans-serif' }}>
            <div style={stage}>
                {/* 左：画面 */}
                <div style={{ position: 'relative', flex: '1 1 auto', minWidth: 0, background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {videoUrl ? (
                        <video
                            ref={videoRef}
                            src={videoUrl}
                            controls
                            playsInline
                            onPlay={() => {
                                const v = videoRef.current;
                                const tr = trRef.current;
                                if (!v || !tr) return;
                                if (asrKey) tr.attach(v, asrKey);
                            }}
                            onSeeked={() => {
                                const v = videoRef.current;
                                if (v) trRef.current?.resetCursor(v.currentTime);
                            }}
                            style={{ width: '100%', height: '100%', objectFit: 'contain', background: '#000' }}
                        />
                    ) : (
                        <div style={{ textAlign: 'center', padding: 24 }}>
                            <FilmSlate size={44} weight="light" color="#6b6a66" />
                            <div style={{ marginTop: 14, fontSize: 15, fontWeight: 600, letterSpacing: 1 }}>观影室</div>
                            <div style={{ marginTop: 6, fontSize: 12, color: '#8a8880', lineHeight: 1.7, maxWidth: 320 }}>
                                选一部手机里的影片或录屏，和{char?.name || '它'}一起看。
                                <br />
                                视频只留在本机，不会上传。
                            </div>
                            <label
                                style={{
                                    marginTop: 18, display: 'inline-flex', alignItems: 'center', gap: 7,
                                    padding: '10px 18px', borderRadius: 999, cursor: 'pointer',
                                    background: 'rgba(255,255,255,.1)', border: '1px solid rgba(255,255,255,.16)',
                                    fontSize: 13, fontWeight: 600,
                                }}
                            >
                                <UploadSimple size={16} />
                                选择影片
                                <input type="file" accept="video/*" onChange={onPick} style={{ display: 'none' }} />
                            </label>
                        </div>
                    )}

                    {/* 返回 / 换片 */}
                    <div style={{ position: 'absolute', top: 12, left: 12, display: 'flex', gap: 8 }}>
                        <button
                            onClick={closeApp}
                            aria-label="退出观影室"
                            style={{ width: 34, height: 34, borderRadius: 999, border: '1px solid rgba(255,255,255,.18)', background: 'rgba(0,0,0,.45)', color: '#e8e6e1', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                        >
                            <CaretLeft size={17} />
                        </button>
                        {videoUrl && (
                            <button
                                onClick={resetFilm}
                                style={{ height: 34, padding: '0 12px', borderRadius: 999, border: '1px solid rgba(255,255,255,.18)', background: 'rgba(0,0,0,.45)', color: '#cfcdc6', fontSize: 12, cursor: 'pointer' }}
                            >
                                换一部
                            </button>
                        )}
                    </div>

                </div>

                {/* 右：聊天 */}
                <div style={{ flex: '0 0 28%', minWidth: 190, maxWidth: 340, display: 'flex', flexDirection: 'column', background: '#0d0d11', borderLeft: '1px solid rgba(255,255,255,.07)' }}>
                    <div style={{ padding: '12px 12px 10px', borderBottom: '1px solid rgba(255,255,255,.06)', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{ width: 26, height: 26, borderRadius: 999, background: 'rgba(255,255,255,.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, color: '#cfcdc6' }}>
                            {(char?.name || '?').slice(0, 1)}
                        </div>
                        <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12.5, fontWeight: 700 }}>{char?.name || '角色'}</div>
                            <div style={{ fontSize: 10, color: asrKey ? '#7a7872' : '#a97676' }}>
                                {asrKey ? (heard > 0 ? `已听到 ${fmtTime(heard)}` : '正在听…') : '未接入语音识别'}
                            </div>
                        </div>
                    </div>

                    <div ref={listRef} style={{ flex: 1, overflowY: 'auto', padding: '10px 10px 4px', display: 'flex', flexDirection: 'column', gap: 7 }}>
                        {msgs.length === 0 && (
                            <div style={{ fontSize: 11, color: '#66645f', lineHeight: 1.7, padding: '8px 2px' }}>
                                这里会接上你们之前的对话。
                            </div>
                        )}
                        {msgs.filter(m => m.type === 'text' && m.content).slice(-24).map(m => {
                            const mine = m.role === 'user';
                            return (
                                <div key={m.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '94%' }}>
                                    <div style={{
                                        padding: '7px 10px', borderRadius: mine ? '12px 12px 4px 12px' : '12px 12px 12px 4px',
                                        background: mine ? '#2b6b52' : 'rgba(255,255,255,.08)',
                                        border: mine ? 'none' : '1px solid rgba(255,255,255,.06)',
                                        fontSize: 12, lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                                    }}>
                                        {m.content}
                                    </div>
                                </div>
                            );
                        })}
                        {busy && (
                            <div style={{ alignSelf: 'flex-start', fontSize: 11, color: '#6f6d67', padding: '2px 4px' }}>……</div>
                        )}
                        {err && (
                            <div style={{ alignSelf: 'stretch', fontSize: 11, color: '#e08d8d', padding: '4px 2px', lineHeight: 1.5 }}>{err}</div>
                        )}
                    </div>

                    <div style={{ padding: 8, borderTop: '1px solid rgba(255,255,255,.06)', display: 'flex', gap: 6, alignItems: 'flex-end' }}>
                        <textarea
                            value={input}
                            onChange={e => setInput(e.target.value)}
                            onKeyDown={onKeyDown}
                            rows={1}
                            placeholder={videoUrl ? '说点什么…' : '先选一部影片'}
                            disabled={!videoUrl || !char}
                            style={{
                                flex: 1, minHeight: 34, maxHeight: 72, resize: 'none', padding: '9px 10px',
                                borderRadius: 10, border: '1px solid rgba(255,255,255,.1)',
                                background: 'rgba(255,255,255,.05)', color: '#e8e6e1', fontSize: 12,
                                outline: 'none', lineHeight: 1.4, fontFamily: 'inherit', opacity: videoUrl ? 1 : .5,
                            }}
                        />
                        <button
                            onClick={() => void send()}
                            disabled={!input.trim() || busy || !videoUrl}
                            style={{
                                height: 34, padding: '0 12px', borderRadius: 10, border: 'none',
                                background: input.trim() && !busy && videoUrl ? '#2b6b52' : 'rgba(255,255,255,.08)',
                                color: '#fff', fontSize: 12, fontWeight: 700,
                                cursor: input.trim() && !busy && videoUrl ? 'pointer' : 'default',
                            }}
                        >
                            发送
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body,
    );
};

export default WatchRoomApp;
