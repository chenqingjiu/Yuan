import { isChatDraft } from './localDocumentKeys';
import { isChristmasPhotoRef } from './vrWorld/kanataChristmasMedia';

// 备份导出链路的纯函数小工具。这里刻意不碰 DOM / Capacitor / JSZip，
// 把两块容易出错的逻辑——「原地抽取素材」和「手机端 3 字节对齐分片」——
// 拆出来，好在 node 测试环境里单测钉住。

/**
 * 文字备份会置空、由媒体备份按位置补回的字符串：内嵌的二进制媒体（图片、音频、视频、字体），和指向图片池的 blobref: 令牌。
 * 置空（stripBackupImages）和媒体补丁（backupImagePatch.ts）都用这一个判断。
 * data: 后面必须是媒体类型加 ; 或 ,。text/* 之类是正文，正文里碰巧以 data: 开头的一句话也不算。
 * application 只认不带类型的二进制和老式的字体类型。
 */
export const isBackupImage = (value: string): boolean =>
    /^(?:blobref:|data:(?:(?:image|audio|video|font|model)\/[\w.+-]+|application\/(?:octet-stream|(?:x-)?font-[\w.+-]+|vnd\.ms-fontobject))[;,])/i.test(value);

/** 文字备份不带的内容：上面的图片字符串，和直接存在记录里的二进制。 */
export const isBackupMedia = (value: unknown): value is string | Blob => typeof value === 'string' ? isBackupImage(value) : value instanceof Blob;
/** 用户导入的 VRM / Live2D 模型：文件在图片池里，记录里只有编号 assetId。应用自带的模型不算。 */
export const isModelMedia = (value: any): boolean => (value?.format === 'live2d' || value?.format === 'vrm') && !!value.assetId && !value.builtIn;
/** 文字备份在原位置留下的空位：字符串留空串，二进制留 null。 */
export const emptiedMedia = (value: string | Blob): '' | null => typeof value === 'string' ? '' : null;
/** 旧的单用户备份把语音和歌曲放在 JSON 之外，原位置换成带这个键的对象。 */
export const VOICE_BACKUP_MARKER = '__sullyChatVoiceBlobV1';
/**
 * current 是不是一个空位，能不能把备份里的 saved 填进去。图片字符串只认空串。二进制认文字备份留下的 null，
 * 和旧版本恢复时留下的空对象、文件标记；令牌、网址、data: 和 ArrayBuffer 都是有效内容。
 */
export const isEmptiedMedia = (current: unknown, saved: string | Blob): boolean => typeof saved === 'string' ? current === ''
    : current === null || isRecord(current) && (Object.keys(current).length === 0 || VOICE_BACKUP_MARKER in current);

/** 普通对象。Blob、Date、ArrayBuffer 的键也是空的，不能当成空对象或拆开重建。 */
const isRecord = (value: unknown): value is Record<string, unknown> => Object.prototype.toString.call(value) === '[object Object]';
/** 字符串里嵌的 JSON 对象或数组；不是 JSON 时返回 undefined。 */
export const parseJsonText = (text: string): unknown => {
    if (!/^\s*[\[{]/.test(text)) return undefined;
    try { return JSON.parse(text); } catch { return undefined; } // 只是以括号开头的普通文字
};
/**
 * 把字符串里嵌的 JSON 改成 after，只替换变了的值，其余一字不动。用户写的 JSON 可能有缩进、长数字、1.0 和重复的键，整段重新序列化会改掉它们。
 * before 是 JSON.parse(text) 的结果，after 由它改出来；没有变化时返回 text 本身。
 */
export function spliceJsonText(text: string, before: unknown, after: unknown): string {
    let at = 0, copied = 0, out = '';
    const blank = () => { while (at < text.length && ' \n\r\t'.includes(text[at])) at++; };
    const string = () => {
        const start = at;
        do {
            at = text.indexOf('"', at + 1);
            let slashes = 0;
            while (text[at - 1 - slashes] === '\\') slashes++;
            if (slashes % 2 === 0) break;
        } while (true);
        return text.slice(start, ++at);
    };
    const sameShape = (a: any, b: any) => !!a && !!b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)
        && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => Object.hasOwn(b, key));
    // compare 为假时只是走过去：外层要么没变，要么整段换掉。
    const value = (a: any, b: any, compare: boolean) => {
        blank();
        const start = at, open = text[at], nested = open === '{' || open === '[', inner = compare && nested && sameShape(a, b);
        if (nested) {
            const close = open === '{' ? '}' : ']';
            at++; blank();
            for (let index = 0; text[at] !== close; index++) {
                let key: string | number = index;
                if (open === '{') { key = JSON.parse(string()) as string; blank(); at++; }
                value(a?.[key], b?.[key], inner);
                blank();
                if (text[at] === ',') { at++; blank(); }
            }
            at++;
        } else if (open === '"') string();
        else while (at < text.length && !',]} \n\r\t'.includes(text[at])) at++;
        if (!compare || inner || Object.is(a, b)) return;
        out += text.slice(copied, start) + JSON.stringify(b);
        copied = at;
    };
    value(before, after, true);
    return copied ? out + text.slice(copied) : text;
}

