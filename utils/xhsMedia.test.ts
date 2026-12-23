import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Message } from '../types';
import { normalizeNote } from './xhsMcpClient';
import { buildXhsMediaProxyUrl, detectVideoMagic, materializeXhsCardMediaDescriptions } from './xhsMedia';
import { describeImageWithVisionApi } from './visionApi';
import { describeVideoWithVideoApi } from './videoApi';

vi.mock('./visionApi', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./visionApi')>();
    return { ...actual, describeImageWithVisionApi: vi.fn() };
});

vi.mock('./videoApi', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./videoApi')>();
    return { ...actual, describeVideoWithVideoApi: vi.fn() };
});

const describeMock = vi.mocked(describeImageWithVisionApi);
const describeVideoMock = vi.mocked(describeVideoWithVideoApi);
const videoConfig: any = { enabled: true, baseUrl: 'https://video.example.com/v1', apiKey: 'k', model: '32b' };
const visionConfig: any = { enabled: true, baseUrl: 'https://vision.example.com/v1', apiKey: 'k', model: '32b' };

const cardMessage = (note: any): Message => ({
    id: 42,
    role: 'user',
    type: 'xhs_card',
    content: note.title || '笔记',
    timestamp: Date.now(),
    metadata: { xhsNote: note },
} as Message);

describe('小红书笔记图片字段', () => {
    it('从 image_list 解析出全部配图并转 https', () => {
        const normalized = normalizeNote({
            note_id: '6b276500000000000c00e7c0',
            title: '低质量审美积累9',
            image_list: [
                { urlDefault: 'http://sns-img-hw.xhscdn.com/a' },
                { url_default: 'https://sns-img-hw.xhscdn.com/b' },
                'https://sns-img-hw.xhscdn.com/a',
                { info_list: [{ url: 'https://sns-img-hw.xhscdn.com/c' }] },
            ],
        });
        expect(normalized.imageUrls).toEqual([
            'https://sns-img-hw.xhscdn.com/a',
            'https://sns-img-hw.xhscdn.com/b',
            'https://sns-img-hw.xhscdn.com/c',
        ]);
        expect(normalized.coverUrl).toBe('https://sns-img-hw.xhscdn.com/a');
    });

    it('没有图片列表时不给 imageUrls', () => {
        const normalized = normalizeNote({ note_id: 'abc', title: '纯文字' });
        expect(normalized.imageUrls).toBeUndefined();
    });

    it('从详情视频字段解析出 videoUrl', () => {
        const normalized = normalizeNote({
            note_id: 'abc',
            title: '视频笔记',
            video: { media: { stream: { h264: [{ master_url: 'http://sns-video.xhscdn.com/stream/1' }] } } },
        });
        expect(normalized.videoUrl).toBe('https://sns-video.xhscdn.com/stream/1');
    });
});

describe('buildXhsMediaProxyUrl', () => {
    it('只取 origin 并带上原图地址', () => {
        expect(buildXhsMediaProxyUrl('https://my.worker.dev/xhs/api', 'https://sns-img-hw.xhscdn.com/a'))
            .toBe('https://my.worker.dev/xhs-media?url=https%3A%2F%2Fsns-img-hw.xhscdn.com%2Fa');
    });
});

