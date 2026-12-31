/**
 * vitest 全局 setup — 为 Node 环境补齐浏览器 API.
 *  - fake-indexeddb/auto: 把 indexedDB / IDBKeyRange 等挂到 globalThis,
 *    让 activeMsgStore.ts 在 Node 里能直接跑.
 *  - localStorage stub: 不少模块在模块加载时不读 localStorage, 但运行时会读
 *    (pushVapid / activeMsgClient 等), 给最简易 in-memory 实现.
 *  - 构建注入常量: vite.config.ts 的 define 在 Node 里没人替换, 而 utils/buildInfo.ts
 *    模块顶层就要读它们, 不补的话 import 到它的测试直接 ReferenceError.
 */

import 'fake-indexeddb/auto';
import { createRequire } from 'node:module';
import { vi } from 'vitest';

// jsdom 会把 globalThis.MessageEvent / EventTarget 换成自己的实现，而 Node 22 的
// BroadcastChannel 用主上下文的事件类派发消息；两者混用时每次跨标签通信都会抛
// ERR_INVALID_ARG_TYPE。不能直接恢复全局 MessageEvent——那会让 window.postMessage
// 拿 Window 去构造 Node MessageEvent，反过来炸掉嵌入态分享。这里保留 jsdom 的全局类，
// 只把 BroadcastChannel 隔离到预加载时保存的 Node 原生事件类上。
const { nativeMessageEvent, nativeEventTarget } = createRequire(import.meta.url)('./test-zlib-polyfill.cjs') as {
  nativeMessageEvent?: typeof MessageEvent;
  nativeEventTarget?: typeof EventTarget;
};
if (nativeMessageEvent && nativeEventTarget && typeof BroadcastChannel !== 'undefined') {
  const channels = new Map<string, Set<IsolatedBroadcastChannel>>();
  class IsolatedBroadcastChannel {
    readonly name: string;
    onmessage: ((this: BroadcastChannel, ev: MessageEvent) => any) | null = null;
    onmessageerror: ((this: BroadcastChannel, ev: MessageEvent) => any) | null = null;
    private readonly target: EventTarget;
    private closed = false;

    constructor(name: string) {
      this.name = name;
      this.target = new nativeEventTarget!();
      let peers = channels.get(name);
      if (!peers) { peers = new Set(); channels.set(name, peers); }
      peers.add(this);
    }

    postMessage(message: any) {
      if (this.closed) return;
      const peers = channels.get(this.name);
      if (!peers) return;
      for (const peer of peers) {
        if (peer === this || peer.closed) continue;
        queueMicrotask(() => peer.receive(message));
      }
    }

    private receive(message: any) {
      if (this.closed) return;
      const event = new nativeMessageEvent!('message', { data: message });
      this.target.dispatchEvent(event);
      this.onmessage?.call(this, event);
    }

    close() {
      if (this.closed) return;
      this.closed = true;
      const peers = channels.get(this.name);
      peers?.delete(this);
      if (peers?.size === 0) channels.delete(this.name);
    }

    addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
      if (listener) this.target.addEventListener(type, listener as EventListener, options);
    }

    removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
      if (listener) this.target.removeEventListener(type, listener as EventListener, options);
    }

    dispatchEvent(event: Event) { return this.target.dispatchEvent(event); }
  }
  (globalThis as any).BroadcastChannel = IsolatedBroadcastChannel;
}

// vi.waitFor 默认只等 1 秒。它等的是条件成立，成立就立刻返回，这个数只决定多久算失败；
// 全量并行时一次模块加载或读库就可能超过 1 秒，条件还没成立就被判失败。单处另写了时限的照旧。
const waitFor = vi.waitFor;
vi.waitFor = ((callback, options) => waitFor(callback, typeof options === 'number' ? options : { timeout: 20_000, ...options })) as typeof vi.waitFor;

// jsdom does not implement native dialog methods. Match the open/close contract
// for component tests; real top-layer layout/focus is verified in browser fixtures.
if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
}


class MemStorage {
  private store = new Map<string, string>();
  getItem(k: string) { return this.store.has(k) ? this.store.get(k)! : null; }
  setItem(k: string, v: string) { this.store.set(k, String(v)); }
  removeItem(k: string) { this.store.delete(k); }
  clear() { this.store.clear(); }
  key(i: number) { return Array.from(this.store.keys())[i] ?? null; }
  get length() { return this.store.size; }
}

if (typeof (globalThis as any).localStorage === 'undefined') {
  (globalThis as any).localStorage = new MemStorage();
}

const BUILD_DEFINES: Record<string, string | boolean> = {
  __BUILD_BRANCH__: 'test',
  __BUILD_COMMIT__: '0000000',
  __BUILD_TIME__: '1970-01-01 00:00',
  __BUILD_BADGE_VISIBLE__: false,
};
for (const [name, value] of Object.entries(BUILD_DEFINES)) {
  if (typeof (globalThis as any)[name] === 'undefined') {
    (globalThis as any)[name] = value;
  }
}

// Node 22 不提供 Web Locks；补一份跨 vi.resetModules() 共享的实现，供多页面运行锁测试使用。
if (typeof (globalThis as any).navigator === 'object' && !(globalThis as any).navigator.locks) {
  type LockMode = 'exclusive' | 'shared';
  type HeldLock = { name: string; mode: LockMode };
  type Pending = { name: string; mode: LockMode; grant: (lock: HeldLock) => void };
  const held = new Map<string, HeldLock>();
  const queue: Pending[] = [];

  const canGrant = (name: string, mode: LockMode): boolean => {
    const current = held.get(name);
    return !current || (mode === 'shared' && current.mode === 'shared');
  };
  const pump = () => {
    for (let i = 0; i < queue.length; i++) {
      const req = queue[i];
      if (!canGrant(req.name, req.mode)) continue;
      queue.splice(i, 1);
      i--;
      const lock: HeldLock = { name: req.name, mode: req.mode };
      held.set(req.name, lock);
      req.grant(lock);
    }
  };

  (globalThis as any).navigator.locks = {
    request(name: string, optionsOrCallback: any, maybeCallback?: any) {
      const options = typeof optionsOrCallback === 'function' ? {} : (optionsOrCallback || {});
      const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback;
      const mode: LockMode = options.mode === 'shared' ? 'shared' : 'exclusive';
      const ifAvailable = options.ifAvailable === true;
      return new Promise((resolve, reject) => {
        const grant = (lock: HeldLock | null) => {
          Promise.resolve().then(() => callback(lock)).then(
            (value) => { if (lock && held.get(name) === lock) { held.delete(name); pump(); } resolve(value); },
            (error) => { if (lock && held.get(name) === lock) { held.delete(name); pump(); } reject(error); },
          );
        };
        if (canGrant(name, mode)) {
          const lock: HeldLock = { name, mode };
          held.set(name, lock);
          grant(lock);
        } else if (ifAvailable) {
          grant(null);
        } else {
          queue.push({ name, mode, grant });
        }
      });
    },
    async query() {
      return { held: [...held.values()], pending: queue.map(({ name, mode }) => ({ name, mode })) };
    },
  };
}
