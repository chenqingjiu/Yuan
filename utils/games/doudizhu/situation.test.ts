import { describe, expect, it } from 'vitest';
import type { DdzState } from './rules';
import { classifyCards } from './rules';
import { describeSituation, summarizeOwnHand } from './situation';

const names: Record<string, string> = { user: '我', ai1: '王愿', ai2: '阿明' };
const nameOf = (id: string) => names[id] || id;

function state(over: Partial<DdzState> = {}): DdzState {
    return {
        phase: 'playing',
        order: ['user', 'ai1', 'ai2'],
        hands: {
            user: ['5S'],
            ai1: ['6S', '7H', '8C'],
            ai2: ['9S', '10H', 'JD', 'QC', 'KH'],
        },
        bottom: ['3S', '3H', '3C'],
        bottomRevealed: true,
        landlord: 'ai2',
        currentPlayer: 'ai1',
        currentBid: 2,
        bidTurns: 3,
        bids: [],
        lastPlay: null,
        passes: [],
        playedCards: [],
        winner: null,
        ...over,
    };
}

describe('describeSituation', () => {
    it('叫分阶段不把任何人写成农民或地主', () => {
        const text = describeSituation(
            state({ phase: 'bidding', landlord: null, hands: { user: ['5S'], ai1: ['6S'], ai2: ['7S'] }, bids: [{ player: 'user', bid: 0 }, { player: 'ai1', bid: 1 }], currentPlayer: 'ai2' }),
            'ai1',
            nameOf,
        );
        expect(text).toContain('地主还没定');
        expect(text).toContain('身份未定');
        expect(text).not.toContain('你是农民');
        expect(text).not.toContain('你是地主');
        expect(text).toContain('叫分记录：我不叫，你叫 1 分');
        expect(text).toContain('现在轮到阿明叫分');
    });

    it('农民视角：另一个农民是队友，地主是对手', () => {
        const text = describeSituation(state({ landlord: 'ai2' }), 'ai1', nameOf);
        expect(text).toContain('你的身份是农民');
        // 我是王愿（ai1），user 也是农民 → 队友；阿明是地主 → 对手
        expect(text).toContain('我（农民·队友，剩 1 张）');
        expect(text).toContain('阿明（地主·对手，剩 5 张）');
        expect(text).not.toContain('我（农民·对手');
    });

    it('地主视角：两个农民都是对手', () => {
        const text = describeSituation(state({ landlord: 'ai2' }), 'ai2', nameOf);
        expect(text).toContain('你的身份是地主');
        expect(text).toContain('我（农民·对手，剩 1 张）');
        expect(text).toContain('王愿（农民·对手，剩 3 张）');
    });

    it('带上上一手出的牌型与当前轮次', () => {
        const lastPlay = { ...classifyCards(['5S'])!, player: 'user', cards: ['5S'] };
        const text = describeSituation(
            state({ landlord: 'ai2', currentPlayer: 'ai2', lastPlay }),
            'ai2',
            nameOf,
        );
        expect(text).toContain('上一手：我出了单张（5S）');
        expect(text).toContain('现在轮到你');
    });

    it('自己手牌的大牌概况只写概况不列具体牌', () => {
        const text = describeSituation(
            state({ hands: { user: ['5S'], ai1: ['2S', 'RJ', '7H'], ai2: ['9S'] }, landlord: 'ai2' }),
            'ai1',
            nameOf,
        );
        expect(text).toContain('你手里的大牌：2 1 张、王 1 张、炸弹 0 个');
        expect(text).not.toContain('2S');
        expect(text).not.toContain('RJ');
    });

    it('自己手里有炸弹时能统计出来', () => {
        const s = state({ hands: { user: ['5S'], ai1: ['8S', '8H', '8C', '8D'], ai2: ['9S'] } });
        expect(summarizeOwnHand(s, 'ai1')).toBe('2 0 张、王 0 张、炸弹 1 个');
    });

    it('别人已经出过的牌不写进自己手牌概况', () => {
        const s = state({ hands: { user: ['5S'], ai1: ['2S'], ai2: ['9S'] }, playedCards: ['2H', '2D', '2C'] });
        expect(summarizeOwnHand(s, 'ai1')).toBe('2 1 张、王 0 张、炸弹 0 个');
    });
});
