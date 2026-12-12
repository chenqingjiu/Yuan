/**
 * 观影室 · 画面时间轴。
 *
 * 台词靠「听」（语音识别），画面靠「看」（视觉模型）。两边都不是聊天时现场发，
 * 而是先把片子转成一串「第几秒画面是什么」的文本，聊天时只取当前时刻附近那几条。
 *
 * 这样做的三个理由：重看不花钱；聊天模型不需要支持图片；一部电影的时间轴只有几十 KB。
 * 抽帧走一个独立的隐藏 video 元素，不碰用户正在看的那个，seek 不会打断播放。
 */
import type { TimelineLine } from './types';

// 硬字幕在 480px 宽下笔画会糊成一团，抬到 640 让字能认
const FRAME_WIDTH = 640;
const MAX_INFLIGHT = 4;
/**
 * 抽帧间隔。硬字幕一屏通常停 2～3 秒，3 秒一帧在实测里会漏掉三分之一。
 * 2.5 秒是覆盖率和花费的折中：8 分钟片子约 192 帧、两毛多。
 */
export const FRAME_STEP = 2.5;

/** 字幕带：只裁画面最下方这一截，按原始分辨率放大，专门给模型读字。 */
const BAND_TOP = 0.72;
const BAND_WIDTH = 880;
/** 单张字幕带的高度上限，竖屏片源裁下来会很高，不压一下 token 太贵 */
const BAND_MAX_H = 360;

/**
 * 硬字幕是没办法从视频里抠出来的，只能靠看图把字读下来。
 * 所以这里明确要求它顺带抄字幕——之前写「只当没看见」是为了不和语音识别打架，
 * 结果在没有语音识别的机器上就成了完全听不到台词。
 */
const PROMPT = `这是影视作品中的一帧。第一张是整帧画面，第二张是同一帧画面下方的放大图，专门用来看字幕。

画面：不超过 24 个汉字，说清在什么地方、有几个人、谁在做什么、穿什么或拿什么。
字幕：把画面上「人物正在说的那句话」原样抄下来（通常在画面下方，也可能做成贴纸浮在中间）；一张台词都没有就写「无」。

这些不是字幕，绝对不要抄：平台水印、账号名（如「抖音号：xxx」）、App 按钮和标签、进度条、标题花字以外的界面文字。
画面描述不要复述字幕内容；字幕那行原样抄，不加引号、不加解释、不要自己补字。`;

/** 整帧过不了内容审核时退到这一档：只给字幕带，不做画面描述。 */
const BAND_ONLY_PROMPT = `这是影视作品画面下方区域的放大图，专门用来看字幕。

字幕：把图里的台词字原样抄下来；一个字都没有就写「无」。
画面：一句话说这块区域能看出什么（谁的衣角、手、桌上的东西），看不出来就写「无」。

不要解释，不要补字。`;

/** 暂停定格那一帧的识别结果。desc 是画面，sub 是这一帧的字幕。 */
export type PausedShot = { at: number; desc: string; sub: string };

export type VisualApi = {
    baseUrl: string;
    apiKey: string;
    model: string;
    /** 各家官方接口的额外参数（思考强度、输出上限等），由调用方按 provider 给 */
    extraBody?: Record<string, unknown>;
    /**
     * 主通道被内容审核挡住时改走这个。
     * 官方视觉接口对真人画面审得严（影视剧、美妆、皮肤大面积入镜都可能被判 new_sensitive），
     * 备用一般填中转站的识图模型，同样是 OpenAI 兼容格式。
     */
    fallback?: VisualApi;
};

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const fmt = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
};

/** 解析模型输出的两行。它偶尔不按格式来，那就整段当画面描述。 */
function parseShot(raw: string): { desc: string; sub: string } {
    const text = String(raw || '').replace(/\r/g, '');
    const pick = (label: string) => {
        const m = text.match(new RegExp(`${label}[：:]\\s*([^\\n]*)`));
        return (m?.[1] || '').trim();
    };
    let desc = pick('画面');
    let sub = pick('字幕');
    const clean = (v: string) => v.replace(/^["「『]|["」』]$/g, '').trim();
    const empty = (v: string) => /^(无|没有|none|n\/?a|-{1,2}|（无）|\(无\)|暂无)$/i.test(v);
    desc = clean(desc);
    sub = clean(sub);
    // 模型有时把两行挤成一行，画面描述会把「字幕：」一起吞进来
    desc = desc.replace(/\s*字幕\s*[：:].*$/, '').trim();
    if (empty(sub)) sub = '';
    if (empty(desc)) desc = '';
    if (!desc && !sub) desc = text.replace(/\s+/g, ' ').trim();
    return { desc: desc.slice(0, 70), sub: sub.slice(0, 90) };
}

