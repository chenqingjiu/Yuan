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
/** 抽帧间隔。硬字幕一屏只停两三秒，隔太久会整句漏掉。 */
export const FRAME_STEP = 3;

/**
 * 硬字幕是没办法从视频里抠出来的，只能靠看图把字读下来。
 * 所以这里明确要求它顺带抄字幕——之前写「只当没看见」是为了不和语音识别打架，
 * 结果在没有语音识别的机器上就成了完全听不到台词。
 */
const PROMPT = `这是影视作品中的一帧。请输出两行，不要多余的话：

画面：不超过 24 个汉字，说清在什么地方、有几个人、谁在做什么、穿什么或拿什么。
字幕：如果画面下方有字幕（包括台词字幕、旁白、花字），原样抄下那一行字；没有就写「无」。

画面描述不要复述字幕内容；字幕那行也不要加引号或解释。`;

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
    desc = clean(desc);
    sub = clean(sub);
    if (/^(无|没有|none|n\/?a|-{1,2}|（无）|\(无\)|暂无)$/i.test(sub)) sub = '';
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
    /** 主通道被审核挡下、改走备用通道时通知一次，让用户知道换模型了 */
    onFallback?: () => void;

    private video: HTMLVideoElement | null = null;
    private canvas: HTMLCanvasElement | null = null;
    private stopped = false;
    private inflight = 0;
    private done = 0;
    private total = 0;
    /** 换片时递增，用来丢弃上一部还在路上的描述请求 */
    private gen = 0;
    /** 主通道已被审核挡住，后续直接走备用，别每帧都白打一次 */
    private useFallback = false;
    private visualOff = false;
    /** 在途请求，退出观影室时一起掐掉，免得关掉页面还在往回打 422 */
    private aborts = new Set<AbortController>();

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
        this.visualOff = false;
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
        const seen = new Set<string>();
        const out: string[] = [];
        const hits = this.lines.filter(l => l.sub && l.end >= at - back && l.start <= at + ahead);
        for (const l of hits.slice(-limit)) {
            if (seen.has(l.sub!)) continue;
            seen.add(l.sub!);
            out.push(l.sub!);
        }
        return out.join(' ');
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

    private async grab(v: HTMLVideoElement, t: number): Promise<string | null> {
        try {
            await this.seek(v, t);
            const c = this.canvas || (this.canvas = document.createElement('canvas'));
            const vw = v.videoWidth || 720;
            const vh = v.videoHeight || 1280;
            const w = FRAME_WIDTH;
            const h = Math.max(2, Math.round(w * vh / vw));
            c.width = w;
            c.height = h;
            const ctx = c.getContext('2d');
            if (!ctx) return null;
            ctx.drawImage(v, 0, 0, w, h);
            return await this.toDataUrl(c);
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
        image: string,
        at: number,
        step: number,
        gen: number,
    ): Promise<'ok' | 'sensitive' | 'error'> {
        if (this.visualOff) return 'error';

        // 已经被审核挡过的，直接走备用，不再先失败一次
        const first = this.useFallback && api.fallback ? api.fallback : api;
        const queue: VisualApi[] = [first];
        if (first === api && api.fallback) queue.push(api.fallback);

        for (let i = 0; i < queue.length; i++) {
            const target = queue[i];
            const r = await this.ask(target, image, at);
            if (r.ok) {
                if (gen !== this.gen) return 'ok';
                const shot = parseShot(r.text);
                const line: TimelineLine = {
                    start: at,
                    end: at + step,
                    text: (shot.desc || shot.sub).slice(0, 60),
                };
                if (shot.sub) line.sub = shot.sub.slice(0, 80);
                this.lines.push(line);
                this.lines.sort((a, b) => a.start - b.start);
                this.onLine?.(line);
                return 'ok';
            }
            // 网络错误、超时不值得换通道重试，留给下一帧
            if (!r.sensitive) {
                this.onError?.(r.message);
                return 'error';
            }
            // 主通道被内容审核挡住：以后固定走备用
            if (i === 0 && target === api && api.fallback) {
                this.useFallback = true;
                this.onFallback?.();
                continue;
            }
            break;
        }

        // 这一帧确实没看成，且原因是内容审核。
        // 审核是确定性的，不是偶发，所以第一次就停 —— 不然一整部片子会被拒上千次。
        if (!this.visualOff) {
            this.visualOff = true;
            this.onBlocked?.('画面被内容审核挡住，这一部只听声音');
        }
        return 'sensitive';
    }

    /** 单次请求。把「被审核」和「网络出错」分开，两者处理方式不一样。 */
    private async ask(
        api: VisualApi,
        image: string,
        at: number,
    ): Promise<{ ok: true; text: string } | { ok: false; sensitive: boolean; message: string }> {
        const ac = new AbortController();
        this.aborts.add(ac);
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
                    messages: [{
                        role: 'user',
                        content: [
                            { type: 'text', text: `${PROMPT}\n（第 ${fmt(at)} 秒）` },
                            { type: 'image_url', image_url: { url: image } },
                        ],
                    }],
                    ...(api.extraBody || {}),
                }),
            });
            if (!res.ok) {
                let body = '';
                try { body = await res.text(); } catch { /* 没正文就按状态码判断 */ }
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
            if (e?.name === 'AbortError') return { ok: false, sensitive: false, message: '' };
            return { ok: false, sensitive: false, message: e?.message ? String(e.message) : '这一帧没看成' };
        } finally {
            this.aborts.delete(ac);
        }
    }
}
