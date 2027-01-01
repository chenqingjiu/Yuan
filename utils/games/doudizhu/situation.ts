/**
 * 牌桌聊天用的局面描述（纯函数，便于单测）。
 *
 * 只把「牌桌上公开可见」的信息告诉模型：各自身份与队友/对手关系、剩余张数、
 * 当前阶段、叫分记录、上一手出了什么，以及自己手里的大牌概况。
 * 别人的具体手牌不写进来——模型本来就不该知道。
 */

import type { DdzState } from './rules';
import { countRanks } from './rules';

/** 自己手牌的大牌概况（用来约束「牌好牌烂」别乱说）。 */
export function summarizeOwnHand(state: DdzState, playerId: string): string {
    const counts = countRanks(state.hands[playerId] || []);
    const bombs = Object.values(counts).filter((n) => n === 4).length;
    const twos = counts['2'] || 0;
    const jokers = (counts.BJ || 0) + (counts.RJ || 0);
    return `2 ${twos} 张、王 ${jokers} 张、炸弹 ${bombs} 个`;
}

/** 把局面讲给模型听：阶段、身份关系、剩余张数、叫分、上一手、轮到谁。 */
export function describeSituation(
    state: DdzState,
    playerId: string,
    nameOf: (id: string) => string,
): string {
    const who = (id: string) => (id === playerId ? '你' : nameOf(id));
    const lines: string[] = [];

    const roleOf = (p: string): string => {
        if (!state.landlord) return '身份未定';
        return p === state.landlord ? '地主' : '农民';
    };
    const relationOf = (p: string): string => {
        if (p === playerId || !state.landlord) return '';
        if (p === state.landlord) return '·对手';
        if (playerId === state.landlord) return '·对手';
        return '·队友';
    };

    if (state.phase === 'bidding') {
        lines.push('阶段：叫分中（地主还没定，大家身份都未定，底牌还没翻）');
    } else if (state.phase === 'over') {
        lines.push(`阶段：本局已结束，${nameOf(state.winner || '')} 先走完`);
    } else {
        lines.push(`阶段：出牌中，你的身份是${roleOf(playerId)}`);
    }

    const seats = state.order.map((p) => {
        const count = (state.hands[p] || []).length;
        return `${who(p)}（${roleOf(p)}${relationOf(p)}，剩 ${count} 张）`;
    });
    lines.push(`座位：${seats.join('；')}`);

    if (state.phase !== 'bidding') {
        lines.push(`你手里的大牌：${summarizeOwnHand(state, playerId)}`);
    }

    if (state.bids.length) {
        const bidText = state.bids
            .map((b) => `${who(b.player)}${b.bid ? `叫 ${b.bid} 分` : '不叫'}`)
            .join('，');
        lines.push(`叫分记录：${bidText}`);
    }

    if (state.phase === 'bidding') {
        lines.push(`现在轮到${who(state.currentPlayer)}叫分（当前最高 ${state.currentBid} 分）`);
    } else if (state.phase !== 'over') {
        if (state.lastPlay) {
            const last = state.lastPlay;
            lines.push(`上一手：${who(last.player)}出了${last.label}（${last.cards.join(' ')}）`);
        } else if (state.passes.length) {
            lines.push('上一手已经过了');
        }
        if (state.currentPlayer === playerId) {
            lines.push(state.lastPlay ? '现在轮到你，要压过上一手或不出' : '现在轮到你出牌');
        } else {
            lines.push(`现在轮到${who(state.currentPlayer)}出牌`);
        }
    }

    return lines.join('\n');
}