/**
 * 文字备份的置空：对象、数组和字符串里嵌的 JSON 都逐字段进去，其余内容不变。聊天草稿不动。
 * 圣诞合照的令牌留着：存档校验不接受空的照片字段，图片本身由媒体备份带。
 * 桌面的预设贴纸留着：那是应用自带的矢量图，几百字节，只恢复文字备份时桌面也应当完整。
 */
export function stripBackupImages(value: any, field = ''): any {
    if (isChatDraft(field)) return value;
    if (isBackupMedia(value)) return emptiedMedia(value);
    if (typeof value === 'string') {
        const parsed = /blobref:|data:/i.test(value) ? parseJsonText(value) : undefined;
        return parsed === undefined ? value : spliceJsonText(value, parsed, stripBackupImages(parsed, field));
    }
    if (Array.isArray(value)) return value.map(item => field === 'desktopDecorations' && item?.type === 'preset' ? item : stripBackupImages(item));
    if (!isRecord(value)) return value;
    const stripped = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, stripBackupImages(item, key)]));
    if (field === 'kanataChristmas' && isChristmasPhotoRef(value.photo)) stripped.photo = value.photo;
    return stripped;
}

/**
 * 这个值能不能原样写进多用户格式的 JSON：没有图片、日期、二进制，也没有要另外登记的素材编号（assetId）。
 * 绝大多数记录都是这样，一次同步扫描就能跳过置空和逐字段打包。字符串里嵌的 JSON 按整段文字判断，不必解析。
 */
export function isPlainBackupValue(value: unknown, field = ''): boolean {
    if (typeof value === 'string') return field !== 'assetId' && !/blobref:|data:|assetId/i.test(value);
    if (!value || typeof value !== 'object') return true;
    if (Array.isArray(value)) return value.every(item => isPlainBackupValue(item));
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return false;
    for (const key in value) if (!isPlainBackupValue((value as Record<string, unknown>)[key], key)) return false;
    return true;
}

/**
 * 给会被原地改的导出数据做一份独立深拷贝。专门用在那些直接引用了运行态
 * React state 的值（theme / customIcons / appearancePresets）上，避免原地抽取
 * 素材时把正在用的系统主题等改坏。
 */
export function deepCloneForExport<T>(value: T): T {
    try {
        if (typeof structuredClone === 'function') return structuredClone(value);
    } catch {
        // 个别老 WebView 没有 structuredClone 或克隆失败，落到 JSON 兜底。
    }
    return JSON.parse(JSON.stringify(value));
}

export type BackupObjectPath = Array<string | number>;

