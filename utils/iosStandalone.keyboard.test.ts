/// <reference types="vitest" />
/**
 * utils/iosStandalone.keyboard.test.ts — 键盘态布局的回归守卫。
 *
 * 背景：iOS 全屏 PWA 下 body 高度会比可视区多出一段底部安全区（给 home 条留位），
 * `.ios-keyboard-open` 一挂，外壳就铺到那段溢出区、聊天输入栏同时收掉自己的让位间隙。
 * 两个动作合起来净位移为 0，前提是「标记挂上」和「app 高度收到键盘上方」同时发生。
 * 只要有一边先动，输入条就整条沉出屏幕、home 条骑到输入框上。
 *
 * 这里钉住的不变式：键盘态只认 visualViewport 真的变矮，不认焦点事件。
 *
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterAll, afterEach, vi } from 'vitest';

const SCREEN_H = 852; // 竖屏可视高度
const SAFE_BOTTOM = 34; // home 条安全区
const SAFE_TOP = 44;
const KEYBOARD_H = 336;
const SCREEN_W = 393;
// 横屏弹出键盘后只剩一百出头：iOS 26 模拟器里 402px 高的窗口剩 130px，矮一些的机型更少。
const LANDSCAPE_KEYBOARD_VISIBLE_H = 120;

type Listener = () => void;
let vvListeners: Record<string, Listener[]>;
let safeInsets: { paddingTop: string; paddingBottom: string; paddingLeft?: string; paddingRight?: string };
let visualViewport: { height: number; offsetTop: number; addEventListener: (t: string, fn: Listener) => void; removeEventListener: () => void };

const setupIOSStandalone = () => {
    safeInsets = { paddingTop: `${SAFE_TOP}px`, paddingBottom: `${SAFE_BOTTOM}px` };
    vvListeners = { resize: [], scroll: [] };
    visualViewport = {
        height: SCREEN_H,
        offsetTop: 0,
        addEventListener: (type: string, fn: Listener) => { (vvListeners[type] ||= []).push(fn); },
        removeEventListener: () => {},
    };
    Object.defineProperty(window, 'visualViewport', { value: visualViewport, configurable: true, writable: true });
    Object.defineProperty(window, 'innerHeight', { value: SCREEN_H, configurable: true, writable: true });
    Object.defineProperty(window, 'innerWidth', { value: SCREEN_W, configurable: true, writable: true });
    // iOS 的 screen 不随旋转交换宽高
    Object.defineProperty(window, 'screen', { value: { width: SCREEN_W, height: SCREEN_H }, configurable: true });
    Object.defineProperty(navigator, 'userAgent', {
        value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15',
        configurable: true,
    });
    window.matchMedia = ((query: string) => ({
        matches: query.includes('standalone'),
        media: query,
        onchange: null,
        addListener: () => {}, removeListener: () => {},
        addEventListener: () => {}, removeEventListener: () => {},
        dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    window.scrollTo = vi.fn() as typeof window.scrollTo;

    // jsdom 不认 env()，安全区探针会读到 0，那段 34px 溢出区就不存在、用例也就测不到错位。
    // 认出探针（fixed + hidden 的临时 div）后返回真机数值，其余元素照常走 jsdom。
    const realGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation(((el: Element, pseudo?: string | null) => {
        const style = (el as HTMLElement).style;
        if (style?.position === 'fixed' && style?.visibility === 'hidden') {
            return safeInsets as CSSStyleDeclaration;
        }
        return realGetComputedStyle(el as Element, pseudo as string | undefined);
    }) as typeof window.getComputedStyle);
};

/** 重新加载模块再装载，绕开「只装一次」的单例标志，顺带清掉基线高度等模块级状态。 */
const install = async () => {
    vi.resetModules();
    const mod = await import('./iosStandalone');
    mod.installIOSStandaloneWorkaround();
    return mod;
};

const emitViewportResize = (height: number) => {
    visualViewport.height = height;
    vvListeners.resize.forEach(fn => fn());
};