export class VisualTimeline {
    lines: TimelineLine[] = [];
    onLine?: (line: TimelineLine) => void;
    onProgress?: (done: number, total: number) => void;
    onError?: (message: string) => void;
    /** 画面彻底看不了时通知一次（内容审核），界面据此把状态改成「只听声音」 */
    onBlocked?: (reason: string) => void;
    /** 通道降级：'model' 换备用模型，'band' 整帧过不了审、只剩字幕带 */
    onFallback?: (why: 'model' | 'band') => void;

    private video: HTMLVideoElement | null = null;
    private canvas: HTMLCanvasElement | null = null;
    /** 定格帧单独一张画布：时间轴那边随时在改自己的尺寸，别互相踩 */
    private liveCanvas: HTMLCanvasElement | null = null;
    private stopped = false;
    private inflight = 0;
    private done = 0;
    private total = 0;
    /** 换片时递增，用来丢弃上一部还在路上的描述请求 */
    private gen = 0;
    /** 主通道已被审核挡住，后续直接走备用，别每帧都白打一次 */
    private useFallback = false;
    /** 整帧被审核挡住后，退成「只看字幕带」：画面没了，至少台词还在 */
    private subOnly = false;
    private visualOff = false;
    /** 有的中转不支持一条消息里放两张图，撞到一次就固定发单图 */
    private twoImages = true;
    /** 在途请求，退出观影室时一起掐掉，免得关掉页面还在往回打 422 */
    private aborts = new Set<AbortController>();
    /** 暂停定格的识别结果，按整秒缓存：同一个画面连问几句只花一次钱 */
    private frozenCache = new Map<number, PausedShot>();
    private frozenPending = new Map<number, Promise<PausedShot | null>>();

    /** 这条时间轴是不是已经彻底停工（审核拦截） */
    get blocked(): boolean {
        return this.visualOff;
    }

    get ready(): boolean {
        return !!this.video;
    }

    /** 挂上片源并等它能 seek。返回片长（秒），拿不到就用调用方给的兜底值。 */
    async prepare(url: string, fallbackDuration = 0): Promise<number> {
        this.disposeVideo();
        this.stopped = false;

        const v = document.createElement('video');
        v.src = url;
        v.muted = true;
        v.playsInline = true;
        v.preload = 'auto';
        this.video = v;

        return new Promise<number>(resolve => {
            let settled = false;
            const finish = (value: number) => {
                if (settled) return;
                settled = true;
                v.removeEventListener('loadedmetadata', onMeta);
                resolve(value);
            };
            const onMeta = () => {
                const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : fallbackDuration;
                finish(d);
            };
            v.addEventListener('loadedmetadata', onMeta, { once: true });
            v.addEventListener('error', () => finish(fallbackDuration), { once: true });
            // 某些录屏文件元数据迟迟不触发，兜底别让界面一直转
            setTimeout(() => finish(Number.isFinite(v.duration) && v.duration > 0 ? v.duration : fallbackDuration), 8000);
            if (v.readyState >= 1) onMeta();
        });
    }

    /** 把已存下来的时间轴接回来，重看时不用再解析。 */
    restore(lines: TimelineLine[]) {
        this.lines = [...lines].sort((a, b) => a.start - b.start);
    }

    clear() {
        this.lines = [];
        this.gen++;
        // 换片重置：上一部被审核挡住不代表这一部也不行
        this.useFallback = false;
        this.subOnly = false;
        this.visualOff = false;
        this.frozenCache.clear();
        this.frozenPending.clear();
        this.abortAll();
    }

