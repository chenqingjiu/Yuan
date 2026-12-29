import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import DatabaseGuard from './components/DatabaseGuard';
import { openDB } from './utils/db';
import { restoreSpaceCatalog } from './utils/userSpaceData';
import { cancelUserSpaceTransition } from './utils/userSpaceTransition';
import { checkDatabaseReadable, pendingDatabaseLoss } from './utils/databaseHealth';
import { discardCloudCheck } from './utils/amsgCloudCheckMark';
import { startDatabaseOpenDiagnostics, releaseDatabaseDiagnosticPersistence, recordDatabaseOpen } from './utils/databaseOpenDiagnostics';
import { installTranslateCrashGuard } from './utils/translateCrashGuard';
import { ActiveMsgRuntime } from './utils/activeMsgRuntime';
import { installChatUnread } from './utils/chatUnread';
import { KeepAlive } from './utils/keepAlive';
import { VRScheduler } from './utils/vrWorld/scheduler';
import { installIOSStandaloneWorkaround } from './utils/iosStandalone';
import { installIOSStatusBarEdge } from './utils/iosStatusBarEdge';
import { installReducedBlurPolicy } from './utils/blurPolicy';
import { initAnalytics } from './utils/analytics';
import { installLocalGenInterruptionWatch } from './utils/localGenInterruption';
import { Capacitor } from '@capacitor/core';
import { IS_IOS_PACKAGE } from './utils/iosPackage';
import { RELEASE_CHANNEL, watchCanaryBootHealth } from './utils/releaseChannel';
import { legalDocFromSearch, needsLegalConsent } from './utils/legalConsent';
import LegalConsentGate from './components/legal/LegalConsentGate';
import AgeSignalGate from './components/legal/AgeSignalGate';
import LegalDocumentPage from './components/legal/LegalDocumentPage';
import { ageCleared } from './utils/ageSignal';
import { startupStoreRegions } from './utils/storeRegion';

// —— 版本切换自愈 ——
// 推新版本后，旧构建的 chunk 会被删掉。页面若还停在上一版，点开装扮库/预览这类懒加载模块
// 就会报 "Failed to fetch dynamically imported module"，一整块功能（含美化列表）跟着失效。
// 这里接住这类错误自动刷新一次，拿回新版本；60 秒内只自动刷一次，避免坏缓存导致死循环。
if (typeof window !== 'undefined') {
  const RELOAD_STAMP = 'sully.chunk-reload-at';
  const reloadOnce = (): boolean => {
    let last = 0;
    try { last = Number(window.sessionStorage.getItem(RELOAD_STAMP) || 0); } catch { /* 隐私模式忽略 */ }
    if (Date.now() - last < 60_000) return false;
    try { window.sessionStorage.setItem(RELOAD_STAMP, String(Date.now())); } catch { /* 隐私模式忽略 */ }
    window.location.reload();
    return true;
  };
  window.addEventListener('vite:preloadError' as any, (event: Event) => {
    if (reloadOnce()) event.preventDefault();
  });
  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    const message = String(reason?.message || reason || '');
    if (/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(message)) {
      reloadOnce();
    }
  });
}

// 首次启动确认页：在其余启动代码之前同步判定，老设备直接放行（docs/legal-consent.md）。
// 网址直达协议正文（?legal=privacy / terms / crisis / crisis-en）时只显示正文，不启动应用的后台服务。
const legalDocFromUrl = legalDocFromSearch(window.location.search);
const legalConsentNeeded = !legalDocFromUrl && needsLegalConsent();
// iOS 包启动时要按商店地区决定是否确认年龄（docs/age-signal.md）。同意过隐私政策的设备现在就开始读，不挡后面的启动；
// 还没同意的不读，确认页通过后由 AgeSignalGate 发起。
if (IS_IOS_PACKAGE && !legalDocFromUrl && !legalConsentNeeded) void startupStoreRegions();