export function extractImagesInPlace(
    root: unknown,
    resolveImage: (dataUrl: string, path: BackupObjectPath) => string,
): void {
    if (root === null || typeof root !== 'object') return;

    // onPath：当前正在遍历的这条路径上的祖先节点（用来判循环）。
    // done：已经处理完的节点（共享子图第二次碰到就跳过）。
    const onPath = new WeakSet<object>();
    const done = new WeakSet<object>();
    const stack: Array<{ node: object; path: BackupObjectPath }> = [{ node: root as object, path: [] }];

    // 处理一个属性/元素：data:image 字符串原地换成路径，对象/数组入栈续遍历，
    // 碰到还在当前路径上的节点（回边）即循环引用，抛错。定义一次，不在循环里反复重建。
    const visit = (container: any, key: string | number, v: unknown, parentPath: BackupObjectPath) => {
        if (typeof v === 'string') {
            if (v.startsWith('data:image/')) container[key] = resolveImage(v, [...parentPath, key]);
        } else if (v !== null && typeof v === 'object') {
            if (onPath.has(v as object)) throw new Error('备份数据存在循环引用，无法导出');
            if (!done.has(v as object)) stack.push({ node: v as object, path: [...parentPath, key] });
        }
    };

    while (stack.length) {
        // peek 而不是 pop：第一次见到这个节点时入栈它的孩子并留着自己当「出栈标记」，
        // 等孩子都处理完再次轮到它时，把它移出 onPath、记为 done。
        const frame = stack[stack.length - 1];
        const { node, path } = frame;
        if (done.has(node)) { stack.pop(); continue; }
        if (onPath.has(node)) {
            stack.pop();
            onPath.delete(node);
            done.add(node);
            continue;
        }
        onPath.add(node);

        if (Array.isArray(node)) {
            for (let i = 0; i < node.length; i++) visit(node, i, node[i], path);
        } else {
            const obj = node as Record<string, unknown>;
            for (const key in obj) {
                if (Object.prototype.hasOwnProperty.call(obj, key)) visit(obj, key, obj[key], path);
            }
        }
    }
}

export type BackupMalformedImageReason = 'empty-content' | 'invalid-characters-or-padding' | 'invalid-length';

export type BackupImageDataUrlParseResult =
    | { ok: true; extension: string; base64: string }
    | { ok: false; reason: 'unsupported-header' | BackupMalformedImageReason };

export type MalformedBackupImageDiagnostic = {
    location: string;
    reason: BackupMalformedImageReason;
    originalLength: number;
};

/**
 * 生成随备份携带的轻量坏图诊断。只记录定位信息，不复制坏 Base64 正文，避免把
 * 无法恢复的脏数据继续带到新设备，同时也不会让诊断文件本身显著增大备份体积。
 */
export function buildMalformedImageDiagnostics(options: {
    createdAt: string;
    mode: 'text_only' | 'media_only' | 'full';
    total: number;
    items: MalformedBackupImageDiagnostic[];
}) {
    const items = options.items.map(item => ({ ...item }));
    return {
        format: 'sully-backup-malformed-images',
        version: 1 as const,
        createdAt: options.createdAt,
        mode: options.mode,
        total: options.total,
        included: items.length,
        truncated: options.total > items.length,
        note: '这些字段仅在导出副本中置空，原设备上的本地数据未被修改。',
        items,
    };
}

/**
 * 把旧数据里的 data:image URL 拆成能安全交给 JSZip `{ base64: true }` 的正文。
 *
 * JSZip 的 base64 解码是惰性的：`zip.file()` 不会报错，直到最终 `generateAsync()`
 * 才抛 `Invalid base64 input, bad content length.`。因此不能靠包在 `file()` 外面的
 * try/catch 兜底，必须在素材进入 ZIP 队列前完成与 JSZip 契约一致的校验。
 */
export function parseImageDataUrlForBackup(value: string): BackupImageDataUrlParseResult {
    const match = value.match(/^data:image\/([a-zA-Z0-9]+);base64,([\s\S]*)$/i);
    if (!match) return { ok: false, reason: 'unsupported-header' };

    // FileReader 产出的 data URL 没有空白；兼容少量经过换行排版的老数据，交给
    // JSZip 前统一去掉空白，避免校验口径和它内部的清洗口径不一致。
    const base64 = match[2].replace(/\s/g, '');
    if (!base64) return { ok: false, reason: 'empty-content' };
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
        return { ok: false, reason: 'invalid-characters-or-padding' };
    }
    if (base64.length % 4 !== 0) return { ok: false, reason: 'invalid-length' };

    return {
        ok: true,
        extension: match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase(),
        base64,
    };
}

/**
 * 给会被原地改的导出数据做一份独立深拷贝。专门用在那些直接引用了运行态
 * React state 的值（theme / customIcons / appearancePresets）上，避免原地抽取
 * 素材时把正在用的系统主题等改坏。
 */