    /** 解析 [from, to) 这段。已经有的点会跳过，所以可以分多次调用（先 2 分钟，再补剩下的）。 */
    async run(from: number, to: number, api: VisualApi, step = FRAME_STEP) {
        const v = this.video;
        if (!v || !api.apiKey || !api.model || this.visualOff) return;

        const duration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : to;
        const end = Math.min(to, duration);
        const gen = this.gen;
        const stamps: number[] = [];
        for (let t = Math.max(0, from); t < end - step / 2; t += step) {
            if (this.lines.some(l => Math.abs(l.start - t) < step / 2)) continue;
            stamps.push(t);
        }
        if (!stamps.length) return;

        this.total = stamps.length;
        this.done = 0;
        this.onProgress?.(0, this.total);

        /** 第一帧先单独跑一遍，确认这条通道能过审核，再放开并发。
         *  否则一次甩出四五帧，它们几乎同时被拒，日志里就是一片 422。 */
        let warmed = false;

        for (const t of stamps) {
            if (this.stopped || this.visualOff) return;
            while (this.inflight >= MAX_INFLIGHT && !this.stopped) await sleep(120);
            if (this.stopped || this.visualOff) return;

            const shot = await this.grab(v, t);
            if (!shot) {
                this.done++;
                this.onProgress?.(this.done, this.total);
                continue;
            }

            if (!warmed) {
                warmed = true;
                const r = await this.describe(api, shot, t, step, gen);
                this.done++;
                this.onProgress?.(this.done, this.total);
                // 首帧就撞墙（网络不通 / 通道废了），后面的帧没必要继续试
                if (r === 'error' || this.visualOff || this.stopped) return;
                continue;
            }

            this.inflight++;
            void this.describe(api, shot, t, step, gen).finally(() => {
                this.inflight--;
                this.done++;
                this.onProgress?.(this.done, this.total);
            });
        }
        // 等最后几路请求落地，不然调用方以为解析完了，其实描述还没回来
        while (this.inflight > 0 && !this.stopped) await sleep(150);
    }

    /** 取当前位置前后一段的画面描述。 */
    around(at: number, span = 30): string {
        return this.lines
            .filter(l => l.end >= at - span && l.start <= at + span)
            .map(l => l.text)
            .join(' / ');
    }

    /**
     * 取画面下方读到的字幕。硬字幕只能靠看图，所以这也是台词的一条来源。
     * 相邻几帧常常是同一句，去个重；只取最近几条，别把一分钟的字幕全塞进上下文。
     */
    subsAround(at: number, back = 75, ahead = 5, limit = 8): string {
        const hits = this.lines.filter(l => l.sub && l.end >= at - back && l.start <= at + ahead);
        const subs = hits.map(l => l.sub!).filter(Boolean);
        // 一句字幕常横跨两三帧，逐帧抄下来会重复。按「开头重合度」合并，
        // 留信息更全的那条；否则她会对着同一句话念三遍。
        const kept: string[] = [];
        for (const s of subs) {
            const prev = kept[kept.length - 1];
            if (prev) {
                if (prev === s) continue;
                let i = 0;
                while (i < prev.length && i < s.length && prev[i] === s[i]) i++;
                if (i / Math.min(prev.length, s.length) >= 0.5) {
                    if (s.length > prev.length) kept[kept.length - 1] = s;
                    continue;
                }
            }
            kept.push(s);
        }
        return kept.slice(-limit).join(' / ');
    }

    /**
     * 带时间码的字幕行，给「此刻前后」那段上下文用。
     * 没有时间码，她看到的就是一堆话；有了才知道哪句是刚说的、哪句是三分钟前的。
     */
    subsLines(at: number, back = 60, ahead = 3, limit = 6): string {
        const hits = this.lines.filter(l => l.sub && l.end >= at - back && l.start <= at + ahead);
        // 同一句常横跨两三帧，按开头重合度合并，留信息更全的那条
        const kept: TimelineLine[] = [];
        for (const l of hits) {
            const prev = kept[kept.length - 1];
            const cur = l.sub!;
            if (prev?.sub) {
                if (prev.sub === cur) continue;
                let i = 0;
                while (i < prev.sub.length && i < cur.length && prev.sub[i] === cur[i]) i++;
                if (i / Math.min(prev.sub.length, cur.length) >= 0.5) {
                    if (cur.length > prev.sub.length) kept[kept.length - 1] = l;
                    continue;
                }
            }
            kept.push(l);
        }
        return kept.slice(-limit)
            .map(l => `[${fmt(l.start)}-${fmt(l.end)}] ${l.sub}`)
            .join('\n');
    }

    /** 最近几条画面描述，够交代「现在在哪、在干什么」就行。 */
    recentDesc(at: number, limit = 3): string {
        return this.lines
            .filter(l => l.text && l.start <= at + 5 && l.end >= at - 30)
            .slice(-limit)
            .map(l => l.text)
            .join(' / ');
    }

