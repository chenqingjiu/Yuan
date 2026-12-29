import { recordingAvailability } from './songRecording';
import { BROWSER_STT_LABEL } from './companion/listening';
import { isScheduleFeatureOn, isScheduleManual, isScheduleStoppedToday } from './scheduleFeature';
import { readAppleHealthSettings } from './appleHealth';
import { DB } from './db';
import { Capacitor } from '@capacitor/core';
import { companionSpeechProvider } from './companion/setup';
import { VOICE_LANGUAGE_OPTIONS } from './voiceLanguage';
import { normalizePlacement } from './callRolePlacement';
import { resolveTtsProvider } from './ttsProvider';
import { getSttProviderLabel, resolveSttProvider } from './speechToText';
import { resolveTimeContractTheme } from './timeContract';
import type { useOS } from '../context/OSContext';
import type { CharacterProfile, OSTheme } from '../types';
import { BUILTIN_WIDGET_KINDS, widgetKindDef } from './launcherWidgetKinds';
import { homeWidgetTheme,isSpecialHome } from './homeWidgetPage';
import { getThinkingChainSettings } from './thinkingChainPrompt';
import { loadChatInputPreferences } from './chatInputPreferences';
import { readFloatingSettingsUsage } from './floatingSettings';
import { clampManualContextLimit, resolveContextRangeMode } from './chatContextRange';
import { dialogueMaxTokens, resolveDialogueApi } from './characterApi';
import { describeReasoningEffort } from './reasoningEffort';
import { isBlankApiSlot, readStoredPresets, inspectSlotPresetBinding, resolveAuxiliaryApi, resolveGlobalMainApi } from './apiSlots';
import { llmApiType } from './llmEndpoint';
import { resolveMemoryPalaceWaterline } from './memoryPalace/waterline';
import { ActiveMsgStore, isInstantChatSwitchedOn } from './activeMsgStore';
import { isAmsg2GloballyEnabled } from './amsgGlobalGate';
import { domesticMiniMaxVideoKey, videoNeedsOwnEndpoint, isCompanionArkPlan, resolveCompanionVideoApi, selectedVideoProvider, videoProfile } from './companion/videoProviders';
import { resolveCloudGenFeatureSwitches } from './cloudGen/settings';
import { CLOUD_GEN_SWITCHES } from './cloudGen/types';
import { isCloudGenHintOff } from './cloudGen/hint';
import { isBackgroundCloudGenStalled } from './cloudGen/registry';
import { reducedBlurSetting } from './blurPolicy';
import { isUsageReminderEnabled } from './usageReminder';
import { IS_IOS_PACKAGE } from './iosPackage';
import { activeAppLocks, readAppLockSettings, readAppLocks } from './appLock';
import { hiddenFeatureNames, supportsHairBase } from './desktopPet/faceVisibility';

/** 只读当前桌面的组件数和内置组件名，不带图标位置、应用、模板内容和用户图片。 */
function launcherWidgetSummary(source: OSTheme) {
    const skin=source.skin;
    const special=isSpecialHome(skin);
    const theme=special?homeWidgetTheme(source):source;
    const instances = theme.launcherWidgetInstances && typeof theme.launcherWidgetInstances === 'object' ? Object.keys(theme.launcherWidgetInstances) : [];
    const removedIds = Array.isArray(theme.launcherRemovedWidgets) ? theme.launcherRemovedWidgets.filter((id): id is string => typeof id === 'string' && !(special && id==='widget:calendar')) : [];
    const removed = [...new Set([
        ...(theme.launcherMusicVisible === false ? [BUILTIN_WIDGET_KINDS.music.name] : []),
        // 只认内置种类表里的名字，存储里的其他字符串不原样带出去
        ...removedIds.map(id => widgetKindDef(BUILTIN_WIDGET_KINDS, id)?.name).filter((name): name is string => !!name),
    ])];
    return {
        当前桌面皮肤有组件库: true,
        ...(special && skin ? {组件页:'第二页',已替换常用应用数:Object.keys(source.homeShortcuts?.[skin] || {}).length}:{}),
        从组件库加的组件数: instances.filter(id => id.includes('#')).length,
        指定了纪念日的组件数: instances.filter(id => id.split('#')[0] === 'widget:anniversary' && theme.launcherWidgetInstances?.[id]?.config?.anniversaryId).length,
        置顶纪念日的分册数: Object.keys(theme.timeContractPinnedCovers || {}).length,
        经典半透明纪念日小卡数: instances.filter(id => id.split('#')[0] === 'widget:anniversary' && theme.launcherWidgetInstances?.[id]?.config?.style === 'classic').length,
        已限制范围的月历数: instances.filter(id => id.split('#')[0] === 'widget:calendar' && theme.launcherWidgetInstances?.[id]?.config?.scope).length,
        自制模板数: Array.isArray(theme.launcherCustomWidgets) ? theme.launcherCustomWidgets.length : 0,
        写了组件样式: !!theme.launcherWidgetCss?.trim(),
        移除了的默认组件: removed.length ? removed : '无',
    };
}

