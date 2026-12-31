import { throwIfAborted } from './abortSignal';
import { openBackupArchiveWriter, type BackupArchiveWriter, type BackupArchiveFile, type NativeBackupFile, type NativeBackupFileTarget } from './backupArchiveWriter';
import type { ZipFileWriter } from './backupFormat';

type FileOptions = Parameters<ZipFileWriter['file']>[2];

// 导出的临时文件从生成起一直持锁，直到用完释放。交出去的 Blob 还有人拿着（分享到一半、正在上传、又导出了一次）就不删；
// 没人记得释放的，等 Blob 被回收时删。
const exportedFiles = typeof FinalizationRegistry === 'function'
    ? new FinalizationRegistry<() => Promise<void>>(dispose => { void dispose().catch(error => console.warn('[backup] 临时文件清理失败', error)); })
    : undefined;
const releaseFiles = new WeakMap<Blob, { dispose: () => Promise<void>; shelf: Array<() => Promise<void>> }>();
/** 交给浏览器下载的最近两份各自的删除动作，旧的在前。备份和表情包各留各的：导出几个表情包不能挤掉正在下载的大备份。 */
export const backupDownloadShelf: Array<() => Promise<void>> = [];
const keptPacks: Array<() => Promise<void>> = [];
const discard = (dispose: () => Promise<void>) => { void dispose().catch(error => console.warn('[backup] 临时文件清理失败', error)); };

/**
 * 浏览器的 <a download> 没有完成信号，离开页面后下载也可能还没结束，手动下载链接也可能稍后才点。
 * 留着最近两份：刚导出的，和可能还在写盘的上一份；再来一份才删最早的。
 */
export function retainBrowserDownload(blob: Blob) {
    const file = releaseFiles.get(blob);
    if (!file || file.shelf.includes(file.dispose)) return;
    exportedFiles?.unregister(blob);
    file.shelf.push(file.dispose);
    if (file.shelf.length > 2) discard(file.shelf.shift()!);
}

/** 把写好的归档交给调用方。写在内存里的没有文件要删，不登记。WebKit 319985：落在磁盘上的文件直接上传会发出 0 字节，切片是绕法（不复制数据）。 */
export function exportedBlob(file: BackupArchiveFile, onDisk: boolean, shelf = backupDownloadShelf): Blob {
    const blob = file.blob.slice(0, file.size, 'application/zip');
    if (!onDisk) return blob;
    exportedFiles?.register(blob, file.dispose, blob);
    releaseFiles.set(blob, { dispose: file.dispose, shelf });
    return blob;
}

/** 系统分享和上传知道自己什么时候用完，用完就删，不等回收。 */
export async function releaseBackupBlob(blob: Blob) {
    const file = releaseFiles.get(blob);
    if (!file) return;
    if (file.shelf.includes(file.dispose)) file.shelf.splice(file.shelf.indexOf(file.dispose), 1);
    exportedFiles?.unregister(blob);
    releaseFiles.delete(blob);
    await file.dispose();
}

/**
 * 系统备份与表情包共用的归档入口。小条目先排队，大向量数据可直接从 IndexedDB 写进输出流。
 * 无参数调用是表情包等小体积打包，临时文件留在 keptPacks；系统备份显式传 backupDownloadShelf。
 */