    get parsedUntil(): number {
        return this.lines.length ? Math.max(...this.lines.map(l => l.end)) : 0;
    }

    stop() {
        this.stopped = true;
        this.abortAll();
    }

    /** 掐掉所有在途请求，退出应用时别让它们继续往回打失败日志。 */
    private abortAll() {
        for (const ac of this.aborts) {
            try { ac.abort(); } catch { /* 已结束 */ }
        }
        this.aborts.clear();
    }

    dispose() {
        this.stop();
        this.disposeVideo();
        this.canvas = null;
    }

    private disposeVideo() {
        const v = this.video;
        this.video = null;
        if (!v) return;
        try { v.pause(); } catch { /* 没在播 */ }
        v.removeAttribute('src');
        try { v.load(); } catch { /* 释放解码器 */ }
    }

    private seek(v: HTMLVideoElement, t: number): Promise<void> {
        if (Math.abs(v.currentTime - t) < 0.05 && v.readyState >= 2) return Promise.resolve();
        return new Promise<void>(resolve => {
            let settled = false;
            const finish = () => {
                if (settled) return;
                settled = true;
                v.removeEventListener('seeked', finish);
                resolve();
            };
            v.addEventListener('seeked', finish);
            // 关键帧稀疏的文件偶尔不触发 seeked，别在这儿卡死
            setTimeout(finish, 3000);
            try { v.currentTime = t; } catch { finish(); }
        });
    }

    /**
     * 抽一帧，出两张图：
     * - full：整帧缩到 640，用来看「在哪儿、在干嘛」
     * - band：只裁画面最下方一截，按原分辨率出，用来看字幕
     *
     * 字幕之所以读不准，很大一部分原因是整帧缩到 640 时那行小字已经糊了。
     * 单独裁一块出来不缩小，等于把字摆在模型眼前。
     */
    private async grab(
        v: HTMLVideoElement,
        t: number,
    ): Promise<{ full: string; band: string | null } | null> {
        try {
            await this.seek(v, t);
            const c = this.canvas || (this.canvas = document.createElement('canvas'));
            const vw = v.videoWidth || 720;
            const vh = v.videoHeight || 1280;
            const ctx = c.getContext('2d');
            if (!ctx) return null;

            const w = FRAME_WIDTH;
            const h = Math.max(2, Math.round(w * vh / vw));
            c.width = w;
            c.height = h;
            ctx.drawImage(v, 0, 0, w, h);
            const full = await this.toDataUrl(c);
            if (!full) return null;

            const top = Math.round(vh * BAND_TOP);
            const bandH = vh - top;
            if (bandH < 8) return { full, band: null };
            const scale = Math.min(1, BAND_WIDTH / vw, BAND_MAX_H / bandH);
            const bw = Math.max(2, Math.round(vw * scale));
            const bh = Math.max(2, Math.round(bandH * scale));
            c.width = bw;
            c.height = bh;
            ctx.drawImage(v, 0, top, vw, bandH, 0, 0, bw, bh);
            const band = await this.toDataUrl(c);
            return { full, band };
        } catch {
            return null;
        }
    }

    private toDataUrl(c: HTMLCanvasElement): Promise<string | null> {
        return new Promise(resolve => {
            c.toBlob(blob => {
                if (!blob) return resolve(null);
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = () => resolve(null);
                reader.readAsDataURL(blob);
            }, 'image/jpeg', 0.82);
        });
    }

    private async describe(
        api: VisualApi,
        frames: { full: string; band: string | null },
        at: number,
        step: number,
        gen: number,
    ): Promise<'ok' | 'sensitive' | 'error'> {
        if (this.visualOff) return 'error';

        const r = await this.resolveOnce(api, frames, at, true);
        if (r.kind === 'ok') {
            this.commit(r.text, at, step, gen);
            return 'ok';
        }
        // 网络错、超时，不值得为它把整部片子判死
        if (r.kind === 'error') return 'error';

        // 两条通道都嫌整帧敏感。审核是确定性的，不是偶发，所以第一次就停
        // —— 不然一整部片子会被拒上千次。
        if (!this.visualOff) {
            this.visualOff = true;
            this.onBlocked?.('这一部的画面被内容审核挡得死死的，只能先当没看见');
        }
        return 'sensitive';
    }

