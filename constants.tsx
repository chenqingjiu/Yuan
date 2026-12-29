import React from 'react';
import { AppConfig, AppID } from './types';
import { packageHas, type PackageFeature } from './utils/iosPackage';
import {
  UserCircle,
  IdentificationCard,
  ChatTeardrop,
  UsersThree,
  GearSix,
  Images,
  PaintBrush,
  Palette,
  Heart,
  BookOpenText,
  SealCheck,
  House,
  Fire,
  Question,
  GameController,
  Globe,
  PenNib,
  PiggyBank,
  Compass,
  Camera,
  Sparkle,
  MusicNotes,
  PhoneCall,
  Brain,
  Newspaper,
  Planet,
  Wrench,
  Leaf,
  Feather,
  FilmSlate,
  Joystick,
  Headphones,
  PawPrint,
  RssSimple,
  CodeBlock,
  UsersFour,
  SquaresFour,
  Storefront,
} from '@phosphor-icons/react';
import SpaceManagerIcon from './components/os/SpaceManagerIcon';

// SVG 图标库 - Phosphor Icons
export const Icons: Record<string, React.FC<{ className?: string }>> = {
  Character: ({ className }) => <UserCircle className={className} weight="regular" />,
  User: ({ className }) => <IdentificationCard className={className} weight="regular" />,
  Chat: ({ className }) => <ChatTeardrop className={className} weight="regular" />,
  GroupChat: ({ className }) => <UsersThree className={className} weight="regular" />,
  Settings: ({ className }) => <GearSix className={className} weight="regular" />,
  Gallery: ({ className }) => <Images className={className} weight="regular" />,
  ThemeMaker: ({ className }) => <PaintBrush className={className} weight="regular" />,
  Appearance: ({ className }) => <Palette className={className} weight="regular" />,
  Journal: ({ className }) => <BookOpenText className={className} weight="regular" />,
  Schedule: ({ className }) => <SealCheck className={className} weight="regular" />,
  Room: ({ className }) => <House className={className} weight="regular" />,
  Social: ({ className }) => <Fire className={className} weight="regular" />,
  FAQ: ({ className }) => <Question className={className} weight="regular" />,
  Game: ({ className }) => <GameController className={className} weight="regular" />,
  Worldbook: ({ className }) => <Globe className={className} weight="regular" />,
  Bank: ({ className }) => <PiggyBank className={className} weight="regular" />,
  XhsFreeRoam: ({ className }) => <Compass className={className} weight="regular" />,
  XhsStock: ({ className }) => <Camera className={className} weight="regular" />,
  SpecialMoments: ({ className }) => <Sparkle className={className} weight="regular" />,
  Songwriting: ({ className }) => <MusicNotes className={className} weight="regular" />,
  Music: ({ className }) => <Headphones className={className} weight="regular" />,
  Call: ({ className }) => <PhoneCall className={className} weight="regular" />,
  Companion: ({ className }) => <Compass className={className} weight="regular" />,
  WatchRoom: ({ className }) => <FilmSlate className={className} weight="regular" />,
  MemoryPalace: ({ className }) => <Brain className={className} weight="regular" />,
  HotNews: ({ className }) => <Newspaper className={className} weight="regular" />,
  VRWorld: ({ className }) => <Planet className={className} weight="regular" />,
  CharCreatorDev: ({ className }) => <Wrench className={className} weight="regular" />,
  LifeRecord: ({ className }) => <Leaf className={className} weight="regular" />,
  Fanwai: ({ className }) => <Feather className={className} weight="regular" />,
  GameHub: ({ className }) => <Joystick className={className} weight="regular" />,
  DesktopPet: ({ className }) => <PawPrint className={className} weight="regular" />,
  SpaceManager: SpaceManagerIcon,
  WishNews: ({ className }) => <RssSimple className={className} weight="regular" />,
  WishStudio: ({ className }) => <CodeBlock className={className} weight="regular" />,
  Harboric: ({ className }) => <UsersFour className={className} weight="regular" />,
  AppManager: ({ className }) => <SquaresFour className={className} weight="regular" />,
  AppMarket: ({ className }) => <Storefront className={className} weight="regular" />,
};

/**
 * 只有部分构建带的 App 和它所属的功能，新增这类 App 只登记在这里：桌面清单、能不能打开、
 * 分享来的模板组件怎么处理、世界书场景（utils/worldbookSceneEditing.ts）都由它推出（docs/ios-package.md）。
 */
const APP_FEATURES: Partial<Record<AppID, PackageFeature>> = {
  [AppID.XhsFreeRoam]: 'xiaohongshu',
  [AppID.XhsStock]: 'xiaohongshu',
  [AppID.AppMarket]: 'customApps',
  [AppID.CustomApp]: 'customApps',
};

/** 这份构建能不能进这个 App。不带的 App 不只是桌面上没图标：快捷导航、旧数据或别处直接打开也不进去，OSContext 的 openApp 用它拦。 */
export const isAppInPackage = (appId: AppID): boolean => {
  const feature = APP_FEATURES[appId];
  return !feature || packageHas(feature);
};

