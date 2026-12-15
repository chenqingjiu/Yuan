import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

describe('留言簿定向回复接线', () => {
    it('用户回复会同时保存目标 id/name，并在输入区展示取消入口', () => {
        const source = read('apps/VRWorldApp.tsx');
        expect(source).toContain('replyToId: replyTo?.id');
        expect(source).toContain('replyToName: replyTo?.authorName');
        expect(source).toContain('onReply={() => startReply(m)}');
        expect(source).toContain('aria-label="取消回复"');
    });
});
