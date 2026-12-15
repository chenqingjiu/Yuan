import { beforeEach, describe, expect, it } from 'vitest';
import type { CharacterProfile, Message } from '../types';
import { DB } from './db';
import { loadCharacterContextMessages } from './chatContextRange';

describe('各入口共用角色上下文范围', () => {
    beforeEach(() => localStorage.clear());
    const char = (mode: 'adaptive' | 'manual'): CharacterProfile => ({
        id: 'feedback-context', name: '角色', avatar: '', description: '', systemPrompt: '', memories: [],
        contextLimit: 10, contextRangeMode: mode, contextRangePolicyVersion: 1, autoArchiveEnabled: true,
    });
    const rows = (): Message[] => Array.from({ length: 60 }, (_, index) => ({
        id: index + 1, charId: 'feedback-context', role: index % 2 ? 'assistant' : 'user',
        type: 'text', content: `原文标记${index + 1}结束`, timestamp: 1700000000000 + index,
        metadata: { source: index < 10 ? 'chat' : index < 30 ? 'date' : 'call' },
    }));
    it('数据库入口支持按角色对象和 ID 读取，手动模式可跨过归档线', async () => {
        const c = { ...char('adaptive'), id: 'feedback-db' };
        await DB.saveCharacter(c);
        const ids: number[] = [];
        for (let i = 0; i < 24; i++) ids.push(await DB.saveMessage({ charId: c.id, role: 'user', type: 'text', content: `msg-${i}` }));
        localStorage.setItem(`mp_lastMsgId_${c.id}`, String(ids[3]));
        expect(await loadCharacterContextMessages(c.id)).toHaveLength(20);
        const manual = await loadCharacterContextMessages({ ...c, contextRangeMode: 'manual', contextLimit: 24 });
        expect(manual.map(row => row.id)).toEqual(ids);
    });
});
