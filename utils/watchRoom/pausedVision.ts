/**
 * 观影室暂停定格：主模型自己能看图时，直接把这一帧（整帧 + 字幕带）附给主模型，
 * 不再先让识图模型转成文字。这里放好纯函数，方便单测。
 */

export interface FrameAttachment {
    full: string;
    band?: string | null;
}

type AnyMessage = { role?: string; content?: unknown };

/**
 * 把定格图附到最后一条 user 消息上（OpenAI 兼容的多模态 content 数组）。
 * 找不到 user 消息或没有图就原样返回，别把请求体弄坏。
 */
export function attachFrameImages<T extends AnyMessage>(messages: T[], frame: FrameAttachment | null | undefined): T[] {
    if (!frame) return messages;
    const images = [frame.full, frame.band]
        .filter((url): url is string => typeof url === 'string' && url.length > 0);
    if (!images.length) return messages;

    let target = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === 'user') { target = i; break; }
    }
    if (target < 0) return messages;

    return messages.map((m, i) => {
        if (i !== target) return m;
        const text = typeof m.content === 'string' ? m.content : '';
        return {
            ...m,
            content: [
                { type: 'text', text },
                ...images.map(url => ({ type: 'image_url', image_url: { url } })),
            ],
        } as unknown as T;
    });
}

/** 两个 API 端点是不是同一家同一个模型（忽略末尾斜杠和大小写）。 */
export function sameModelEndpoint(
    a: { baseUrl?: string; model?: string } | null | undefined,
    b: { baseUrl?: string; model?: string } | null | undefined,
): boolean {
    const norm = (u?: string) => String(u || '').trim().replace(/\/+$/, '').toLowerCase();
    return !!a?.model && !!b?.model
        && a.model.trim() === b.model.trim()
        && norm(a.baseUrl) === norm(b.baseUrl);
}
