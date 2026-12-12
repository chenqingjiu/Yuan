/**
 * 观影室 · 实时听写。
 *
 * 不去解析视频文件，而是直接录播放器正在输出的声音：
 * `<video>` → captureStream() → MediaRecorder 每 15 秒一段 → 解码成 WAV → 语音识别。
 *
 * 好处是天然同步：播到哪就录到哪，暂停就没有，拖动也不会错位。
 * 代价是不能提前转完整部片子（观影本来就是实时，可接受）。
 */

export type TranscriptLine = { start: number; end: number; text: string };

const ASR_URL = 'https://api.siliconflow.cn/v1/audio/transcriptions';
const SEG_SECONDS = 15;
const SEG_MS = SEG_SECONDS * 1000;

/** 把单声道 PCM 编成 16bit WAV。 */
function encodeWav(samples: Float32Array, sampleRate: number): Blob {
    const total = samples.length;
    const buffer = new ArrayBuffer(44 + total * 2);
    const view = new DataView(buffer);
    const str = (offset: number, s: string) => {
        for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
    };
    str(0, 'RIFF');
    view.setUint32(4, 36 + total * 2, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    str(36, 'data');
    view.setUint32(40, total * 2, true);
    let offset = 44;
    for (let i = 0; i < total; i++, offset += 2) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buffer], { type: 'audio/wav' });
}

/** 识别结果会带 🎼😊😡 这类音频事件标记，文字部分用不上。 */
function cleanText(raw: string): string {
    return raw
        .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
}

export class LiveTranscript {
    lines: TranscriptLine[] = [];
    onLine?: (line: TranscriptLine) => void;
    onError?: (message: string) => void;

    private video: HTMLVideoElement | null = null;
    private stream: MediaStream | null = null;
    private recorder: MediaRecorder | null = null;
    private timer: number | null = null;
    private apiKey = '';
    private segStart = 0;
    private segEnd = 0;
    private decodeCtx: AudioContext | null = null;
    private queue: { start: number; end: number; blob: Blob }[] = [];
    private inflight = 0;
    private stopped = false;

    get ready(): boolean {
        return !!this.apiKey;
    }

    attach(video: HTMLVideoElement, apiKey: string) {
        this.apiKey = apiKey;
        // 开发模式下 React 会先挂载再“卸载”一次，cleanup 里的 stop() 会把开关关掉；
        // 这里重新打开，否则第二次真的播放时采集直接静默退出。
        this.stopped = false;
        if (this.video) return;
        this.video = video;
        video.addEventListener('pause', this.handlePause);
        video.addEventListener('playing', this.handlePlaying);
        if (!video.paused) this.startSegment();
    }

    /**
     * captureStream 在刚开始播放时可能还没有音轨，所以每次开录前重新确认一次。
     * 同一个 video 元素反复调用拿到的是同一个 MediaStream，代价很小。
     */
    private ensureStream(): MediaStream | null {
        const v = this.video;
        if (!v) return null;
        if (this.stream && this.stream.getAudioTracks().length) return this.stream;
        const cap = (v as any).captureStream?.bind(v) || (v as any).mozCaptureStream?.bind(v);
        if (!cap) {
            this.onError?.('当前环境抓不到播放器的声音');
            return null;
        }
        try {
            this.stream = cap();
        } catch {
            this.onError?.('抓取播放声音失败');
            return null;
        }
        return this.stream;
    }

    private handlePause = () => { this.stopSegment(); };
    private handlePlaying = () => { if (!this.recorder) this.startSegment(); };

    private startSegment() {
        if (this.stopped || this.recorder || !this.video) return;
        const stream = this.ensureStream();
        if (!stream) return;
        const tracks = stream.getAudioTracks();
        if (!tracks.length) {
            this.onError?.('这个视频没有声音轨，识别不了台词');
            return;
        }
        const onlyAudio = new MediaStream(tracks);
        const mime = typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : 'audio/webm';
        let rec: MediaRecorder;
        try {
            rec = new MediaRecorder(onlyAudio, { mimeType: mime });
        } catch {
            this.onError?.('这个环境不支持录音，识别暂不可用');
            return;
        }
        const parts: Blob[] = [];
        rec.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
        rec.onstop = () => {
            if (this.timer) { clearTimeout(this.timer); this.timer = null; }
            if (this.stopped) return;
            const blob = new Blob(parts, { type: mime });
            // 太短的段（不到 3 秒）多半是刚暂停/刚拖动留下的残片，识别出来也是噪声
            if (blob.size > 4000 && this.segEnd - this.segStart >= 3) {
                void this.decode(blob, this.segStart, this.segEnd);
            }
            if (this.video && !this.video.paused) this.startSegment();
        };
        this.segStart = this.video.currentTime;
        this.recorder = rec;
        try {
            rec.start();
        } catch {
            this.recorder = null;
            return;
        }
        this.timer = window.setTimeout(() => {
            if (this.video) this.segEnd = this.video.currentTime;
            this.stopSegment(true);
        }, SEG_MS);
    }