/** 所有构建的内置 App。 */
const ALL_APPS: AppConfig[] = [
  { id: AppID.Character, name: '神经链接', icon: 'Character', color: 'indigo' },
  { id: AppID.MemoryPalace, name: '记忆宫殿', icon: 'MemoryPalace', color: 'violet' },
  { id: AppID.Chat, name: 'Message', icon: 'Chat', color: 'green' },
  { id: AppID.Call, name: '电话', icon: 'Call', color: 'emerald' },
  { id: AppID.Companion, name: '同行', icon: 'Companion', color: 'emerald' },
  { id: AppID.WatchRoom, name: '观影室', icon: 'WatchRoom', color: 'slate' },
  { id: AppID.GroupChat, name: '群聊', icon: 'GroupChat', color: 'violet' },
  { id: AppID.Room, name: '小小窝', icon: 'Room', color: 'rose' },
  { id: AppID.User, name: '档案', icon: 'User', color: 'blue' },
  { id: AppID.LifeRecord, name: '生活记录', icon: 'LifeRecord', color: 'emerald' },
  { id: AppID.Bank, name: '存钱罐', icon: 'Bank', color: 'lime' }, // Hidden
  { id: AppID.Journal, name: '随笔', icon: 'Journal', color: 'amber' },
  { id: AppID.Social, name: 'Spark', icon: 'Social', color: 'red' },
  { id: AppID.Game, name: 'TRPG', icon: 'Game', color: 'orange' },
  { id: AppID.GameHub, name: '游戏大厅', icon: 'GameHub', color: 'emerald' },
  { id: AppID.CharCreatorDev, name: '捏脸·开发', icon: 'CharCreatorDev', color: 'amber' }, // 常驻桌面，紧跟游戏大厅；设置 → 桌面可关掉
  { id: AppID.Fanwai, name: '拾光', icon: 'Fanwai', color: 'amber' },
  { id: AppID.Songwriting, name: '写歌', icon: 'Songwriting', color: 'fuchsia' },
  { id: AppID.VRWorld, name: '彼方', icon: 'VRWorld', color: 'indigo' },
  { id: AppID.Schedule, name: '时光契约', icon: 'Schedule', color: 'cyan' },
  { id: AppID.Worldbook, name: '世界书', icon: 'Worldbook', color: 'indigo' },
  { id: AppID.HotNews, name: '热点', icon: 'HotNews', color: 'red' },
  { id: AppID.WishNews, name: '愿闻', icon: 'WishNews', color: 'orange' },
  { id: AppID.WishStudio, name: '愿造所', icon: 'WishStudio', color: 'violet' },
  { id: AppID.Harboric, name: 'Harboric', icon: 'Harboric', color: 'indigo' },
  { id: AppID.FAQ, name: '使用帮助', icon: 'FAQ', color: 'indigo' },
  { id: AppID.Gallery, name: '相册', icon: 'Gallery', color: 'orange' },
  { id: AppID.XhsFreeRoam, name: '自由活动', icon: 'XhsFreeRoam', color: 'rose' },
  { id: AppID.XhsStock, name: '小红书图库', icon: 'XhsStock', color: 'red' },
  { id: AppID.Appearance, name: '外观', icon: 'Appearance', color: 'slate' },
  { id: AppID.Settings, name: '设置', icon: 'Settings', color: 'slate' },
  { id: AppID.SpecialMoments, name: '特别时光', icon: 'SpecialMoments', color: 'pink' },
  { id: AppID.Music, name: '音乐', icon: 'Music', color: 'rose' },
  { id: AppID.DesktopPet, name: '随行桌宠', icon: 'DesktopPet', color: 'amber' },
  { id: AppID.SpaceManager, name: '空间管家', icon: 'SpaceManager', color: 'violet' },
  { id: AppID.AppManager, name: '应用管理', icon: 'AppManager', color: 'slate' },
  { id: AppID.AppMarket, name: '应用市场', icon: 'AppMarket', color: 'blue' },
];

export const INSTALLED_APPS: AppConfig[] = ALL_APPS.filter(app => isAppInPackage(app.id));

/** 只在开发模式显示的 App：桌面（apps/Launcher.tsx）在开发模式外隐藏它们。 */
export const DEV_ONLY_APP_IDS: ReadonlySet<string> = new Set([AppID.CharCreatorDev]);

/** 用户可手动控制「捏脸·开发」是否留在桌面（设置 → 桌面）。默认显示，紧跟游戏大厅。 */
export const CHAR_CREATOR_DESKTOP_KEY = 'sully.char-creator-desktop';
export const CHAR_CREATOR_DESKTOP_EVENT = 'sully:char-creator-desktop';

export function isCharCreatorPinnedToDesktop(): boolean {
  if (typeof window === 'undefined') return true;
  // 没写过这个键 = 默认显示；只有明确关掉（'0'）才隐藏。
  try { return window.localStorage.getItem(CHAR_CREATOR_DESKTOP_KEY) !== '0'; } catch { return true; }
}

export function setCharCreatorPinnedToDesktop(on: boolean): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(CHAR_CREATOR_DESKTOP_KEY, on ? '1' : '0'); } catch { /* 隐私模式忽略 */ }
  window.dispatchEvent(new CustomEvent<boolean>(CHAR_CREATOR_DESKTOP_EVENT, { detail: on }));
}

/**
 * 桌面模板组件的 open 能填的 App：已安装、且不是开发用的。组件库导入、协同安装、制作提示词和渲染时的点击都用这一份。
 * 开发用的 App 不放进来，因为模板会随外观预设分享给别人，那边多半没开开发模式，桌面上也看不到这个 App。
 */
export const LAUNCHER_WIDGET_ALLOWED_APPS: readonly string[] = INSTALLED_APPS
  .filter(app => !DEV_ONLY_APP_IDS.has(app.id))
  .map(app => app.id);

// 桌面上没有图标、但仍能从别处进去的 App。使用统计要靠这份补上中文名。
export const HIDDEN_APP_NAMES: Partial<Record<AppID, string>> = {
  [AppID.CustomApp]: '自定义 App',
};

export const DOCK_APPS = [AppID.Chat, AppID.GroupChat, AppID.Social, AppID.Settings];

export const LAUNCHER_WIDGET_OMITTED_APPS: readonly string[] = ALL_APPS
  .filter(app => !isAppInPackage(app.id))
  .map(app => app.id);
