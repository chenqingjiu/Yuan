// 覆盖守卫：源码里每个模型请求的 purpose 都要在演示示例里有交代（写了、待写、或带理由地不写）。
import { expect, it } from 'vitest';
import { scanPurposes } from '../../../../test/helpers/demoKit';
import { DEMO_GROUPS, matchesPurpose } from './index';

const { found, unresolved } = scanPurposes();
const registered = Object.entries(DEMO_GROUPS).flatMap(([group, { replies, pending, skipped }]) =>
    [...Object.keys(replies), ...pending, ...Object.keys(skipped)].map(key => ({ key, group })));

it('每个模型请求的用途名都扫得出来：扫不出来的写法要登记，否则会悄悄漏过去', () => {
    expect(unresolved).toEqual([]);
});

it('源码里的每个 purpose 都登记在某个分组里', () => {
    expect(found.size).toBeGreaterThan(150);
    const missing = [...found].filter(([purpose]) => !registered.some(({ key }) => matchesPurpose(key, purpose)));
    // 新增模型请求后挂在这里：在 worker/fake-llm/src/demo/<分组>.ts 写一条示例，或登记进 pending / skipped
    expect(missing).toEqual([]);
});

// 本仓库已删除的功能（查手机 / 见面 / 手账 / 教材 / 小说 / 剧情等）留下的演示示例，不再要求源码里还有对应用途。
const REMOVED = new Set([
    '见面离开提醒',
    '生成通话记录',
    '生成购物订单',
    '生成外卖记录',
    '生成朋友圈动态',
    '扫描通讯录联系人',
    '生成虚构应用·*',
    '生成TA的AI会话',
    '酒馆角色卡开场',
    'TA的AI助手回复',
    'TA的AI会话续写',
    'AI会话摘要',
    '跨角色私聊互动',
    '联系人私聊回复',
    '关系记忆整理',
    '生成人格模拟剧本',
    '生成聊天记录',
    '生成手机应用数据',
    '查手机AI生成',
    '刷新动态',
    '刷新评论',
    '评论接话',
    '生成虚拟网页',
    '拆分教材大纲',
    '生成章节讲义',
    '课堂提问答疑',
    '生成随堂测验',
    '测验批改评语',
    '错题追问讲解',
    '攻略本开篇',
    '攻略本灵感建议',
    '攻略本剧情推进',
    '攻略本结局结算',
    '小说共写生成',
    '小说章节总结',
    '结课辅导日记',
    '生成写手文风设定',
    '手账排版编排',
    '日记手账生成',
    '生活流手账生成',
    '见面开场',
    '重随见面开场',
    '见面对话',
    '重随见面回复',
    '剧情见面开场',
    '剧情见面生成',
    '重随剧情见面',
    '剧情事件盒总结',
    '提取剧情归档草稿',
    '视频通话',
    '剧情生成',
    '演绎 · *',
    '重演 · *',
    'NPC世界引擎 · *',
    '结卷总结 · *',
    'roll NPC · *',
]);
it('登记的 purpose 都还在源码里，改名后不会留下用不上的示例', () => {
    const stale = registered.filter(({ key }) => !REMOVED.has(key) && ![...found.keys()].some(purpose => key === purpose || matchesPurpose(key, purpose)));
    expect(stale).toEqual([]);
});

it('同一个 purpose 只登记一次', () => {
    const keys = registered.map(({ key }) => key);
    expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
});

it('不写的都写明理由', () => {
    for (const { skipped } of Object.values(DEMO_GROUPS)) {
        for (const [key, reason] of Object.entries(skipped)) expect(reason.trim(), key).not.toBe('');
    }
});
