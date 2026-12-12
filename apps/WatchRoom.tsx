/**
 * 观影室 · 和角色同步看一部本地影片。
 *
 * 形态：全屏横屏，左侧画面，右侧窄条聊天（28%）。
 * 关系：对话直接写进主聊天记录 —— 和聊天、同行是同一个角色、同一份记忆，只是感官不同
 *       （同行给它眼睛，观影室给它耳朵和眼睛）。
 *
 * 片源：本地文件 / 录屏。视频不出设备。
 *   - 台词：播放时录 15 秒音频片 → 语音识别
 *   - 画面：独立隐藏 video 每 5 秒抽一帧 → 视觉模型写一句描述
 * 两者都只落成文本时间轴；视频本体不入库，重看时重新选文件即可续上进度和上下文。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOS } from '../context/OSContext';
import { DB } from '../utils/db';
import { ContextBuilder } from '../utils/context';
import { resolveDialogueApi } from '../utils/characterApi';
import { resolveVisionApiEndpoint } from '../utils/visionApi';
import {
    resolveCompanionVideoApi, selectedVideoProvider, videoProfile, videoRequestParameters,
    domesticMiniMaxVideoKey,
} from '../utils/companion/videoProviders';
import { LiveTranscript } from '../utils/watchRoom/liveTranscript';
import { VisualTimeline, FRAME_STEP, type VisualApi } from '../utils/watchRoom/visualTimeline';
import { filmFingerprint, type WatchRecord } from '../utils/watchRoom/types';
import { isBlobRef } from '../utils/blobRef';
import TokenImg from '../components/os/TokenImg';
import type { CharacterProfile, Message } from '../types';
import { CaretLeft, FilmSlate, UploadSimple, Trash, Play, CheckCircle, Check } from '@phosphor-icons/react';

/** 开播前先解析这么多秒，剩下的在后台慢慢补。
 *  2.5 秒一帧、每帧两张图，开播十几秒内就能让「已看」动起来。 */
const PRIME_SECONDS = 45;

/** 上次在观影室里选的是谁。绑定当时的主角色：主界面换了人，这里跟着换。 */
const WATCHER_KEY = 'sully.watchroom.watcher.v1';
const readWatcher = (base: string): string => {
    try {
        const raw = localStorage.getItem(WATCHER_KEY);
        if (!raw) return base;
        const memo = JSON.parse(raw) as { id?: string; base?: string };
        return memo?.id && memo.base === base ? memo.id : base;
    } catch {
        return base;
    }
};

const fmtTime = (s: number): string => {
    if (!Number.isFinite(s) || s < 0) return '00:00';
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = Math.floor(s % 60);
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
};

/** 头像是 emoji / 图片 / blob 令牌都有可能，统一在这里兜住。 */
const CharAvatar: React.FC<{ char: CharacterProfile | null; size: number }> = ({ char, size }) => {
    const v = (char?.avatar || '').trim();
    const asImage = !!v && (/^(https?:|data:|blob:)/i.test(v) || isBlobRef(v));
    const box: React.CSSProperties = {
        width: size, height: size, borderRadius: 999, flex: '0 0 auto', overflow: 'hidden',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'rgba(255,255,255,.1)', color: '#cfcdc6',
        fontSize: Math.round(size * 0.42), fontWeight: 700, lineHeight: 1,
    };
    if (asImage) {
        return (
            <div style={box}>
                <TokenImg value={v} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            </div>
        );
    }
    // 名字首字要按码点取，直接 slice(0,1) 会把 emoji 切成半个
    const initial = Array.from(char?.name || '?')[0] || '?';
    return <div style={box}>{v || initial}</div>;
};

/** 读片长和宽高，用来算指纹、决定要不要转横屏。 */
const readMeta = (url: string): Promise<{ duration: number; width: number; height: number }> => new Promise(resolve => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.src = url;
    const done = () => {
        const meta = {
            duration: Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0,
            width: v.videoWidth || 0,
            height: v.videoHeight || 0,
        };
        v.removeAttribute('src');
        resolve(meta);
    };
    v.addEventListener('loadedmetadata', done, { once: true });
    v.addEventListener('error', done, { once: true });
    setTimeout(done, 6000);
});