type SettingsSource = Pick<ReturnType<typeof useOS>, 'apiConfig' | 'memoryPalaceConfig' | 'realtimeConfig' | 'theme' | 'isDataLoaded'> & Partial<Pick<ReturnType<typeof useOS>, 'remoteVectorConfig' | 'userProfile' | 'characters'>>;
type Endpoint = { baseUrl: string; apiKey: string; model: string };
function endpointFields(config: Endpoint) {
    const name = config.model?.trim() || '';
    // 模型下拉框也允许手填；误粘的 URL、Key 或多行备注不当成模型名称外发。
    const showName = /^[\p{L}\p{N}][\p{L}\p{N}._:/+-]{0,99}$/u.test(name)
        && !name.includes('://') && !/^(?:sk-|AIza|eyJ|ghp_|Bearer)/i.test(name)
        && !(config.apiKey && name.includes(config.apiKey.trim()));
    return { 地址已填: !!config.baseUrl?.trim(), 密钥已填: !!config.apiKey?.trim(), 模型: showName ? name : name ? '已填写' : '未选择' };
}

/** 每次发送时从当前空间投影答疑字段。配置原件、用户档案和凭据不进入答疑正文。 */
export async function readHelpDeskSettings(os: SettingsSource, char?: CharacterProfile) {
    // 手册里标了「iOS 安装包里没有」的功能，11 号按这一项决定怎么答。
    const platform = IS_IOS_PACKAGE ? 'iOS 安装包'
        : Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' ? '安卓安装包' : '网页版（含添加到主屏幕）';
    if (!os.isDataLoaded) return { 当前平台: platform, 状态: '本机设置还在载入，本轮不可判断' };
    const { apiConfig, memoryPalaceConfig, realtimeConfig } = os;
    const input = loadChatInputPreferences();
    const lifeSettings = await DB.getLifeRecordSettings().catch(() => undefined);
    const globalPush = await ActiveMsgStore.getGlobalConfig().catch(() => null);
    const chatApi = resolveDialogueApi(apiConfig, char);
    const profile = videoProfile(apiConfig, selectedVideoProvider(apiConfig));
    const videoApi = resolveCompanionVideoApi(profile, domesticMiniMaxVideoKey(apiConfig), apiConfig.minimaxRegion === 'overseas' ? apiConfig.minimaxApiKey : undefined) ?? profile;
    const speech = companionSpeechProvider(apiConfig);
    const thinking = char && getThinkingChainSettings(char, os.userProfile);
    const mode = char && resolveContextRangeMode(char);
    let translated: boolean | null = null;
    if (char) {
        try { translated = JSON.parse(localStorage.getItem('chat_translate_enabled_' + char.id) ?? 'false') === true; }
        catch { /* 不可读时保持未知 */ }
    }
    const effectiveMain = resolveGlobalMainApi(apiConfig);
    const recording = recordingAvailability(apiConfig);
    const effectiveMemoryLight = resolveAuxiliaryApi(memoryPalaceConfig.lightLLM, effectiveMain);
    const appLockSettings = readAppLockSettings();
    const pet = char?.chibiStudio?.vectorPet?.project;
    const legacyPet = typeof pet?.version === 'number' && pet.version < 18;
    return {
        随行桌宠: await import('./desktopPet/snapshot').then(m => m.petHelpSnapshot()).catch(() => '未能读取'),
        当前平台: platform,
        生活记录设置: lifeSettings === undefined ? '未能读取' : {
            主题: lifeSettings?.uiTheme || '默认', 收起的内置便签: lifeSettings?.hiddenModules || [],
            自定义便签数: lifeSettings?.customTrackers?.length || 0,
        },
        // 生活记录 → 锻炼 / 睡眠 → Apple 健康。只有 iOS 安装包有；只说开没开，不带任何健康数据。
        ...(IS_IOS_PACKAGE ? { Apple健康: (() => { const health = readAppleHealthSettings(); return { 读取: health.connected, 发给角色: health.shareWithCharacters, 云端生成也带: health.shareInCloud }; })() } : {}),
        悬浮球设置入口: readFloatingSettingsUsage(),
        API预设: { 数量: readStoredPresets().length, 主对话使用预设: inspectSlotPresetBinding(apiConfig).status === 'bound', 首次配置入口: '设置 → API → 新建预设 → 创建并选用' },
        主对话: { ...endpointFields(effectiveMain), 接口: llmApiType(effectiveMain), 流式: !!effectiveMain.stream, 输出上限: dialogueMaxTokens(effectiveMain) },
        角色语音引擎: { fishaudio: '鱼声 Fish Audio', minimax: 'MiniMax', elevenlabs: 'ElevenLabs' }[resolveTtsProvider(apiConfig)],
        电话听写: getSttProviderLabel(resolveSttProvider(apiConfig)),
        同行: {
            保持亮屏: apiConfig.companionKeepAwake !== false,
            暂离时继续同行: apiConfig.companionContinueAway !== false,
            接话模型: apiConfig.companionQuickApi?.model || '跟随正式回复',
            即时接话: apiConfig.companionQuickReply === true,
            插话打断: apiConfig.companionBargeIn !== false,
            语音识别: speech === 'browser' ? BROWSER_STT_LABEL : getSttProviderLabel(speech),
            对话模型: apiConfig.companionDialogueApi?.model || '沿用聊天',
            发声平台: apiConfig.companionTtsProvider || '沿用设置',
            语音密钥已填: !!apiConfig.companionStt?.apiKey?.trim(),
            视频配置: videoApi && videoNeedsOwnEndpoint(videoApi.baseUrl) ? '需自配跨域地址，仅本机预览' : videoApi ? endpointFields(videoApi) : '未配置',
            视频计费入口: isCompanionArkPlan(videoApi?.baseUrl || '') ? '已购 Agent Plan' : '普通或自定义 API',
        },
        私聊与群聊输入: { 自动回复: input.autoReply, 发送键代替生成: input.sendButtonGenerates, 回车发送: input.enterToSend, 表情联想: input.emojiSuggestions },
        共用心象提示词: os.userProfile?.thinkingChainPrompt?.customPrompt?.trim() ? '已自定义' : '无（原生思考）',
        全局记忆服务: {
            副API: { ...endpointFields(effectiveMemoryLight), 来源: isBlankApiSlot(memoryPalaceConfig.lightLLM) ? '回退主对话' : '独立配置' }, Embedding: endpointFields(memoryPalaceConfig.embedding),
            重排开关: !!memoryPalaceConfig.rerank?.enabled,
            重排额外名额: memoryPalaceConfig.rerank?.enabled ? Math.max(1, Math.min(20, memoryPalaceConfig.rerank.topN ?? 5)) : undefined,
            远程向量: os.remoteVectorConfig?.enabled ? (os.remoteVectorConfig.initialized ? '已配置' : '待验证') : '关闭',
            手动分步维护: memoryPalaceConfig.manualMaintenance === true,
            // 与记忆宫殿里那条提示同一个判断；开着分步维护时本来就不自动整理
            有角色因无法连接后台而暂停自动整理: !memoryPalaceConfig.manualMaintenance && isBackgroundCloudGenStalled(),
        },
        实时感知: { 天气开关: !!realtimeConfig.weatherEnabled, 热点开关: !!realtimeConfig.newsEnabled },
        // 减弱模糊：「自动」= 开关没开，但浏览器（Firefox）或系统「减弱透明度」已经关掉了毛玻璃。
        外观: { 深色模式: !!os.theme.darkMode, 减弱模糊: reducedBlurSetting(), 时光契约与桌面日历: resolveTimeContractTheme(os.theme.scheduleAppTheme), 桌面组件: launcherWidgetSummary(os.theme), 写了系统样式: typeof os.theme.systemCustomCss === 'string' && !!os.theme.systemCustomCss.trim() },
        // 设置 → 使用提醒：连续使用每满 2 小时弹窗提醒一次。只有 iOS 安装包有这个开关。
        ...(IS_IOS_PACKAGE ? { 连续使用提醒: isUsageReminderEnabled() } : {}),
        // 设置 → 应用锁。「角色说锁了却没锁上」先看名单空不空、有几个角色开了开关。
        应用锁: {
            可被锁的App数: appLockSettings.apps.length, 联系人聊天窗口: appLockSettings.chat,
            同时拦电话: appLockSettings.chatAlsoCall,
            允许上锁的角色数: os.characters ? os.characters.filter(c => c.appLockEnabled === true).length : '未能读取',
            正在生效的锁数: activeAppLocks(readAppLocks(), Date.now()).length,
        },
        主动消息全局: globalPush ? {
            总开关: isAmsg2GloballyEnabled(globalPush), Worker地址已填: !!globalPush.workerUrl?.trim(),
            // 「功能总览 → 云端生成」里的开关；私聊那一行就是全局即时对话开关。
            云端生成: {
                私聊: isInstantChatSwitchedOn(globalPush),
                ...Object.fromEntries(CLOUD_GEN_SWITCHES.map(({ key, label, silent }) => {
                    const switches = resolveCloudGenFeatureSwitches(globalPush, key);
                    return [label, silent ? switches.enabled : { 云端生成: switches.enabled, 完成时通知: switches.notify, 不再提醒: isCloudGenHintOff(key) }];
                })),
            },
        } : '未能读取',
        指定角色设置: char ? {
            生活记录总开关: char.lifeRecordEnabled === true,
            待办分项开关: char.lifeRecordTodoEnabled !== false,
            生活记录分项开关: {
                饮食: char.lifeRecordDietEnabled !== false, 饮水: char.lifeRecordWaterEnabled !== false,
                睡眠: char.lifeRecordSleepEnabled !== false, 锻炼: char.lifeRecordExerciseEnabled !== false,
                生理期: char.lifeRecordPeriodEnabled !== false, 药盒: char.lifeRecordMedEnabled !== false,
                记账: char.lifeRecordExpenseEnabled !== false, 自定义: char.lifeRecordCustomEnabled !== false,
            },
            日程与情绪: isScheduleFeatureOn(char) ? { 风格: char.scheduleStyle === 'mindful' ? '意识系' : '生活系', 生成方式: isScheduleManual(char) ? '手动' : '自动', 今天停止过生成: isScheduleStoppedToday(char) } : '关闭',
            对话来源: char.dialogueApi ? '角色独立 API' : '跟随全局',
            对话配置: { ...endpointFields(chatApi), 接口: llmApiType(chatApi), 流式: !!chatApi.stream, 输出上限: dialogueMaxTokens(chatApi), 推理强度: describeReasoningEffort(chatApi.reasoningEffort) },
            记忆宫殿: !!char.memoryPalaceEnabled, 全自动记忆开关: !!char.autoArchiveEnabled,
            因无法连接后台而暂停自动整理: !memoryPalaceConfig.manualMaintenance && isBackgroundCloudGenStalled(char.id),
            原文范围: mode === 'adaptive' ? '自适应' : '手动', 手动条数: mode === 'manual' ? clampManualContextLimit(char.contextLimit) : undefined,
            整理节奏: resolveMemoryPalaceWaterline(char.memoryPalaceWaterline), 小眼睛开启月份数: char.activeMemoryMonths?.length ?? 0,
            允许按月查阅: char.monthlyRecallEnabled !== false, 挂载世界书数: char.mountedWorldbooks?.length ?? 0,
            通话翻译: char.callVoiceLang ? VOICE_LANGUAGE_OPTIONS.find(item => item.value === char.callVoiceLang)?.label || '自定义' : '关闭',
            角色构图: { 同行: normalizePlacement(char.companionAvatar?.callPlacements?.companion), 视频通话: normalizePlacement(char.companionAvatar?.callPlacements?.video) },
            停用的挂载世界书数: char.mountedWorldbooks?.filter(book => book.disable || book.bookDisabled).length ?? 0,
            // 条目只在设定的场景里生效；「某个 App 里世界书没起作用」先看这里。
            限定了启用场景的世界书数: char.mountedWorldbooks?.filter(book => book.scenes != null).length ?? 0,
            私聊表情看图: !!char.stickerVision, 心象显示: !!char.showThinkingChain, 双语: translated ?? '未能读取', HTML卡片: !!char.htmlModeEnabled,
            心象提示词范围: thinking?.scope === 'character' ? '仅当前角色' : '所有角色（共用）',
            心象提示词: thinking?.customPrompt?.trim() ? '已自定义' : '无（原生思考）',
            桌宠隐藏部位: hiddenFeatureNames(pet),
            ...(pet && typeof pet === 'object' && !Array.isArray(pet) ? {
                桌宠眼睛透过头发: !legacyPet && pet.eyesOverHair === true,
                桌宠眉毛透过头发: typeof pet.version === 'number' && pet.version >= 19 && pet.eyesOverHair === true,
                桌宠后发浅色: !legacyPet && pet.rearHairLight === true,
                桌宠基础头皮: supportsHairBase(pet) && pet.hairBase !== false,
            } : {}),
            时间感知: char.timeAwarenessEnabled !== false, 主动消息角色开关: char.activeMsg2Config?.enabled === true,
            应用锁: { 允许上锁: char.appLockEnabled === true, 允许主动上锁: char.appLockProactive === true },
        } : '本轮只提供所有角色共用的设置。需要查看某个角色的设置时，点「询问配置」里的「指定角色」，再选择角色。',
    };
}

export type HelpDeskSettings = Awaited<ReturnType<typeof readHelpDeskSettings>>;