    /**
     * 走一遍通道链，拿一段描述文本，不写时间轴。
     *
     * 顺序：主通道 → 主通道被审核挡过就固定走备用 → 两条都不收整帧就退成
     * 「只发字幕带」。字幕带是黑底白字，几乎不会触发审核，而台词恰恰是
     * 用户最在意的部分。
     */
    private async resolveOnce(
        api: VisualApi,
        frames: { full: string; band: string | null },
        at: number,
        bandFallback: boolean,
    ): Promise<{ kind: 'ok'; text: string } | { kind: 'sensitive' | 'error' }> {
        // 已经被审核挡过的，直接走备用，不再先失败一次
        const first = this.useFallback && api.fallback ? api.fallback : api;
        const queue: VisualApi[] = [first];
        if (first === api && api.fallback) queue.push(api.fallback);

        for (let i = 0; i < queue.length; i++) {
            const target = queue[i];
            const r = await this.ask(target, frames, at);
            if (r.ok) return { kind: 'ok', text: r.text };
            // 网络错误、超时不值得换通道重试，留给下一次
            if (!r.sensitive) {
                if (r.message) this.onError?.(r.message);
                return { kind: 'error' };
            }
            // 主通道被内容审核挡住：以后固定走备用
            if (i === 0 && target === api && api.fallback) {
                this.useFallback = true;
                this.onFallback?.('model');
                continue;
            }
            break;
        }

        if (bandFallback && !this.subOnly && frames.band) {
            this.subOnly = true;
            this.onFallback?.('band');
            const target = this.useFallback && api.fallback ? api.fallback : api;
            const r = await this.ask(target, frames, at);
            if (r.ok) return { kind: 'ok', text: r.text };
            if (!r.sensitive && r.message) this.onError?.(r.message);
            return r.sensitive ? { kind: 'sensitive' } : { kind: 'error' };
        }
        return { kind: 'sensitive' };
    }

    /**
     * 暂停定格：直接从「正在看的那个 video」取画面，抓整帧 + 字幕带，读一次。
     *
     * 不走隐藏的 seek 元素，也不用等 seek —— 画面已经停在那儿了，drawImage
     * 拿到的就是最后一帧，静止、无运动模糊，字幕比边播边抽清楚得多。
     */
    async freeze(v: HTMLVideoElement, at: number, api: VisualApi): Promise<PausedShot | null> {
        const key = Math.round(at);
        const hit = this.frozenCache.get(key);
        if (hit) return hit;
        const running = this.frozenPending.get(key);
        if (running) return running;

        const job = (async (): Promise<PausedShot | null> => {
            const frames = await this.grabLive(v);
            if (!frames) return null;
            // 定格帧不参与整片熔断：这是用户主动问的这一刻，值得单独再试一次
            const r = await this.resolveOnce(api, frames, at, true);
            if (r.kind !== 'ok') return null;
            const shot = parseShot(r.text);
            const out: PausedShot = { at, desc: shot.desc, sub: shot.sub };
            this.frozenCache.set(key, out);
            return out;
        })().finally(() => { this.frozenPending.delete(key); });

        this.frozenPending.set(key, job);
        return job;
    }

    /** 已经读过的那一帧，同步取。发送时先看这个，命中的话不用等。 */
    frozen(at: number): PausedShot | null {
        return this.frozenCache.get(Math.round(at)) || null;
    }

    /**
     * 从正在播放的元素上直接抓一帧：整帧 1280 宽（字要看清），外加底部一条字幕带。
     * 比时间轴的 640 宽一档——暂停时不用考虑抽帧开销，一张图只换一次准确率。
     */
    private async grabLive(v: HTMLVideoElement): Promise<{ full: string; band: string | null } | null> {
        try {
            const vw = v.videoWidth;
            const vh = v.videoHeight;
            if (!vw || !vh) return null;
            const c = this.liveCanvas || (this.liveCanvas = document.createElement('canvas'));
            const ctx = c.getContext('2d');
            if (!ctx) return null;

            const w = Math.min(1280, Math.max(FRAME_WIDTH, vw));
            const h = Math.max(2, Math.round(w * vh / vw));
            c.width = w;
            c.height = h;
            ctx.drawImage(v, 0, 0, w, h);
            const full = await this.toDataUrl(c);
            if (!full) return null;

            const top = Math.round(vh * BAND_TOP);
            const bandH = vh - top;
            if (bandH < 8) return { full, band: null };
            const scale = Math.min(1, 1100 / vw, 420 / bandH);
            const bw = Math.max(2, Math.round(vw * scale));
            const bh = Math.max(2, Math.round(bandH * scale));
            c.width = bw;
            c.height = bh;
            ctx.drawImage(v, 0, top, vw, bandH, 0, 0, bw, bh);
            const band = await this.toDataUrl(c);
            return { full, band };
        } catch {
            return null;
        }
    }