    /** 收尾当前这一段的录制；onstop 里会根据播放状态决定要不要接着录下一段。 */
    private stopSegment(final = false) {
        if (this.timer) { clearTimeout(this.timer); this.timer = null; }
        const rec = this.recorder;
        if (!rec) return;
        if (final && this.video) this.segEnd = this.video.currentTime;
        if (!this.segEnd || this.segEnd <= this.segStart) this.segEnd = this.segStart + 1;
        this.recorder = null;
        try {
            if (rec.state !== 'inactive') rec.stop();
        } catch { /* 已经停了 */ }
    }

    private async decode(blob: Blob, start: number, end: number) {
        try {
            if (!this.decodeCtx) {
                const Ctx = window.AudioContext || (window as any).webkitAudioContext;
                this.decodeCtx = new Ctx();
            }
            const buf = await blob.arrayBuffer();
            const audio = await this.decodeCtx.decodeAudioData(buf);
            const wav = encodeWav(audio.getChannelData(0), audio.sampleRate);
            this.enqueue({ start, end: start + audio.duration, blob: wav });
        } catch {
            this.onError?.('这段声音没能解码');
        }
    }

    /** 跳转或换片：把手上这半段作废，从新位置重新计时，避免两处声音拼在一起。 */
    resetCursor(at: number) {
        const rec = this.recorder;
        this.recorder = null;
        this.segStart = at;
        this.segEnd = at;
        if (this.timer) { clearTimeout(this.timer); this.timer = null; }
        if (rec) {
            rec.onstop = null;
            try { if (rec.state !== 'inactive') rec.stop(); } catch { /* 已停 */ }
        }
        if (this.video && !this.video.paused) window.setTimeout(() => this.startSegment(), 150);
    }

    private enqueue(seg: { start: number; end: number; blob: Blob }) {
        this.queue.push(seg);
        this.pump();
    }

    private pump() {
        while (this.inflight < 2 && this.queue.length > 0) {
            const seg = this.queue.shift()!;
            this.inflight++;
            void this.transcribe(seg).finally(() => {
                this.inflight--;
                this.pump();
            });
        }
    }

    private async transcribe(seg: { start: number; end: number; blob: Blob }) {
        try {
            const fd = new FormData();
            fd.append('file', seg.blob, 'seg.wav');
            fd.append('model', 'FunAudioLLM/SenseVoiceSmall');
            fd.append('language', 'zh');
            const res = await fetch(ASR_URL, {
                method: 'POST',
                headers: { Authorization: `Bearer ${this.apiKey}` },
                body: fd,
            });
            if (!res.ok) throw new Error(`识别服务返回 ${res.status}`);
            const data = await res.json();
            const text = cleanText(String(data?.text || ''));
            if (!text) return;
            const line = { start: seg.start, end: seg.end, text };
            this.lines.push(line);
            this.lines.sort((a, b) => a.start - b.start);
            this.onLine?.(line);
        } catch (e: any) {
            this.onError?.(e?.message ? String(e.message) : '这段声音没识别出来');
        }
    }

    /** 取当前位置前后一段的台词，作为「此刻在演什么」。 */
    around(at: number, span = 22): string {
        const hit = this.lines.filter(l => l.end >= at - span && l.start <= at + span);
        return hit.map(l => l.text).join(' / ');
    }

    /** 已经听到第几秒 */
    get heardUntil(): number {
        return this.lines.length ? Math.max(...this.lines.map(l => l.end)) : 0;
    }

    /** 把存下来的台词接回来，重看时不用再识别一遍。 */
    restore(lines: TranscriptLine[]) {
        this.lines = [...lines].sort((a, b) => a.start - b.start);
    }

    /** 换片时清掉上一部留下的内容和排队中的段。 */
    clear() {
        this.lines = [];
        this.queue = [];
    }

    stop() {
        this.stopped = true;
        this.stopSegment();
        this.video?.removeEventListener('pause', this.handlePause);
        this.video?.removeEventListener('playing', this.handlePlaying);
        try { this.stream?.getTracks().forEach(t => t.stop()); } catch { /* 已停 */ }
        try { void this.decodeCtx?.close(); } catch { /* 已关 */ }
        this.stream = null;
        this.video = null;
        this.decodeCtx = null;
    }
}
