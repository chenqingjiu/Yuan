import { describe, expect, it } from 'vitest';
import { buildImportedWork, findWorkScriptSyntaxError, importedWorkTitle, inferWorkImportKind } from './workImport';
import { WISH_WORK_MAX_COUNT, type WishWorkRecord } from './types';

describe('wish work import', () => {
    it('detects assignment-in-expression syntax error', () => {
        const broken = `<html><body><script>var x2=0;var y=x2%36=0?3:-3;</script></body></html>`;
        expect(findWorkScriptSyntaxError('html', broken)).toContain('Invalid left-hand side');
        expect(findWorkScriptSyntaxError('js', 'var x2=0; if(x2=0) {}')).toBeNull();
    });

    it('accepts valid scripts and skips non-js script blocks', () => {
        const valid = `<html><body><script type="application/json">{"a":1}</script><script type="module">import x from './x.js';</script><script>const x2 = 0; if (x2 === 0) { const yy = x2 % 36 === 0 ? 3 : -3; }</script></body></html>`;
        expect(findWorkScriptSyntaxError('html', valid)).toBeNull();
        expect(findWorkScriptSyntaxError('svg', '<svg><script>const a = 1;</script></svg>')).toBeNull();
    });

    it('infers kind and title from file name', () => {
        expect(inferWorkImportKind('poster.SVG', '<svg></svg>')).toBe('svg');
        expect(inferWorkImportKind('demo.js', 'console.log(1)')).toBe('js');
        expect(inferWorkImportKind('index.html', '<!doctype html>')).toBe('html');
        expect(inferWorkImportKind('note.txt', '<!doctype html><html></html>')).toBe('html');
        expect(importedWorkTitle('C:\\fakepath\\自带被窝.html')).toBe('自带被窝');
        expect(importedWorkTitle('.html')).toBe('导入的作品');
    });

    it('builds imported work authored by user', () => {
        const result = buildImportedWork({
            fileName: '围巾.html',
            code: '<!doctype html><html><body><script>const a = 1;</script></body></html>',
            existing: [],
            now: 1000,
        });
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.work).toMatchObject({
                charId: 'user',
                title: '围巾',
                kind: 'html',
                note: '从文件导入',
                createdAt: 1000,
                updatedAt: 1000,
            });
            expect(result.work.id.startsWith('wk_1000_')).toBe(true);
            expect(result.syntaxError).toBeNull();
        }
    });

    it('keeps importing files with syntax errors and reports them', () => {
        const broken = buildImportedWork({ fileName: '坏作品.html', code: '<script>var x2=0;var y=x2%36=0?3:-3;</script>', existing: [], now: 1000 });
        expect(broken.ok).toBe(true);
        if (broken.ok) {
            expect(broken.work.title).toBe('坏作品');
            expect(broken.syntaxError).toContain('Invalid left-hand side');
        }
    });

    it('rejects empty, oversized and over-quota files', () => {
        expect(buildImportedWork({ fileName: 'a.html', code: '  ', existing: [] }).ok).toBe(false);
        expect(buildImportedWork({ fileName: 'big.txt', code: 'x'.repeat(70 * 1024), existing: [] }).ok).toBe(false);
        const full: WishWorkRecord[] = Array.from({ length: WISH_WORK_MAX_COUNT }, (_, i) => ({
            id: `w${i}`, charId: 'c', title: 't', kind: 'js', code: '1', createdAt: 1, updatedAt: 1,
        }));
        const overCount = buildImportedWork({ fileName: 'a.js', code: '1', existing: full });
        expect(overCount.ok).toBe(false);
        if (!overCount.ok) expect(overCount.error).toContain('已满');
    });
});
