import { describe, expect, it } from 'vitest';
import { buildAwayFireInstruction, readAwayAnchorInfo } from './awayMessagePrompt';

const MIN = 60_000;
const NOW = Date.parse('2026-11-07T12:00:00Z');

// 云端离开后消息到点现算说法，与本地同一份逻辑（起点类型、刚分开语境、时间感知开关）。
describe('buildAwayFireInstruction', () => {
  const fire = (over: Partial<Parameters<typeof buildAwayFireInstruction>[0]> = {}) => buildAwayFireInstruction({
    userName: '小明', anchor: { source: null }, anchorAt: NOW - 120 * MIN,
    nowMs: NOW, showClock: true, tzId: 'Asia/Tokyo', ...over,
  });

  it('按起点类型换说法：线上 / 通话', () => {
    expect(fire()).toContain('小明最后一次在线上给你发消息是在 11月7日 19:00');
    expect(fire({ anchor: { source: 'call-end-popup' } })).toContain('上一次通话是在');
  });

  it('关掉时间感知时既不报钟也不报隔了多少分钟', () => {
    const text = fire({ showClock: false });
    expect(text).not.toMatch(/\d{1,2}:\d{2}/);
    expect(text).not.toMatch(/超过 \d+ 分钟/);
    expect(text).toContain('这段时间小明没有再在线上给你发消息');
  });
});

describe('readAwayAnchorInfo', () => {
  const m = (role: string, timestamp: number, metadata?: Record<string, unknown>) => ({ role, timestamp, metadata }) as any;

  it('起点取最后一次在场互动的来源；线上发言为 null', () => {
    expect(readAwayAnchorInfo([m('user', 1), m('assistant', 2)])).toEqual({ source: null });
    expect(readAwayAnchorInfo([m('user', 1), m('assistant', 2, { source: 'call-end-popup' })]).source).toBe('call-end-popup');
  });

  it('隐藏提示 proactiveHint 和系统消息不算真实记录', () => {
    const info = readAwayAnchorInfo([
      m('assistant', 2, { source: 'call' }),
      m('user', 3, { proactiveHint: true }),
      m('system', 4),
    ]);
    expect(info).toEqual({ source: 'call' });
  });
});