    private commit(text: string, at: number, step: number, gen: number) {
        if (gen !== this.gen) return;
        const shot = parseShot(text);
        const line: TimelineLine = {
            start: at,
            end: at + step,
            // 画面描述读不出来时，拿字幕顶上，至少别留一条空行
            text: (shot.desc || shot.sub).slice(0, 60),
        };
        if (shot.sub) line.sub = shot.sub.slice(0, 80);
        this.lines.push(line);
        this.lines.sort((a, b) => a.start - b.start);
        this.onLine?.(line);
    }

    /** 单次请求。把「被审核」和「网络出错」分开，两者处理方式不一样。 */
    private async ask(
        api: VisualApi,
        frames: { full: string; band: string | null },
        at: number,
    ): Promise<{ ok: true; text: string } | { ok: false; sensitive: boolean; message: string }> {
        const bandOnly = this.subOnly || !frames.full;
        const band = frames.band;
        if (bandOnly && !band) {
            return { ok: false, sensitive: false, message: '这一帧没截到字幕区' };
        }

        // 有的中转一条消息只吃一张图，撞一次 400 之后就固定发单图
        let withBand = !!band && !bandOnly && this.twoImages;
        for (let attempt = 0; attempt < 2; attempt++) {
            const content: any[] = [
                { type: 'text', text: `${bandOnly ? BAND_ONLY_PROMPT : PROMPT}\n（第 ${fmt(at)} 秒）` },
            ];
            if (bandOnly) content.push({ type: 'image_url', image_url: { url: band } });
            else {
                content.push({ type: 'image_url', image_url: { url: frames.full } });
                if (withBand) content.push({ type: 'image_url', image_url: { url: band } });
            }

            const ac = new AbortController();
            this.aborts.add(ac);
            // 一条帧描述正常 2～5 秒；挂到 60 秒那种多半是通道抽风，
            // 不掐掉就会一直占着并发位，退出时还会被记成一条「已取消」的错。
            let timedOut = false;
            const killer = window.setTimeout(() => { timedOut = true; ac.abort(); }, 25000);
            try {
                const res = await fetch(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
                    method: 'POST',
                    signal: ac.signal,
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${api.apiKey}`,
                    },
                    body: JSON.stringify({
                        model: api.model,
                        messages: [{ role: 'user', content }],
                        ...(api.extraBody || {}),
                    }),
                });
                if (!res.ok) {
                    let body = '';
                    try { body = await res.text(); } catch { /* 没正文就按状态码判断 */ }
                    // 多图不被支持：去掉字幕带再来一次，别整帧都看不成
                    if (res.status === 400 && withBand) {
                        this.twoImages = false;
                        withBand = false;
                        continue;
                    }
                    // MiniMax 这类官方接口：422 + "image is sensitive"
                    const sensitive = /sensitive|inappropriate|content[_ ]?policy/i.test(body);
                    return { ok: false, sensitive, message: `画面理解返回 ${res.status}` };
                }
                const data = await res.json();
                const text = String(data?.choices?.[0]?.message?.content || '')
                    .replace(/\s+/g, ' ')
                    .trim();
                if (!text) return { ok: false, sensitive: false, message: '这一帧没描述出来' };
                return { ok: true, text };
            } catch (e: any) {
                // 退出观影室时主动掐掉的，不算失败
                if (timedOut) return { ok: false, sensitive: false, message: '这一帧看得太久，先跳过' };
                if (e?.name === 'AbortError') return { ok: false, sensitive: false, message: '' };
                return { ok: false, sensitive: false, message: e?.message ? String(e.message) : '这一帧没看成' };
            } finally {
                window.clearTimeout(killer);
                this.aborts.delete(ac);
            }
        }
        return { ok: false, sensitive: false, message: '画面理解不接受这种请求格式' };
    }
}