const WatchRoomApp: React.FC = () => {
    const { characters, activeCharacterId, apiConfig, userProfile, closeApp } = useOS();

    /** 观影室里的「谁陪你」独立于主界面：可以临时换人，不动全局当前角色。 */
    const [watcherId, setWatcherId] = useState(() => readWatcher(activeCharacterId));
    const char = characters.find(c => c.id === watcherId)
        || characters.find(c => c.id === activeCharacterId)
        || characters[0]
        || null;

    const [videoUrl, setVideoUrl] = useState('');
    const [title, setTitle] = useState('');
    const [msgs, setMsgs] = useState<Message[]>([]);
    const [input, setInput] = useState('');
    const [busy, setBusy] = useState(false);
    const [rotated, setRotated] = useState(false);
    const [err, setErr] = useState('');
    const [heard, setHeard] = useState(0);
    const [seen, setSeen] = useState(0);
    const [records, setRecords] = useState<WatchRecord[]>([]);
    const [resumeAt, setResumeAt] = useState<number | null>(null);
    const [exitAsk, setExitAsk] = useState(false);
    const [parsing, setParsing] = useState<{ done: number; total: number } | null>(null);
    const [mismatch, setMismatch] = useState('');
    /** 画面这类「少了也能聊」的提示，只挂状态行，不进聊天区 */
    const [visNote, setVisNote] = useState('');
    /** 声音采集是否真的接上了：idle 还没播，on 正常，off 这台机器抓不到 */
    const [asrMode, setAsrMode] = useState<'idle' | 'on' | 'off'>('idle');
    const [watcherOpen, setWatcherOpen] = useState(false);
    /** 片源本身是竖屏（手机录屏），就不用转横屏，否则人都得歪着看 */
    const [portraitSource, setPortraitSource] = useState(false);

    const videoRef = useRef<HTMLVideoElement | null>(null);
    const listRef = useRef<HTMLDivElement | null>(null);
    const urlRef = useRef('');
    const trRef = useRef<LiveTranscript | null>(null);
    const visRef = useRef<VisualTimeline | null>(null);
    /** 当前影片的元信息，时间轴写库时要用，避免闭包拿到旧值 */
    const curRef = useRef<{ id: string; title: string; size: number; duration: number } | null>(null);
    const wantRef = useRef<string>('');
    /** 上一次写库时的播放位置，避免每隔 30 秒重复写同一条 */
    const lastPersistRef = useRef(-1);

    if (!trRef.current) trRef.current = new LiveTranscript();
    if (!visRef.current) visRef.current = new VisualTimeline();

    // 语音识别复用「视频理解」那份硅基流动的 Key，不新增配置入口
    const asrKey = useMemo(() => {
        const cfg = apiConfig as any;
        return String(cfg?.videoApi?.apiKey || cfg?.visionApi?.apiKey || '').trim();
    }, [apiConfig]);

    // 画面描述走「同行」里配的视觉模型（默认 MiniMax M3.1-Flash）
    const visualApi = useMemo<VisualApi | null>(() => {
        const cfg = apiConfig as any;
        if (!cfg) return null;
        const provider = selectedVideoProvider(cfg);
        const resolved = resolveCompanionVideoApi(
            videoProfile(cfg, provider),
            domesticMiniMaxVideoKey(cfg),
            cfg.minimaxRegion === 'overseas' ? cfg.minimaxApiKey : '',
        );
        if (!resolved?.apiKey || !resolved.model) return null;

        // 官方视觉接口（尤其 MiniMax）对真人画面审核很严，影视剧、美妆、大面积皮肤
        // 都可能直接 422 image is sensitive。备用通道用「识图」那份配置，一般是中转站。
        const vision = resolveVisionApiEndpoint(cfg.visionApi);
        const norm = (u: string) => u.replace(/\/+$/, '').toLowerCase();
        const useFallback = vision
            && (vision.apiType ?? 'openai') === 'openai'
            && !(norm(vision.baseUrl) === norm(resolved.baseUrl) && vision.model === resolved.model);

        return {
            baseUrl: resolved.baseUrl,
            apiKey: resolved.apiKey,
            model: resolved.model,
            // 每帧只要一句话，把思考开到最低、输出压到 200 token 以内
            extraBody: { ...videoRequestParameters(resolved), max_completion_tokens: 200 },
            fallback: useFallback ? {
                baseUrl: vision.baseUrl,
                apiKey: vision.apiKey,
                model: vision.model,
                extraBody: { temperature: 0, max_tokens: 200 },
            } : undefined,
        };
    }, [apiConfig]);

    useEffect(() => {
        const tr = trRef.current!;
        tr.onLine = () => setHeard(tr.heardUntil);
        // 台词这层失败不该用红字砸聊天区，只提一句，8 秒后自己消失
        tr.onError = m => setVisNote(m);
        tr.onStatus = (state, note) => {
            setAsrMode(state === 'off' ? 'off' : 'on');
            if (note) setVisNote(note);
        };
        const vis = visRef.current!;
        vis.onLine = () => setSeen(vis.parsedUntil);
        vis.onProgress = (done, total) => setParsing(total > 0 ? { done, total } : null);
        // 画面这层是「有更好、没有也能聊」，出错只在状态行提一句，不往聊天区塞红字
        vis.onError = m => setVisNote(m);
        vis.onBlocked = reason => { setVisNote(reason); setParsing(null); };
        vis.onFallback = why => setVisNote(why === 'band'
            ? '整帧过不了内容审核，这一部只读字幕、不看画面'
            : '画面描述改用识图模型了');
        return () => { tr.stop(); vis.dispose(); };
    }, []);

    // 画面提示自己消失，别一直挂着
    useEffect(() => {
        if (!visNote) return;
        const timer = window.setTimeout(() => setVisNote(''), 8000);
        return () => window.clearTimeout(timer);
    }, [visNote]);

    // 全屏观看时藏掉状态栏。React 那条状态栏只认 theme 里的开关，靠层级压不住，
    // 所以直接按 class 找节点隐藏，退出时按原值还原，不动用户的外观设置。
    useEffect(() => {
        const root = document.documentElement;
        root.classList.add('sully-statusbar-hidden');
        const bar = document.querySelector<HTMLElement>('.sully-statusbar');
        const prev = bar?.style.visibility || '';
        if (bar) bar.style.visibility = 'hidden';
        return () => {
            root.classList.remove('sully-statusbar-hidden');
            if (bar) bar.style.visibility = prev;
        };
    }, []);

    // 竖屏设备转 90° 当横屏用；桌面/已经是横屏的容器不转，免得要歪头看。
    // 片源本身是竖屏（手机录屏）时也不转——转了人就得歪着躺，不如就当竖屏看。
    // 还没选片时也不转，否则首页的片单会跟着侧过来。
    useEffect(() => {
        const check = () => setRotated(!!videoUrl && window.innerHeight > window.innerWidth && !portraitSource);
        check();
        window.addEventListener('resize', check);
        window.addEventListener('orientationchange', check);
        return () => {
            window.removeEventListener('resize', check);
            window.removeEventListener('orientationchange', check);
        };
    }, [portraitSource, videoUrl]);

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

    const reloadRecords = useCallback(() => {
        DB.getWatchRecords().then(setRecords).catch(() => { /* 读不到就当没有记录 */ });
    }, []);

    useEffect(() => { reloadRecords(); }, [reloadRecords]);

    /** 换个人陪看：只影响观影室，不动主界面的当前角色，也不动已经聊过的记录。 */
    const switchWatcher = (id: string) => {
        setWatcherOpen(false);
        if (!id || id === char?.id) return;
        setWatcherId(id);
        setErr('');
        try { localStorage.setItem(WATCHER_KEY, JSON.stringify({ id, base: activeCharacterId })); } catch { /* 存不下就只在本次生效 */ }
    };

    useEffect(() => {
        if (!mismatch) return;
        const timer = window.setTimeout(() => setMismatch(''), 6000);
        return () => window.clearTimeout(timer);
    }, [mismatch]);

    /** 把当前进度和时间轴写进库。影片本体不存。 */
    const persist = useCallback(async (at: number, finished: boolean) => {
        const meta = curRef.current;
        if (!meta) return;
        const vis = visRef.current;
        const tr = trRef.current;
        // 没什么可记的（刚开播、没解析、没说话）就不用占一条记录
        if (at < 15 && !finished && !vis?.lines.length) return;
        try {
            await DB.saveWatchRecord({
                id: meta.id,
                title: meta.title,
                size: meta.size,
                duration: meta.duration,
                at,
                finished,
                updatedAt: Date.now(),
                visual: vis?.lines || [],
                transcript: tr?.lines || [],
                visualUntil: vis?.parsedUntil || 0,
            });
            lastPersistRef.current = at;
            reloadRecords();
        } catch (e) { console.warn('[WR] 保存记录失败', e); }
    }, [reloadRecords]);

    // 每 30 秒自动记一次进度。暂停着也算——很多人是看到一半退出去干别的，
    // 这时候 paused=true，如果只在播放时记，进度就停在最后一次播放的位置了。
    useEffect(() => {
        if (!videoUrl) return;
        const timer = window.setInterval(() => {
            const v = videoRef.current;
            if (!v) return;
            const at = v.currentTime || 0;
            if (Math.abs(at - lastPersistRef.current) < 5) return;
            lastPersistRef.current = at;
            const finished = v.duration > 0 && at / v.duration >= 0.92;
            void persist(at, finished);
        }, 30000);
        return () => window.clearInterval(timer);
    }, [videoUrl, persist]);

    /** 解析画面：先给开播前的两分钟，剩下的后台补。 */
    const runVisual = useCallback(async (from: number, to: number) => {
        const api = visualApi;
        const vis = visRef.current;
        if (!api || !vis || !urlRef.current) return;
        try {
            if (!vis.ready) await vis.prepare(urlRef.current, curRef.current?.duration || 0);
            await vis.run(from, to, api);
        } catch {
            /* 画面理解失败只是少一双眼，不影响看电影 */
        } finally {
            setSeen(vis.parsedUntil);
            setParsing(null);
        }
    }, [visualApi]);

    /** 起播：优先解析片头，八秒后再补剩下的，避免一上来就抢性能。 */
    const kickVisual = useCallback((from: number) => {
        const vis = visRef.current;
        if (!vis || !visualApi) return;
        const duration = curRef.current?.duration || 0;
        const primeEnd = Math.min(duration || PRIME_SECONDS, PRIME_SECONDS);
        const start = Math.max(0, Math.min(from, primeEnd - FRAME_STEP));
        void runVisual(start, primeEnd).then(() => {
            if (!duration || primeEnd >= duration) return;
            window.setTimeout(() => { void runVisual(primeEnd, duration); }, 8000);
        });
    }, [visualApi, runVisual]);

    const onPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;

        // 从记录列表点进来的意图要先读出来，下面会把它覆盖成本次文件的指纹
        const wantedId = wantRef.current;
        wantRef.current = '';

        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        const url = URL.createObjectURL(file);
        urlRef.current = url;
        const meta = await readMeta(url);
        const duration = meta.duration;
        const id = filmFingerprint(file.name, file.size, duration);
        const name = file.name.replace(/\.[^.]+$/, '');

        curRef.current = { id, title: name, size: file.size, duration };
        setVideoUrl(url);
        setTitle(name);
        setPortraitSource(meta.height > meta.width && meta.width > 0);
        setErr('');
        setMismatch('');
        setHeard(0);
        setSeen(0);
        setAsrMode('idle');
        setParsing(null);

        trRef.current?.stop();
        trRef.current?.clear();
        visRef.current?.clear();
        visRef.current?.dispose();

        let all: WatchRecord[] = [];
        try { all = await DB.getWatchRecords(); } catch { /* 没记录就按新片处理 */ }

        // 从记录列表点进来的：对不上指纹要说一声，别让人以为续上了
        const rec = all.find(r => r.id === id);
        const wantedRec = wantedId ? all.find(r => r.id === wantedId) : undefined;

        if (rec) {
            visRef.current?.restore(rec.visual || []);
            trRef.current?.restore(rec.transcript || []);
            setSeen(rec.visual?.length ? Math.max(...rec.visual.map(l => l.end)) : 0);
            setHeard(rec.transcript?.length ? Math.max(...rec.transcript.map(l => l.end)) : 0);
            if (rec.at > 15 && !rec.finished) setResumeAt(rec.at);
            kickVisual(rec.visualUntil || 0);
        } else {
            if (wantedRec) setMismatch(`这个文件对不上《${wantedRec.title}》，先当成新的一部。`);
            kickVisual(0);
        }
    };

    const applyResume = (at: number) => {
        setResumeAt(null);
        const v = videoRef.current;
        if (v && at > 0) {
            try { v.currentTime = at; } catch { /* 还不能 seek 就从头上开始 */ }
        }
    };

    /** 从记录列表点某一部：只能让用户重新选文件，浏览器不许我们静默读盘。 */
    const pickRecord = (rec: WatchRecord) => {
        wantRef.current = rec.id;
        document.getElementById('watch-room-file')?.click();
    };

    const removeRecord = async (id: string) => {
        try { await DB.deleteWatchRecord(id); } catch { /* 删不掉下次再删 */ }
        reloadRecords();
    };

    const resetFilm = () => {
        const v = videoRef.current;
        if (v) void persist(v.currentTime, v.duration > 0 && v.currentTime / v.duration >= 0.92);
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = '';
        setVideoUrl('');
        setTitle('');
        setPortraitSource(false);
        setHeard(0);
        setSeen(0);
        setAsrMode('idle');
        setParsing(null);
        setResumeAt(null);
        setMismatch('');
        curRef.current = null;
        trRef.current?.stop();
        trRef.current?.clear();
        visRef.current?.stop();
        visRef.current?.dispose();
        visRef.current?.clear();
    };

    const requestExit = () => {
        const v = videoRef.current;
        if (!v || !curRef.current) { closeApp(); return; }
        // 刚开了个头，没什么可问的；画面时间轴照存，下次不用重解析
        if ((v.currentTime || 0) < 15) {
            void persist(v.currentTime || 0, false).finally(() => closeApp());
            return;
        }
        setExitAsk(true);
    };

    const confirmExit = async (keep: boolean) => {
        const v = videoRef.current;
        if (v && curRef.current) {
            if (keep) {
                const finished = v.duration > 0 && v.currentTime / v.duration >= 0.92;
                await persist(v.currentTime, finished);
            } else if (curRef.current) {
                try { await DB.deleteWatchRecord(curRef.current.id); } catch { /* 删不掉也无所谓 */ }
            }
        }
        setExitAsk(false);
        closeApp();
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
            // 台词只有一个来源：画面下方烧进去的字幕，靠抽帧看图抄下来。
            // 语音识别在配乐、环境音、方言下会整段幻觉（"算。说说说。那心"这种），
            // 之前按「谁长用谁」反而让乱码顶掉了真字幕，所以她念的全是识别器的胡话。
            const subText = visRef.current?.subsAround(at) || '';
            const heardRaw = trRef.current?.around(at) || '';
            const visualText = visRef.current?.recentDesc(at, 3) || '';
            // 整段都没读到字幕时，才把识别结果当「旁听」给出，并且明说不可信
            const heardText = !subText ? heardRaw : '';
            const lines: string[] = [
                `【观影场景】你正和${userProfile.name}一起在观影室看《${title || '一部影片'}》，现在播放到 ${fmtTime(at)}。`,
            ];
            if (visualText) lines.push(`【画面】${visualText}`);
            if (subText) lines.push(`【台词】${subText}`);
            else if (heardText) {
                lines.push(`【旁听】这一段没读到字幕，只听见些模糊的声音：「${heardText}」。`
                    + `识别器在环境音下经常听岔，这只是背景，不要当成原话复述。`);
            }
            if (!visualText && !subText) {
                lines.push('这一段没看清也没读到字幕，别硬猜剧情，可以问对方刚才演了什么。');
            }
            lines.push('你对片子的了解只有两处：画面（含画面下方烧的字幕）和你此刻看到的那几帧。'
                + '台词就是字幕原文，不是你听来的；字幕没读到的段落就是没读到，不要靠猜补全。'
                + '被问起时如实说是看到的就行。');
            lines.push('聊天要自然，像坐在旁边小声说话；不要主动复述剧情简介，也不要把画面描述原样念出来，'
                + '但对方问起刚才说了什么，就照字幕转述。');
            const scene = lines.join('\n');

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

    const dialogStyle: React.CSSProperties = {
        position: 'absolute', inset: 0, zIndex: 5, background: 'rgba(4,4,6,.72)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
        backdropFilter: 'blur(6px)',
    };
    const cardStyle: React.CSSProperties = {
        width: 'min(420px, 88%)', borderRadius: 16, padding: '20px 20px 16px',
        background: '#14141a', border: '1px solid rgba(255,255,255,.1)',
        boxShadow: '0 18px 48px rgba(0,0,0,.55)',
    };
    // 竖屏时左侧只剩两百多像素，三个按钮横排会挤成两行字，放不下就换行
    const btnGhost: React.CSSProperties = {
        flex: '1 1 92px', height: 38, borderRadius: 10, border: '1px solid rgba(255,255,255,.14)',
        background: 'transparent', color: '#cfcdc6', fontSize: 12.5, fontWeight: 600,
        cursor: 'pointer', whiteSpace: 'nowrap',
    };
    const btnSolid: React.CSSProperties = {
        ...btnGhost, border: 'none', background: '#2b6b52', color: '#fff',
    };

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
                        <div style={{ width: '100%', maxWidth: 520, padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                            <FilmSlate size={40} weight="light" color="#6b6a66" />
                            <div style={{ marginTop: 12, fontSize: 15, fontWeight: 600, letterSpacing: 1 }}>观影室</div>
                            <div style={{ marginTop: 6, fontSize: 12, color: '#8a8880', lineHeight: 1.7, textAlign: 'center' }}>
                                选一部手机里的影片或录屏，视频只留在本机，
                                <br />
                                看完只记进度和剧情。
                            </div>

                            <button
                                onClick={() => setWatcherOpen(true)}
                                aria-label="切换观影人"
                                style={{
                                    marginTop: 12, display: 'inline-flex', alignItems: 'center', gap: 8,
                                    padding: '5px 12px 5px 5px', borderRadius: 999, cursor: 'pointer',
                                    background: 'rgba(255,255,255,.06)', border: '1px solid rgba(255,255,255,.12)',
                                    color: '#d6d3cc', fontSize: 12, fontWeight: 600, fontFamily: 'inherit',
                                }}
                            >
                                <CharAvatar char={char} size={22} />
                                和 {char?.name || '它'} 一起看
                                <span style={{ fontSize: 10.5, color: '#6f6d67', fontWeight: 500 }}>切换</span>
                            </button>
                            <label
                                style={{
                                    marginTop: 16, display: 'inline-flex', alignItems: 'center', gap: 7,
                                    padding: '10px 18px', borderRadius: 999, cursor: 'pointer',
                                    background: 'rgba(255,255,255,.1)', border: '1px solid rgba(255,255,255,.16)',
                                    fontSize: 13, fontWeight: 600,
                                }}
                            >
                                <UploadSimple size={16} />
                                选择影片
                                <input
                                    id="watch-room-file"
                                    type="file"
                                    accept="video/*"
                                    onChange={onPick}
                                    style={{ display: 'none' }}
                                />
                            </label>

                            {records.length > 0 && (
                                <div style={{ marginTop: 22, width: '100%' }}>
                                    <div style={{ fontSize: 10.5, letterSpacing: 1.2, color: '#6f6d67', marginBottom: 8 }}>
                                        最近看过
                                    </div>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: '34vh', overflowY: 'auto' }}>
                                        {records.slice(0, 8).map(r => {
                                            const pct = r.duration > 0 ? Math.min(100, Math.round((r.at / r.duration) * 100)) : 0;
                                            return (
                                                <div
                                                    key={r.id}
                                                    style={{
                                                        display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px',
                                                        borderRadius: 10, background: 'rgba(255,255,255,.045)',
                                                        border: '1px solid rgba(255,255,255,.06)',
                                                    }}
                                                >
                                                    <button
                                                        onClick={() => pickRecord(r)}
                                                        style={{
                                                            flex: 1, minWidth: 0, textAlign: 'left', background: 'none',
                                                            border: 'none', color: 'inherit', padding: 0, cursor: 'pointer',
                                                        }}
                                                    >
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                            {r.finished && <CheckCircle size={12} weight="fill" color="#4f9a76" />}
                                                            <span style={{ fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                {r.title}
                                                            </span>
                                                        </div>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 5 }}>
                                                            <div style={{ flex: 1, height: 3, borderRadius: 999, background: 'rgba(255,255,255,.1)', overflow: 'hidden' }}>
                                                                <div style={{ width: `${r.finished ? 100 : pct}%`, height: '100%', background: r.finished ? '#4f9a76' : '#8a7a4f' }} />
                                                            </div>
                                                            <span style={{ fontSize: 10, color: '#7a7872', flex: '0 0 auto' }}>
                                                                {r.finished ? '看完' : `${fmtTime(r.at)} / ${fmtTime(r.duration)}`}
                                                            </span>
                                                        </div>
                                                    </button>
                                                    <button
                                                        onClick={() => void removeRecord(r.id)}
                                                        aria-label={`删除记录 ${r.title}`}
                                                        style={{ background: 'none', border: 'none', color: '#5f5d58', cursor: 'pointer', padding: 4, display: 'flex' }}
                                                    >
                                                        <Trash size={14} />
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                    <div style={{ marginTop: 8, fontSize: 10, color: '#5f5d58', lineHeight: 1.6 }}>
                                        点一条会要你重新选那个文件——浏览器不许应用自己翻你的相册。
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {mismatch && (
                        <div style={{
                            position: 'absolute', bottom: 14, left: '50%', transform: 'translateX(-50%)',
                            padding: '8px 14px', borderRadius: 999, background: 'rgba(120,80,40,.85)',
                            fontSize: 11.5, color: '#f0e2cd', whiteSpace: 'nowrap', maxWidth: '92%',
                            overflow: 'hidden', textOverflow: 'ellipsis',
                        }}>
                            {mismatch}
                        </div>
                    )}

                    {/* 返回 / 换片 */}
                    <div style={{ position: 'absolute', top: 12, left: 12, display: 'flex', gap: 8 }}>
                        <button
                            onClick={requestExit}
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

                    {/* 续播确认 */}
                    {resumeAt !== null && (
                        <div style={dialogStyle}>
                            <div style={cardStyle}>
                                <div style={{ fontSize: 14, fontWeight: 700 }}>上次看到 {fmtTime(resumeAt)}</div>
                                <div style={{ fontSize: 12, color: '#8a8880', marginTop: 6, lineHeight: 1.6 }}>
                                    《{title}》的画面和台词都还在，接着看不用重新解析。
                                </div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
                                    <button style={btnGhost} onClick={() => applyResume(0)}>从头开始</button>
                                    <button style={btnSolid} onClick={() => applyResume(resumeAt)}>
                                        <Play size={12} weight="fill" style={{ marginRight: 4, verticalAlign: -1 }} />
                                        接着看
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* 退出确认 */}
                    {exitAsk && (() => {
                        const v = videoRef.current;
                        const at = v?.currentTime || 0;
                        const dur = v?.duration || 0;
                        const finished = dur > 0 && at / dur >= 0.92;
                        return (
                            <div style={dialogStyle}>
                                <div style={cardStyle}>
                                    <div style={{ fontSize: 14, fontWeight: 700 }}>
                                        {finished ? '这部看完了' : `已看到 ${fmtTime(at)}`}
                                    </div>
                                    <div style={{ fontSize: 12, color: '#8a8880', marginTop: 6, lineHeight: 1.6 }}>
                                        {finished
                                            ? '记下来，下次聊起这部它还能接得上。视频本身不会留。'
                                            : '记住看到哪儿，下次选同一个文件就能接着看。视频本身不会留。'}
                                    </div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
                                        <button style={btnGhost} onClick={() => setExitAsk(false)}>继续看</button>
                                        <button style={btnGhost} onClick={() => void confirmExit(false)}>不记了</button>
                                        <button style={btnSolid} onClick={() => void confirmExit(true)}>
                                            {finished ? '记下来' : '记住进度'}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        );
                    })()}
                </div>

                {/* 右：聊天 */}
                <div style={{ flex: '0 0 28%', minWidth: 190, maxWidth: 340, display: 'flex', flexDirection: 'column', background: '#0d0d11', borderLeft: '1px solid rgba(255,255,255,.07)' }}>
                    <div style={{ padding: '12px 12px 10px', borderBottom: '1px solid rgba(255,255,255,.06)', display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                        <button
                            onClick={() => setWatcherOpen(true)}
                            aria-label="切换观影人"
                            style={{ padding: 0, border: 'none', background: 'none', cursor: 'pointer', display: 'flex', flex: '0 0 auto' }}
                        >
                            <CharAvatar char={char} size={26} />
                        </button>
                        <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                                <div style={{ fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {char?.name || '角色'}
                                </div>
                                <button
                                    onClick={() => setWatcherOpen(true)}
                                    aria-label="更换观影人"
                                    style={{
                                        flex: '0 0 auto', padding: '1px 6px', borderRadius: 999, cursor: 'pointer',
                                        background: 'rgba(255,255,255,.07)', border: '1px solid rgba(255,255,255,.1)',
                                        color: '#8a8880', fontSize: 9, fontFamily: 'inherit', lineHeight: 1.5,
                                    }}
                                >
                                    换人
                                </button>
                            </div>
                            <div style={{ fontSize: 10, color: asrKey && asrMode !== 'off' ? '#7a7872' : '#a97676', lineHeight: 1.5 }}>
                                {!asrKey ? '没接语音识别' : asrMode === 'off' ? '抓不到播放声音' : `已听 ${fmtTime(heard)}`}
                                {seen > 0 ? ` · 已看 ${fmtTime(seen)}` : ''}
                            </div>
                            {visNote && (
                                <div style={{ fontSize: 9.5, color: '#c9a06a', lineHeight: 1.45, marginTop: 2 }}>
                                    {visNote}
                                </div>
                            )}
                        </div>
                        {parsing && (
                            <div style={{ fontSize: 9.5, color: '#6f6d67', textAlign: 'right', lineHeight: 1.4, flex: '0 0 auto' }}>
                                看画面
                                <br />
                                {Math.round((parsing.done / Math.max(1, parsing.total)) * 100)}%
                            </div>
                        )}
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

                {/* 换个人陪看 */}
                {watcherOpen && (
                    <div style={dialogStyle} onClick={() => setWatcherOpen(false)}>
                        <div
                            style={{ ...cardStyle, width: 'min(380px, 92%)', maxHeight: '86%' }}
                            onClick={e => e.stopPropagation()}
                        >
                            <div style={{ fontSize: 13.5, fontWeight: 700 }}>和谁一起看</div>
                            <div style={{ fontSize: 11, color: '#8a8880', marginTop: 5, lineHeight: 1.6 }}>
                                换个人陪你看这一部。聊的话会记在各自和你的对话里。
                            </div>
                            <div style={{ marginTop: 12, maxHeight: '46vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                                {characters.map(c => {
                                    const active = c.id === char?.id;
                                    return (
                                        <button
                                            key={c.id}
                                            onClick={() => switchWatcher(c.id)}
                                            aria-label={`和 ${c.name} 一起看`}
                                            style={{
                                                display: 'flex', alignItems: 'center', gap: 9, padding: '7px 9px',
                                                borderRadius: 10, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                                                background: active ? 'rgba(43,107,82,.22)' : 'rgba(255,255,255,.045)',
                                                border: `1px solid ${active ? 'rgba(79,154,118,.45)' : 'rgba(255,255,255,.06)'}`,
                                                color: '#e8e6e1',
                                            }}
                                        >
                                            <CharAvatar char={c} size={30} />
                                            <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                {c.name}
                                            </span>
                                            {active && <Check size={14} weight="bold" color="#6fbf95" />}
                                        </button>
                                    );
                                })}
                            </div>
                            <button
                                style={{ ...btnGhost, flex: 'none', width: '100%', marginTop: 12 }}
                                onClick={() => setWatcherOpen(false)}
                            >
                                取消
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>,
        document.body,
    );
};

export default WatchRoomApp;