/** iOS 转屏：宽高、可视区和安全区在同一次 resize 里一起换好，orientationchange 晚约 0.3 秒。 */
const rotate = (landscape: boolean) => {
    window.innerWidth = landscape ? SCREEN_H : SCREEN_W;
    window.innerHeight = landscape ? SCREEN_W : SCREEN_H;
    visualViewport.height = window.innerHeight;
    safeInsets = landscape
        ? { paddingTop: '0px', paddingBottom: '20px', paddingLeft: '59px', paddingRight: '59px' }
        : { paddingTop: `${SAFE_TOP}px`, paddingBottom: `${SAFE_BOTTOM}px` };
    window.dispatchEvent(new Event('resize'));
    vvListeners.resize.forEach(fn => fn());
    window.dispatchEvent(new Event('orientationchange'));
};

const focusTextarea = () => {
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    return textarea;
};

const appHeight = () => document.documentElement.style.getPropertyValue('--app-height');
const visibleAppHeight = () => document.documentElement.style.getPropertyValue('--app-visible-height');
const inKeyboardMode = () => document.body.classList.contains('ios-keyboard-open');

// 装载后最晚 3 秒还会重探一次安全区；测试环境先拆掉的话，那一次会在没有 document 时抛错、让整轮以失败退出
afterAll(() => new Promise(resolve => setTimeout(resolve, 3100)));

