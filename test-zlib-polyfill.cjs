// Node 22 没有 zlib.createZstdDecompress，jsdom 30 带的 undici 8 在模块加载时就要绑定它。
// 通过 vitest 的 worker execArgv 预加载，避免并行收集阶段先于 setupFiles 加载 undici 时报错。
const zlib = require('node:zlib');
if (typeof zlib.createZstdDecompress !== 'function') {
  zlib.createZstdDecompress = () => { throw new Error('zstd 解压需要 Node 24+'); };
}
// jsdom 之后会覆盖 globalThis.MessageEvent，导致 Node 22 的 BroadcastChannel
// 派发异类事件报 ERR_INVALID_ARG_TYPE。预加载时先保存原生类，供 setup 恢复。
module.exports = { nativeMessageEvent: typeof MessageEvent === 'function' ? MessageEvent : undefined };
