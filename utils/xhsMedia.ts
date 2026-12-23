import type { Message, VisionApiConfig, VideoApiConfig } from '../types';
import { describeImageWithVisionApi } from './visionApi';
import { describeVideoWithVideoApi } from './videoApi';
import { VIDEO_MAX_UPLOAD_BYTES } from './videoMessage';
import { makeDebugLogger } from './devDebug';

const log = makeDebugLogger('xhs-media', 'XHS 视频诊断');

/**
 * 让角色"看见"小红书笔记的画面。
 *
 * 两步走的原因：笔记里的图/视频挂在 *.xhscdn.com 上且带 Referer 校验，浏览器直连 403、
 * 模型服务端去抓也 403。所以先经自家 worker 的 /xhs-media 代理把字节拿回来（那里有域名
 * 白名单，不是开放代理），再交给视觉模型。
 *
 * 失败完全静默：笔记卡片本身已经有标题/正文/评论，画面只是加分项。任何一张图挂了都不
 * 能影响分享出来的卡片。
 */

/** 描述写回 metadata.xhsNote.mediaDesc。 */
export const XHS_MEDIA_DESC_KEY = 'mediaDesc';
/** 描述时间戳（换模型后便于回看是否该重跑）。 */
export const XHS_MEDIA_DESC_AT_KEY = 'mediaDescAt';
export const XHS_VIDEO_DESC_KEY = 'videoMediaDesc';
export const XHS_VIDEO_DESC_AT_KEY = 'videoMediaDescAt';
export const XHS_VIDEO_DESC_ERROR_KEY = 'videoMediaDescError';
export const XHS_VIDEO_RETRY_COOLDOWN_MS = 30 * 60 * 1000;

/** 最多看几张图。4 张足够判断"这篇笔记在讲什么"，再多多半是同一组内容的重复构图。 */
const MAX_IMAGES = 9;

const isVideoContentType = (value: string): boolean => {
    const ct = String(value || '').split(';')[0].trim().toLowerCase();
    return ct.startsWith('video/') || ct === 'application/octet-stream';
};

export const detectVideoMagic = (bytes: Uint8Array): string => {
    if (bytes.length < 12) return 'unknown';
    const ascii = (start: number, len: number) => String.fromCharCode(...bytes.slice(start, start + len));
    if (ascii(4, 4) === 'ftyp') return 'mp4';
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm';
    if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'AVI ') return 'avi';
    if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'mpeg';
    return 'unknown';
};

/**
 * 代理地址一律取 origin。
 *
 * 用户填的 serverUrl 可能带路径：bridge 模式是 `https://xxx.workers.dev/xhs/api`，
 * 直接拼会变成 `/xhs/api/xhs-media`（404）。/xhs-media 挂在域名根上，所以只保留
 * 协议+主机，把用户填的路径全部丢掉。
 */
export const buildXhsMediaProxyUrl = (proxyBase: string, rawUrl: string): string => {
    const raw = String(proxyBase || '').trim();
    if (!raw || !rawUrl) return '';
    let origin = '';
    try {
        origin = new URL(raw).origin;
    } catch {
        // 不是完整 URL（例如只填了域名）时退回字符串裁剪。
        origin = raw.replace(/\/+$/, '').replace(/\/(xhs|api)\/.*$/i, '');
    }
    if (!origin) return '';
    return `${origin}/xhs-media?url=${encodeURIComponent(rawUrl)}`;
};

export interface XhsMediaOptions {
    /** worker 地址（就是小红书 MCP/Lite 的 serverUrl，同一个 worker 上挂的代理）。 */
    proxyBase: string;
    visionApi?: VisionApiConfig | null;
    videoApi?: VideoApiConfig | null;
}

/**
 * 生成笔记的画面描述。返回值直接塞进 metadata.xhsNote.mediaDesc。
 *
 * 没有开识图/视频 API 时返回空串 —— 卡片照常发，只是角色读不到画面。这是设计选择：
 * 不为一个加分项强行要求用户再配一个 Key。
 */
export async function describeXhsNoteMedia(
    note: { imageUrls?: string[]; videoUrl?: string },
    options: XhsMediaOptions,
): Promise<string> {
    const proxyBase = String(options.proxyBase || '').trim();

    const parts: string[] = [];
    const images = Array.isArray(note.imageUrls) ? note.imageUrls.slice(0, MAX_IMAGES) : [];

    if (options.visionApi?.enabled === true && images.length > 0) {
        for (const image of images) {
            const proxied = buildXhsMediaProxyUrl(proxyBase, image) || image;
            try {
                const desc = await describeImageWithVisionApi(proxied, options.visionApi);
                const trimmed = String(desc || '').trim();
                if (trimmed) parts.push(trimmed.slice(0, 350));
            } catch {
                // 单张图失败跳过：其余图仍能给出画面感。
            }
        }
    }

    if (options.videoApi?.enabled === true && note.videoUrl) {
        const result = await describeXhsNoteVideo(note, options);
        if (result.desc) parts.push(`视频：${result.desc.slice(0, 400)}`);
    } else if (options.videoApi?.enabled === true && images.length > 0) {
        log.info('无视频地址', { imageCount: images.length });
    }

    return parts.join('；').slice(0, 2400);
}

export interface XhsVideoDescribeResult {
    desc: string;
    error: string;
}