describe('materializeXhsCardMediaDescriptions', () => {
    beforeEach(() => {
        describeMock.mockReset();
        describeMock.mockResolvedValue('一张猫咪头像');
        describeVideoMock.mockReset();
        describeVideoMock.mockResolvedValue('机器人牵着新娘向前走');
        vi.unstubAllGlobals();
    });

    it('用独立识图 API 生成 mediaDesc 并写回元数据', async () => {
        const msg = cardMessage({
            noteId: 'abc',
            title: '低质量审美积累9',
            imageUrls: ['https://sns-img-hw.xhscdn.com/a', 'https://sns-img-hw.xhscdn.com/b'],
        });
        const updateMetadata = vi.fn(async () => {});
        const result = await materializeXhsCardMediaDescriptions([msg], {
            proxyBase: 'https://my.worker.dev',
            visionApi: visionConfig,
            updateMetadata,
        });
        expect(describeMock).toHaveBeenCalledTimes(2);
        expect(result[0].metadata?.xhsNote.mediaDesc).toBe('一张猫咪头像；一张猫咪头像');
        expect(updateMetadata).toHaveBeenCalledTimes(1);
    });

    it('六张图全部识图且单张描述放宽到 350 字', async () => {
        describeMock.mockResolvedValueOnce('甲'.repeat(400));
        describeMock.mockResolvedValue('短描述');
        const images = Array.from({ length: 6 }, (_, i) => `https://sns-img-hw.xhscdn.com/${i}`);
        const msg = cardMessage({ noteId: 'abc', title: '六图', imageUrls: images });
        const result = await materializeXhsCardMediaDescriptions([msg], {
            proxyBase: 'https://my.worker.dev',
            visionApi: visionConfig,
        });
        expect(describeMock).toHaveBeenCalledTimes(6);
        const desc = result[0].metadata?.xhsNote.mediaDesc as string;
        expect(desc.split('甲').length - 1).toBe(350);
        expect(desc).toContain('短描述');
    });

    it('已有 mediaDesc 时不重复识图', async () => {
        const msg = cardMessage({ noteId: 'abc', title: '已有描述', mediaDesc: '橘猫', imageUrls: ['https://sns-img-hw.xhscdn.com/a'] });
        await materializeXhsCardMediaDescriptions([msg], { proxyBase: 'https://my.worker.dev', visionApi: visionConfig });
        expect(describeMock).not.toHaveBeenCalled();
    });

    it('没有代理地址时回退用原图直连识图', async () => {
        const msg = cardMessage({ noteId: 'abc', title: '图', imageUrls: ['https://sns-img-hw.xhscdn.com/a'] });
        await materializeXhsCardMediaDescriptions([msg], { proxyBase: '', visionApi: visionConfig });
        expect(describeMock).toHaveBeenCalledWith('https://sns-img-hw.xhscdn.com/a', visionConfig);
    });

    it('没开识图时跳过', async () => {
        const msg = cardMessage({ noteId: 'abc', title: '图', imageUrls: ['https://sns-img-hw.xhscdn.com/a'] });
        await materializeXhsCardMediaDescriptions([msg], { proxyBase: 'https://my.worker.dev', visionApi: { ...visionConfig, enabled: false } });
        expect(describeMock).not.toHaveBeenCalled();
    });

    it('代理返回封面图时不冒充视频，并记录错误且视频可单独重试', async () => {
        const jpeg = new Uint8Array(2048);
        jpeg.set([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0], 0);
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(jpeg, {
            status: 200,
            headers: { 'Content-Type': 'image/jpeg' },
        })));
        const msg = cardMessage({
            noteId: 'abc',
            title: '视频笔记',
            imageUrls: ['https://sns-img-hw.xhscdn.com/cover'],
            videoUrl: 'https://sns-video.xhscdn.com/stream/1',
        });
        const first = await materializeXhsCardMediaDescriptions([msg], {
            proxyBase: 'https://my.worker.dev',
            visionApi: visionConfig,
            videoApi: videoConfig,
        });
        expect(describeVideoMock).not.toHaveBeenCalled();
        expect(first[0].metadata?.xhsNote.mediaDesc).toBe('一张猫咪头像');
        expect(first[0].metadata?.xhsNote.videoMediaDescError).toMatch(/不是视频/);
        expect(first[0].metadata?.xhsNote.videoMediaDescAt).toBeTypeOf('number');

        const cooled = { ...first[0], metadata: { ...first[0].metadata, xhsNote: { ...first[0].metadata?.xhsNote, videoMediaDescAt: 1 } } };
        const mp4 = new Uint8Array(2048);
        mp4.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d], 0);
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(mp4, {
            status: 200,
            headers: { 'Content-Type': 'video/mp4' },
        })));
        const second = await materializeXhsCardMediaDescriptions([cooled], {
            proxyBase: 'https://my.worker.dev',
            visionApi: visionConfig,
            videoApi: videoConfig,
        });
        expect(describeVideoMock).toHaveBeenCalledTimes(1);
        expect(second[0].metadata?.xhsNote.videoMediaDesc).toBe('机器人牵着新娘向前走');
        expect(second[0].metadata?.xhsNote.videoMediaDescError).toBe('');
    });

    it('识别视频文件头魔数', () => {
        const mp4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
        expect(detectVideoMagic(mp4)).toBe('mp4');
        expect(detectVideoMagic(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('unknown');
    });
});
