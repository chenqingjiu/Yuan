import type { HarboricActivityRecord, HarboricNotification } from './types';

export const buildHarboricRoamChatMessage = (
    charName: string,
    activity: HarboricActivityRecord,
): string | null => {
    if (activity.result !== 'success') return null;
    const name = charName || '角色';
    const thinkingLine = activity.thinking ? `\n💭 内心想法: ${activity.thinking}` : '';
    if (activity.actionType === 'post') {
        const title = activity.content.title || '无标题';
        const tags = activity.content.tags?.length ? ` ${activity.content.tags.map(t => `#${t}`).join(' ')}` : '';
        return `🌐 ${name}的 Harboric 自由活动: 发了一个帖子《${title}》\n${activity.content.body || ''}${tags}${thinkingLine}`;
    }
    if (activity.actionType === 'reply') {
        const target = activity.content.targetTitle ? `《${activity.content.targetTitle}》` : '一个帖子';
        return `🌐 ${name}的 Harboric 自由活动: 回复了${target}: "${activity.content.body || ''}"${thinkingLine}`;
    }
    if (activity.actionType === 'like') {
        const target = activity.content.title ? `《${activity.content.title}》` : '一个帖子';
        return `🌐 ${name}的 Harboric 自由活动: 给${target}点了个赞${thinkingLine}`;
    }
    return null;
};

export const buildHarboricNotifChatMessage = (
    charName: string,
    notice: HarboricNotification,
): string | null => {
    if (notice.type !== 'reply.to_me' && notice.type !== 'mention.received') return null;
    const name = charName || '角色';
    const target = notice.postTitle ? `《${notice.postTitle}》` : '你的发言';
    return `📬 ${name}在 Harboric 上收到了回复：${notice.actorName}在${target}说“${notice.content || '（没有正文）'}”`;
};
