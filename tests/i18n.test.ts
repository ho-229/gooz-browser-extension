import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { resolveLanguage, translate } from '../src/lib/i18n';
import { messages } from '../src/lib/messages';

describe('extension languages', () => {
  it('resolves regional browser languages and explicit preferences', () => {
    expect(resolveLanguage('system', ['zh-TW', 'en'])).toBe('zh');
    expect(resolveLanguage('system', ['ja-JP'])).toBe('ja');
    expect(resolveLanguage('system', ['fr-FR', 'en-US'])).toBe('en');
    expect(resolveLanguage('ja', ['zh-CN'])).toBe('ja');
    expect(resolveLanguage('system', [])).toBe('en');
  });
  it('preserves placeholders in both translations and formats whole messages', () => {
    const slots = (s: string) => s.match(/\{\d+\}/g)?.sort() ?? [];
    for (const [key, translations] of Object.entries(messages)) {
      expect(key).toMatch(/^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/);
      for (const translated of Object.values(translations)) {
        expect(translated.trim().length, key).toBeGreaterThan(0);
        expect(slots(translated), key).toEqual(slots(translations.en));
      }
    }
    expect(translate('en', 'dashboard.range', 1, 35, 99)).toBe('Showing 1–35 of 99 accounts');
    expect(translate('ja', 'dashboard.range', 1, 35, 99)).toBe('99 件中 1–35 件を表示');
    expect(translate('zh', 'dashboard.range', 1, 35, 99)).toBe('显示 1–35 / 99 个账号');
  });
  it('keeps Chinese interface copy in the catalogue', () => {
    const missing = new Set<string>();
    function scan(directory: string) {
      for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, item.name);
        if (item.isDirectory()) { scan(file); continue; }
        if (!/\.tsx?$/.test(file) || item.name === 'messages.ts') continue;
        const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
        function visit(node: ts.Node) {
          if (ts.isStringLiteral(node) && /\p{Script=Han}/u.test(node.text) && !['中文', '日本語', '東', '东', '西', '南', '西あ31ab'].includes(node.text)) missing.add(node.text);
          ts.forEachChild(node, visit);
        }
        visit(sf);
      }
    }
    scan('src');
    expect([...missing]).toEqual([]);
  });
});