export async function describeXhsNoteVideo(
    note: { videoUrl?: string },
    options: XhsMediaOptions,
): Promise<XhsVideoDescribeResult> {
    const videoUrl = String(note.videoUrl || '').trim();
    if (!videoUrl || options.videoApi?.enabled !== true) return { desc: '', error: '' };

    let host = '';
    let path = '';
    try {
        const u = new URL(videoUrl);
        host = u.hostname;
        path = u.pathname.slice(0, 80);
    } catch {
        host = 'invalid-url';
    }
    const proxyBase = String(options.proxyBase || '').trim();
    const proxied = buildXhsMediaProxyUrl(proxyBase, videoUrl) || videoUrl;
    const via = proxied === videoUrl ? 'direct' : 'proxy';

    try {
        const response = await fetch(proxied);
        const responseType = response.headers.get('content-type') || '';
        if (!response.ok) {
            const error = `视频下载 HTTP ${response.status} (${responseType || '无 Content-Type'})`;
            log.warn('HTTP 失败', { via, host, path, error });
            return { desc: '', error };
        }
        const blob = await response.blob();
        const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
        const magic = detectVideoMagic(head);
        const blobType = blob.type || '';
        log.info('下载结果', {
            via,
            host,
            path,
            responseType,
            blobType,
            bytes: blob.size,
            magic,
        });
        if (responseType.startsWith('image/') || blobType.startsWith('image/') || magic === 'unknown') {
            const error = `拿到的不是视频 (Content-Type=${responseType || blobType || '空'}, magic=${magic})`;
            log.warn('非视频内容', { via, host, path, error });
            return { desc: '', error };
        }
        if (blob.size < 1024) {
            const error = `视频字节过小 (${blob.size})`;
            log.warn('字节过小', { via, host, path, error });
            return { desc: '', error };
        }
        if (!isVideoContentType(responseType) && !isVideoContentType(blobType)) {
            const error = `响应类型不是视频 (Content-Type=${responseType || '空'}, blob=${blobType || '空'})`;
            log.warn('响应类型不符', { via, host, path, error });
            return { desc: '', error };
        }
        const desc = await describeVideoWithVideoApi(blob, options.videoApi, {
            truncated: blob.size > VIDEO_MAX_UPLOAD_BYTES,
            cacheKey: `xhs:${videoUrl}`,
        });
        const trimmed = String(desc || '').trim();
        if (!trimmed) {
            const error = '视频理解 API 没有返回描述';
            log.warn('视频理解无描述', { via, host, path, error });
            return { desc: '', error };
        }
        return { desc: trimmed, error: '' };
    } catch (e: any) {
        const error = String(e?.message || e || '未知错误').slice(0, 240);
        log.warn('异常', { via, host, path, error });
        return { desc: '', error };
    }
}

export interface XhsCardMediaMaterializeOptions extends XhsMediaOptions {
    updateMetadata?: (id: number, updater: (prev: any) => any) => Promise<void>;
}

export async function materializeXhsCardMediaDescriptions(
    messages: readonly Message[],
    options: XhsCardMediaMaterializeOptions,
): Promise<Message[]> {
    if (options.visionApi?.enabled !== true && options.videoApi?.enabled !== true) return [...messages];
    const out: Message[] = [];
    for (const message of messages) {
        if (message.type !== 'xhs_card') {
            out.push(message);
            continue;
        }
        const note: any = message.metadata?.xhsNote || {};
        const images: string[] = Array.isArray(note.imageUrls) ? note.imageUrls : [];
        const videoUrl = typeof note.videoUrl === 'string' ? note.videoUrl.trim() : '';
        const hasImageDesc = typeof note.mediaDesc === 'string' && note.mediaDesc.trim().length > 0;
        const hasVideoDesc = typeof note.videoMediaDesc === 'string' && note.videoMediaDesc.trim().length > 0;
        const needImages = options.visionApi?.enabled === true && images.length > 0 && !hasImageDesc;
        const now = Date.now();
        const videoFailedAt = typeof note.videoMediaDescAt === 'number' ? note.videoMediaDescAt : 0;
        const videoCooling = !!note.videoMediaDescError && now - videoFailedAt < XHS_VIDEO_RETRY_COOLDOWN_MS;
        const needVideo = options.videoApi?.enabled === true && !!videoUrl && !hasVideoDesc && !videoCooling;
        log.info('视频决策', {
            noteId: note.noteId,
            noteType: note.type,
            imageCount: images.length,
            hasVideoUrl: !!videoUrl,
            videoApiEnabled: options.videoApi?.enabled === true,
            hasImageDesc,
            hasVideoDesc,
            videoCooling,
            needVideo,
        });
        if (!needImages && !needVideo) {
            out.push(message);
            continue;
        }

        const patch: Record<string, unknown> = {};
        if (needImages) {
            const imageParts: string[] = [];
            for (const image of images.slice(0, MAX_IMAGES)) {
                const proxied = buildXhsMediaProxyUrl(options.proxyBase, image) || image;
                try {
                    const desc = await describeImageWithVisionApi(proxied, options.visionApi!);
                    const trimmed = String(desc || '').trim();
                    if (trimmed) imageParts.push(trimmed.slice(0, 350));
                } catch {
                }
            }
            if (imageParts.length) {
                patch.mediaDesc = imageParts.join('；').slice(0, 2400);
                patch.mediaDescAt = now;
            }
        }
        if (needVideo) {
            const videoResult = await describeXhsNoteVideo({ videoUrl }, options);
            patch.videoMediaDescAt = now;
            patch.videoMediaDescError = videoResult.error;
            if (videoResult.desc) patch.videoMediaDesc = videoResult.desc.slice(0, 400);
        }
        if (!Object.keys(patch).length) {
            out.push(message);
            continue;
        }
        if (options.updateMetadata) {
            try {
                await options.updateMetadata(message.id, prev => ({
                    ...(prev || {}),
                    xhsNote: { ...(prev?.xhsNote || {}), ...patch },
                }));
            } catch {
                out.push(message);
                continue;
            }
        }
        out.push({
            ...message,
            metadata: {
                ...message.metadata,
                xhsNote: { ...note, ...patch },
            },
        });
    }
    return out;
}