export function createBackupArchive(
    signal?: AbortSignal,
    nativeFile?: NativeBackupFileTarget,
    shelf: Array<() => Promise<void>> = keptPacks,
) {
    const entries = new Map<string, { blob: Blob; options?: FileOptions }>();
    let started = false;
    let queuedBytes = 0;
    let writer: BackupArchiveWriter<BackupArchiveFile | NativeBackupFile> | undefined;
    let draining: Promise<void> | undefined;
    let failure: { error: unknown } | undefined;
    let stopped = false;
    let onEntry: ((bytes: number) => void) | undefined;
    async function drain() {
        writer ??= await openBackupArchiveWriter({ limitMemoryFallback: true, signal, nativeFile });
        for (const [name, entry] of entries) {
            if (stopped) break;
            await writer.add(name, entry.blob, entry.options);
            entries.delete(name);
            queuedBytes -= entry.blob.size;
            onEntry?.(entry.blob.size);
        }
    }
    async function flush(): Promise<void> {
        while (entries.size && !stopped) {
            if (failure) throw failure.error;
            draining ??= drain().catch(error => { failure = { error }; throw error; }).finally(() => { draining = undefined; });
            await draining;
        }
        if (failure) throw failure.error;
    }
    async function abort() {
        stopped = true;
        await draining?.catch(() => {});
        entries.clear();
        queuedBytes = 0;
        await writer?.abort();
    }

    const fileBlob = (name: string, blob: Blob, options?: FileOptions) => {
        throwIfAborted(signal);
        if (failure) throw failure.error;
        if (started || stopped) throw new Error('备份已开始压缩，不能继续添加文件');
        if (entries.has(name)) throw new Error(`备份文件重复：${name}`);
        queuedBytes += blob.size;
        entries.set(name, { blob, options });
        // Start encoding chat shards while the same IndexedDB snapshot reads
        // the following rows. The outstanding byte budget still applies.
        if (!draining && name.startsWith('stores/messages.')) void flush().catch(() => {});
    };
    const file: ZipFileWriter['file'] = (name, data, options) => {
        if (options?.base64 && typeof data === 'string') {
            // Decode in aligned 64 KiB pieces instead of materializing a complete
            // image as a binary string and a second Uint8Array at the same time.
            const pieces: Blob[] = [];
            for (let offset = 0; offset < data.length; offset += 65536) {
                const decoded = atob(data.slice(offset, offset + 65536));
                const bytes = Uint8Array.from(decoded, char => char.charCodeAt(0));
                pieces.push(new Blob([bytes]));
            }
            fileBlob(name, new Blob(pieces), options);
        } else {
            fileBlob(name, new Blob([data as BlobPart]), options);
        }
    };

    async function generate(onProgress?: (metadata: { percent: number }) => void): Promise<Blob | NativeBackupFile> {
        if (started) throw new Error('这份备份已生成，不能重复压缩');
        started = true;
        try {
            const total = queuedBytes;
            let done = 0;
            onEntry = bytes => {
                done += bytes;
                onProgress?.({ percent: total ? 100 * done / total : 100 });
            };
            await flush();
            writer ??= await openBackupArchiveWriter({ limitMemoryFallback: true, signal, nativeFile });
            const file = await writer.close();
            onProgress?.({ percent: 100 });
            if (!('blob' in file)) return file;
            return exportedBlob(file, writer.onDisk, shelf);
        } catch (error) {
            await abort();
            throw error;
        }
    }

    return {
        file,
        fileBlob,
        /** 写原生文件时，打包过程中也不建 OPFS 临时文件（见 backupStoreStreaming）。 */
        noTempFiles: !!nativeFile,
        async writeStoredStream(name: string, produce: (sink: WritableStreamDefaultWriter<Uint8Array>) => Promise<void>) {
            await flush();
            writer ??= await openBackupArchiveWriter({ limitMemoryFallback: true, signal, nativeFile });
            const channel = new TransformStream<Uint8Array, Uint8Array>();
            const sink = channel.writable.getWriter();
            const consume = writer.add(name, channel.readable, { compression: 'STORE' }).catch(error => {
                void channel.readable.cancel(error).catch(() => undefined);
                void sink.abort(error).catch(() => undefined);
                throw error;
            });
            const feed = (async () => {
                try { await produce(sink); await sink.close(); }
                catch (error) { await sink.abort(error).catch(() => undefined); throw error; }
            })();
            const [written, fed] = await Promise.allSettled([consume, feed]);
            if (written.status === 'rejected') throw written.reason;
            if (fed.status === 'rejected') throw fed.reason;
        },
        flush,
        abort,
        flushIfNeeded: () => {
            throwIfAborted(signal);
            return queuedBytes >= 4 * 1024 * 1024 ? flush() : undefined;
        },
        folder: (prefix: string) => ({
            file: (name: string, data: string | Uint8Array, options?: FileOptions) => file(`${prefix}/${name}`, data, options),
        }),
        async generateBlob(onProgress?: (metadata: { percent: number }) => void): Promise<Blob> {
            if (nativeFile) throw new Error('写原生文件的备份用 generateFile 收尾');
            return await generate(onProgress) as Blob;
        },
        /** 写原生文件时的收尾：文件已经在 Documents 里，交回路径和大小。 */
        async generateFile(onProgress?: (metadata: { percent: number }) => void): Promise<NativeBackupFile> {
            if (!nativeFile) throw new Error('没有指定原生文件');
            return await generate(onProgress) as NativeBackupFile;
        },
    };
}