const startApp = () => {
  const disposeUnread = installChatUnread();
  // Prepare storage and the SW in parallel. Only background writers wait for both;
  // DatabaseGuard shares this read check and never waits for the SW/offline downloads.
  startDatabaseOpenDiagnostics();
  const databaseReady = checkDatabaseReadable(openDB).then(async result => { await restoreSpaceCatalog(); return result; });
  void databaseReady.catch(cancelUserSpaceTransition);
  void databaseReady.then(releaseDatabaseDiagnosticPersistence, releaseDatabaseDiagnosticPersistence);
  // 应用没通过年龄确认就不会挂载，这时不收件：界面的监听和调模型前的同意检查都还没装上。
  const receiveReady = Promise.all([databaseReady, ageCleared]);
  // 等本地库和空间目录恢复再收件，不依赖浏览器 SW，也不误消费其他空间的结果。
  if (import.meta.env.VITE_AMSG_NATIVE_PUSH === 'true' && Capacitor.isNativePlatform()) {
    void receiveReady.then(async () => {
      if (Capacitor.getPlatform() === 'android') {
        const { initUnifiedPushRuntime } = await import('./utils/unifiedPushRuntime');
        await initUnifiedPushRuntime();
      } else {
        const { initNativeAmsgPush } = await import('./utils/nativeAmsgPush');
        await initNativeAmsgPush();
      }
    }).catch(() => console.warn('原生推送暂未启动：本地存储或原生桥未就绪'));
  }
  if (IS_IOS_PACKAGE) {
    // iPhone 网页内核没有 navigator.vibrate，接到原生触感上。
    void import('./utils/iosHaptics').then(({ installIosHaptics }) => installIosHaptics());
    // iOS 安装包的系统推送走 APNs（docs/ios-native-push.md），收件同样要等本地库就绪。
    void receiveReady
      .then(async () => (await import('./utils/iosNativePush')).initIosNativePush())
      .catch(() => console.warn('iOS 推送暂未启动：本地存储或原生桥未就绪'));
  }
  const keepAliveReady = KeepAlive.init();
  Promise.all([receiveReady, keepAliveReady]).then(() => {
    recordDatabaseOpen('background-ready');
    // Resume 「彼方」 autonomous-login schedules
    VRScheduler.resume();
    void ActiveMsgRuntime.init();
  }).catch(error => console.error('后台任务暂未启动：本地数据或保活服务未就绪', error));

  const disposeIOSStatusBarEdge = installIOSStatusBarEdge();
  const disposeReducedBlurPolicy = installReducedBlurPolicy();
  installIOSStandaloneWorkaround();
  if (import.meta.hot) {
    import.meta.hot.dispose(disposeUnread);
    import.meta.hot.dispose(disposeIOSStatusBarEdge);
    import.meta.hot.dispose(disposeReducedBlurPolicy);
  }

  // 使用统计。构建时没配 VITE_UMAMI_* 就整个不生效，自部署实例默认如此。
  // 用户关掉开关、或浏览器开了 DNT，同样在这里就返回，连脚本都不会挂上去。
  initAnalytics();
  installLocalGenInterruptionWatch(); // 排在 initAnalytics 之后：上次在后台被关的补报要进得了统计脚本的排队
  return databaseReady;
};
const databaseReady = legalDocFromUrl ? null : startApp();

// 浏览器自动翻译 (Chrome/Edge 等) 会改动 React 托管的 DOM，导致 reconcile 时
// insertBefore/removeChild 抛 NotFoundError 白屏。挂载前先打护栏。详见该 util 注释。
installTranslateCrashGuard();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

// 全局样式按通道切换配色（index.html 里的 canary 金黄主题）。
document.documentElement.dataset.releaseChannel = RELEASE_CHANNEL;
const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    {databaseReady
      ? <LegalConsentGate needed={legalConsentNeeded}><AgeSignalGate><DatabaseGuard readiness={databaseReady}><App /></DatabaseGuard></AgeSignalGate></LegalConsentGate>
      : <LegalDocumentPage doc={legalDocFromUrl!} />}
  </React.StrictMode>
);
// canary 挂载稳住了就清掉启动计数，否则正式版会以为它打不开而自动退回（docs/canary-channel.md）。
watchCanaryBootHealth(rootElement);
