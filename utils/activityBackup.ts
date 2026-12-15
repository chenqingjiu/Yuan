import { stripBackupImages } from './backupExport';

/** These records live in assets for historical reasons, but contain user history/settings. */
export const isActivityTextAsset = (id: string): boolean =>
    id === 'home_visits_v1' || id.startsWith('home_secrets_v1_');

export type ActivityTextAsset = { id: string; data: string };
export function exportActivityTextAsset(item: { id: string; data: unknown }): ActivityTextAsset | undefined {
    // 字体库（font_library_*）是媒体：跟整合备份和媒体包走，不进纯文字备份，见 docs/font-library.md。
    if (!isActivityTextAsset(item.id)) return undefined;
    if (typeof item.data !== 'string') throw new Error('活动文字存档格式不正确，请保留原存档');
    return { id: item.id, data: JSON.stringify(stripBackupImages(JSON.parse(item.data))) };
}