describe('iOS 全屏 PWA 键盘态', () => {
    beforeEach(() => {
        document.body.className = '';
        document.body.innerHTML = '';
        document.documentElement.removeAttribute('style');
        document.documentElement.removeAttribute('data-ios-status-bar-contained');
        setupIOSStandalone();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('takes the keyboard backing from the actual chat colors before resizing, without changing the saved wallpaper', async () => {
        const root = document.documentElement;
        document.body.style.backgroundImage = 'url("home.png")';
        document.body.innerHTML = '<div class="sully-chat-root" style="background-color:rgb(40, 42, 62)"><div class="sully-chat-inputbar" style="background-color:rgba(20, 22, 30, 0.8)"><textarea></textarea></div></div>';
        await install();
        document.querySelector('textarea')!.focus();
        expect(root.classList.contains('sully-ios')).toBe(true);
        expect(root.style.getPropertyValue('--ios-inputbar-color')).toBe('rgba(20, 22, 30, 0.8)');
        expect(root.style.getPropertyValue('--ios-chat-stage-color')).toBe('rgb(40, 42, 62)');
        expect(inKeyboardMode()).toBe(false);
        emitViewportResize(SCREEN_H - KEYBOARD_H);
        expect(visibleAppHeight()).toBe(`${SCREEN_H - KEYBOARD_H}px`);
        emitViewportResize(SCREEN_H);
        expect(document.body.style.backgroundImage).toContain('home.png');
        document.body.style.removeProperty('background-image');
    });

    it('键盘态允许输入框内部滑动与选区，同时继续拦截外层拖动', async () => {
        await install();
        const textarea = focusTextarea();
        emitViewportResize(SCREEN_H - KEYBOARD_H);
        const inside = new Event('touchmove', { bubbles: true, cancelable: true });
        textarea.dispatchEvent(inside);
        expect(inside.defaultPrevented).toBe(false);
        const outside = new Event('touchmove', { bubbles: true, cancelable: true });
        document.body.dispatchEvent(outside);
        expect(outside.defaultPrevented).toBe(true);
    });

    it('键盘态按实际能不能滚放行，不要求带可滚区的类名', async () => {
        await install();
        const sheet = document.createElement('div');
        sheet.style.overflowY = 'auto';
        Object.defineProperty(sheet, 'scrollHeight', { value: 300 });
        Object.defineProperty(sheet, 'clientHeight', { value: 100 });
        document.body.appendChild(sheet).appendChild(document.createElement('p'));
        const blocked = () => {
            const move = new Event('touchmove', { bubbles: true, cancelable: true });
            sheet.firstElementChild!.dispatchEvent(move);
            return move.defaultPrevented;
        };
        emitViewportResize(SCREEN_H - KEYBOARD_H);
        expect(inKeyboardMode()).toBe(true);
        expect(blocked()).toBe(false);
        sheet.style.overflowY = 'hidden';
        expect(blocked()).toBe(true);
        sheet.remove();
    });

    // Safari 标签页弹键盘时会把整页往上推，小幅度的推动 scrollTo 拉不回来
    it('整页没拉回顶部时，页面按实际偏移往下让，收起键盘后归零', async () => {
        const pageTop = () => document.documentElement.style.getPropertyValue('--visible-page-top');
        await install();
        focusTextarea().focus();
        Object.assign(visualViewport, { offsetTop: 22, pageTop: 22 });
        emitViewportResize(SCREEN_H - KEYBOARD_H);
        expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
        expect(pageTop()).toBe('22px');
        // 位置被写回时只有 window 上的 scroll，跟随即可，不再拉一次
        vi.mocked(window.scrollTo).mockClear();
        Object.assign(visualViewport, { pageTop: 40 });
        window.dispatchEvent(new Event('scroll'));
        expect(pageTop()).toBe('40px');
        expect(window.scrollTo).not.toHaveBeenCalled();
        Object.assign(visualViewport, { offsetTop: 0, pageTop: 0 });
        emitViewportResize(SCREEN_H);
        expect(pageTop()).toBe('0px');
    });

    it('可见范围变矮后，把正在输入的框滚回可见范围', async () => {
        await install();
        const textarea = focusTextarea();
        textarea.focus();
        textarea.scrollIntoView = vi.fn();
        const frames: FrameRequestCallback[] = [];
        vi.mocked(window.requestAnimationFrame).mockImplementation(callback => frames.push(callback));
        emitViewportResize(SCREEN_H - KEYBOARD_H);
        expect(textarea.scrollIntoView).not.toHaveBeenCalled(); // 等新高度排好版
        frames.forEach(callback => callback(0));
        expect(textarea.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    });

    it('无键盘时 app 高度 = 可视高度 + 底部安全区（那段溢出区留给 home 条）', async () => {
        await install();
        expect(appHeight()).toBe(`${SCREEN_H + SAFE_BOTTOM}px`);
        expect(visibleAppHeight()).toBe(`${SCREEN_H}px`);
        expect(inKeyboardMode()).toBe(false);
    });

    it('contain 的零安全区不回退 44px，延迟缩小的视口重新建立高度基线', async () => {
        document.documentElement.setAttribute('data-ios-status-bar-contained', '');
        vi.mocked(window.getComputedStyle).mockReturnValue({ paddingTop: '0px', paddingBottom: '0px' } as CSSStyleDeclaration);
        await install();
        expect(document.documentElement.style.getPropertyValue('--standalone-safe-area-top')).toBe('0px');
        emitViewportResize(SCREEN_H - 62);
        expect(appHeight()).toBe(`${SCREEN_H - 62}px`);
        expect(visibleAppHeight()).toBe(`${SCREEN_H - 62}px`);
        expect(inKeyboardMode()).toBe(false);
        emitViewportResize(SCREEN_H - 62 - KEYBOARD_H);
        expect(inKeyboardMode()).toBe(true);
        expect(appHeight()).toBe(`${SCREEN_H - 62 - KEYBOARD_H}px`);
        emitViewportResize(SCREEN_H - 62);
        expect(inKeyboardMode()).toBe(false);
        expect(appHeight()).toBe(`${SCREEN_H - 62}px`);
    });

    it('contain 只触发 visualViewport resize 时也丢弃启动前读到的 cover 安全区', async () => {
        document.documentElement.setAttribute('data-ios-status-bar-contained', '');
        await install();
        vi.mocked(window.getComputedStyle).mockReturnValue({ paddingTop: '0px', paddingBottom: '0px' } as CSSStyleDeclaration);
        emitViewportResize(SCREEN_H);
        expect(document.documentElement.style.getPropertyValue('--standalone-safe-area-top')).toBe('0px');
        emitViewportResize(SCREEN_H - 62);
        expect(document.documentElement.style.getPropertyValue('--standalone-safe-area-top')).toBe('0px');
        expect(document.documentElement.style.getPropertyValue('--standalone-safe-area-bottom')).toBe('0px');
        expect(appHeight()).toBe(`${SCREEN_H - 62}px`);
    });

    // 回归守卫：输入框拿到焦点不等于键盘弹出来了。设备上键盘弹不出来时（外接键盘、输入法异常），
    // 旧实现照样挂标记，外壳铺到那 34px 溢出区、输入栏又收掉让位间隙，输入条整条沉出屏幕。
    it('焦点进来但可视区没变矮 → 不进键盘态，高度不动', async () => {
        await install();
        focusTextarea();

        expect(inKeyboardMode()).toBe(false);
        expect(appHeight()).toBe(`${SCREEN_H + SAFE_BOTTOM}px`);
    });

    it('可视区真的变矮 → 标记和高度一起进键盘态', async () => {
        await install();
        focusTextarea();
        emitViewportResize(SCREEN_H - KEYBOARD_H);

        expect(inKeyboardMode()).toBe(true);
        expect(appHeight()).toBe(`${SCREEN_H - KEYBOARD_H}px`);
        expect(visibleAppHeight()).toBe(`${SCREEN_H - KEYBOARD_H}px`);
    });

    // 回归守卫：聚焦中的输入框被 React 卸载时（退出聊天页），WebKit 不派发 focusout。
    // 旧实现只有 focusout 能摘标记，于是标记永久卡在 body 上，全局界面底部一直错位。
    it('输入框被直接移除、没有 focusout → 键盘收起后标记不残留', async () => {
        await install();
        const textarea = focusTextarea();
        emitViewportResize(SCREEN_H - KEYBOARD_H);
        expect(inKeyboardMode()).toBe(true);

        textarea.remove();
        emitViewportResize(SCREEN_H);

        expect(inKeyboardMode()).toBe(false);
        expect(appHeight()).toBe(`${SCREEN_H + SAFE_BOTTOM}px`);
    });

    it('键盘动画期可视高度报脏值 → 退化成无键盘态，不把布局撑崩', async () => {
        await install();
        focusTextarea();
        emitViewportResize(80);

        expect(inKeyboardMode()).toBe(false);
        expect(appHeight()).toBe(`${SCREEN_H + SAFE_BOTTOM}px`);
        expect(visibleAppHeight()).toBe(`${SCREEN_H}px`);
        // 弹窗按这个变量限高，脏值写进去会把弹窗压成一行。
        expect(document.documentElement.style.getPropertyValue('--visual-viewport-height')).toBe(`${SCREEN_H}px`);
    });

    it('env() 安全区异常过大时按 0 处理，不把整页压扁', async () => {
        const real = window.getComputedStyle.bind(window);
        vi.mocked(window.getComputedStyle).mockImplementation(((el: Element, pseudo?: string | null) => {
            const style = (el as HTMLElement).style;
            if (style?.position === 'fixed' && style?.visibility === 'hidden') {
                return { paddingTop: '24px', paddingBottom: '159px' } as CSSStyleDeclaration;
            }
            return real(el as Element, pseudo as string | undefined);
        }) as typeof window.getComputedStyle);
        await install();
        expect(document.documentElement.style.getPropertyValue('--standalone-safe-area-bottom')).toBe('0px');
        expect(document.documentElement.style.getPropertyValue('--env-safe-bottom')).toBe('0px');
        expect(appHeight()).toBe(`${SCREEN_H}px`);
        expect(visibleAppHeight()).toBe(`${SCREEN_H}px`);
    });

    it('可视区长期比 innerHeight 矮一截（非键盘态）时不跟着压扁，仍按 innerHeight 铺满', async () => {
        visualViewport.height = SCREEN_H - 150;
        await install();
        expect(inKeyboardMode()).toBe(false);
        expect(appHeight()).toBe(`${SCREEN_H + SAFE_BOTTOM}px`);
        expect(visibleAppHeight()).toBe(`${SCREEN_H}px`);
    });

    it('安卓双指缩放让可视区变矮时不误判成键盘把外壳压短', async () => {
        Object.defineProperty(navigator, 'userAgent', {
            value: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
            configurable: true,
        });
        const originalMatchMedia = window.matchMedia;
        window.matchMedia = query => ({ ...originalMatchMedia(query), matches: false });
        Object.defineProperty(visualViewport, 'scale', { value: 1.22, configurable: true });
        visualViewport.height = SCREEN_H - 150;
        await install();
        expect(inKeyboardMode()).toBe(false);
        expect(appHeight()).toBe(`${SCREEN_H}px`);
        expect(visibleAppHeight()).toBe(`${SCREEN_H}px`);
    });

    it('Android 桌面版 UA 伪装成 Mac 时不被当作 iPadOS', async () => {
        Object.defineProperty(navigator, 'userAgent', {
            value: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
            configurable: true,
        });
        Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
        Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
        vi.resetModules();
        const mod = await import('./iosStandalone');
        expect(mod.isIOSDevice()).toBe(false);
    });

    it.each(['Android Chrome', 'iPhone Safari'])('浏览器平移不抵消键盘高度：%s', async userAgent => {
        Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true });
        const originalMatchMedia = window.matchMedia;
        window.matchMedia = query => ({ ...originalMatchMedia(query), matches: false });
        await install();
        visualViewport.offsetTop = KEYBOARD_H;
        emitViewportResize(SCREEN_H - KEYBOARD_H);
        expect(inKeyboardMode()).toBe(true);
        expect(appHeight()).toBe(`${SCREEN_H - KEYBOARD_H}px`);
        visualViewport.offsetTop = 0;
        emitViewportResize(SCREEN_H);
        expect(inKeyboardMode()).toBe(false);
        expect(appHeight()).toBe(`${SCREEN_H}px`);
    });

    describe('安卓窗口跟着键盘一起变矮', () => {
        /** 安装包、以及支持 interactive-widget=resizes-content 的浏览器：窗口和可视区同时变，两者相减是 0。 */
        const resizeWindow = (height: number, width = window.innerWidth) => {
            window.innerWidth = width;
            window.innerHeight = visualViewport.height = height;
            window.dispatchEvent(new Event('resize'));
            vvListeners.resize.forEach(fn => fn());
        };
        const locksScroll = () => {
            const move = new Event('touchmove', { bubbles: true, cancelable: true });
            document.body.dispatchEvent(move);
            return move.defaultPrevented;
        };
        beforeEach(() => {
            Object.defineProperty(navigator, 'userAgent', { value: 'Android', configurable: true });
            safeInsets = { paddingTop: '0px', paddingBottom: '0px' };
        });

        it('正在输入时窗口变矮就是弹了键盘，横竖屏都认得出，收起后复原', async () => {
            const { isSoftKeyboardOpen, onSoftKeyboardChange } = await install();
            const changes: boolean[] = [];
            const unsubscribe = onSoftKeyboardChange(() => changes.push(isSoftKeyboardOpen()));
            const textarea = focusTextarea();
            textarea.focus();
            resizeWindow(SCREEN_H - KEYBOARD_H);
            expect(inKeyboardMode()).toBe(true);
            expect(appHeight()).toBe(`${SCREEN_H - KEYBOARD_H}px`);
            // 窗口自己变矮时整页推不动，没有理由拦滑动
            expect(locksScroll()).toBe(false);
            resizeWindow(SCREEN_H);
            expect(inKeyboardMode()).toBe(false);
            textarea.blur();
            resizeWindow(SCREEN_W, SCREEN_H);
            expect(document.documentElement.dataset.sullyShort).toBe('');
            expect(inKeyboardMode()).toBe(false);
            textarea.focus();
            resizeWindow(140);
            expect(inKeyboardMode()).toBe(true);
            expect(appHeight()).toBe('140px');
            resizeWindow(SCREEN_W);
            expect(changes).toEqual([true, false, true, false]);
            unsubscribe();
        });

        it('没在输入时窗口变矮是分屏或地址栏，不算键盘，之后按新的高度判断', async () => {
            await install();
            resizeWindow(400);
            expect(inKeyboardMode()).toBe(false);
            expect(appHeight()).toBe('400px');
            focusTextarea().focus();
            resizeWindow(400);
            expect(inKeyboardMode()).toBe(false);
            resizeWindow(200);
            expect(inKeyboardMode()).toBe(true);
        });

        it('焦点还在输入框里时转屏，没有弹键盘就不算', async () => {
            await install();
            focusTextarea().focus();
            resizeWindow(SCREEN_W, SCREEN_H);
            expect(inKeyboardMode()).toBe(false);
            resizeWindow(SCREEN_H, SCREEN_W);
            expect(inKeyboardMode()).toBe(false);
        });

        it('只有可视区变矮的浏览器，横屏剩一百多像素也避让，并锁住外层滑动', async () => {
            await install();
            resizeWindow(SCREEN_W, SCREEN_H);
            focusTextarea().focus();
            emitViewportResize(LANDSCAPE_KEYBOARD_VISIBLE_H);
            expect(inKeyboardMode()).toBe(true);
            expect(appHeight()).toBe(`${LANDSCAPE_KEYBOARD_VISIBLE_H}px`);
            expect(locksScroll()).toBe(true);
        });

        describe('安装包听键盘插件', () => {
            // 安装包的窗口和高度一致时写 100dvh，换算回像素再比
            const pixels = () => appHeight() === '100dvh' ? `${window.innerHeight}px` : appHeight();
            const listeners: Record<string, (info: { keyboardHeight: number }) => void> = {};
            const keyboard = (name: string, keyboardHeight = 0) => listeners[name]({ keyboardHeight });
            beforeEach(() => {
                vi.doMock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android', isPluginAvailable: () => true }, registerPlugin: () => ({}) }));
                vi.doMock('@capacitor/keyboard', () => ({ Keyboard: { addListener: async (name: string, fn: never) => { listeners[name] = fn; } } }));
            });
            afterEach(() => { vi.doUnmock('@capacitor/core'); vi.doUnmock('@capacitor/keyboard'); });

            it('插件报弹出就避让，窗口还没变矮时先按报来的高度扣，变矮后跟窗口', async () => {
                await install();
                keyboard('keyboardWillShow', KEYBOARD_H);
                expect(inKeyboardMode()).toBe(true);
                expect(pixels()).toBe(`${SCREEN_H - KEYBOARD_H}px`);
                resizeWindow(SCREEN_H - KEYBOARD_H - 10);
                keyboard('keyboardDidShow', KEYBOARD_H);
                expect(pixels()).toBe(`${SCREEN_H - KEYBOARD_H - 10}px`);
                keyboard('keyboardWillHide');
                expect(inKeyboardMode()).toBe(false);
                resizeWindow(SCREEN_H);
                keyboard('keyboardDidHide');
                expect(inKeyboardMode()).toBe(false);
                expect(pixels()).toBe(`${SCREEN_H}px`);
            });

            it('开着键盘第一次转横屏也认得出，不会把键盘高度扣两遍', async () => {
                await install();
                focusTextarea().focus();
                keyboard('keyboardDidShow', KEYBOARD_H);
                resizeWindow(SCREEN_H - KEYBOARD_H);
                resizeWindow(70, SCREEN_H);
                expect(inKeyboardMode()).toBe(true);
                expect(pixels()).toBe('70px');
                keyboard('keyboardWillHide');
                resizeWindow(SCREEN_W);
                expect(inKeyboardMode()).toBe(false);
                expect(pixels()).toBe(`${SCREEN_W}px`);
            });

            it('刚收起又弹出、窗口尺寸还没跟上时，不把键盘高度扣两遍', async () => {
                await install();
                keyboard('keyboardDidShow', KEYBOARD_H);
                resizeWindow(SCREEN_H - KEYBOARD_H);
                keyboard('keyboardWillHide');
                keyboard('keyboardWillShow', KEYBOARD_H);
                expect(inKeyboardMode()).toBe(true);
                expect(pixels()).toBe(`${SCREEN_H - KEYBOARD_H}px`);
            });

            it('在后台被收走键盘、没有事件，回来后恢复整屏', async () => {
                await install();
                keyboard('keyboardDidShow', KEYBOARD_H);
                resizeWindow(SCREEN_H - KEYBOARD_H);
                const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
                document.dispatchEvent(new Event('visibilitychange'));
                hidden.mockReturnValue(false);
                resizeWindow(SCREEN_H);
                expect(inKeyboardMode()).toBe(false);
                expect(pixels()).toBe(`${SCREEN_H}px`);
            });

            it('接着实体键盘、只出现一条工具条时不算弹出键盘', async () => {
                await install();
                focusTextarea().focus();
                keyboard('keyboardDidShow', 72);
                resizeWindow(SCREEN_H - 48);
                expect(inKeyboardMode()).toBe(false);
                expect(pixels()).toBe(`${SCREEN_H - 48}px`);
            });

            it('正在输入时窗口变矮、插件说没有键盘，按分屏处理', async () => {
                await install();
                focusTextarea().focus();
                keyboard('keyboardDidHide');
                resizeWindow(400);
                expect(inKeyboardMode()).toBe(false);
                expect(pixels()).toBe('400px');
            });
        });
    });
});
