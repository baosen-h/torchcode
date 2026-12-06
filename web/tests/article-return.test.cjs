const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/lib/api.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const compiledModule = { exports: {} };
new Function('module', 'exports', 'require', compiled.outputText)(compiledModule, compiledModule.exports,
  (name) => { assert.equal(name, './i18n'); return { translate: (value) => value }; });
const { safeReturnPath } = compiledModule.exports;

test('article return preserves edition, source and practice anchor', () => {
  for (const value of ['/daily/2026-11-28/resnet#practice', '/daily/2026-11-29/resnet--projection-shortcuts']) {
    assert.equal(safeReturnPath(value), value);
  }
  const plan = '/study-plans/plan_' + 'a'.repeat(32);
  assert.equal(safeReturnPath(plan), plan);
  assert.equal(safeReturnPath('/universe?star=resnet'), '/universe?star=resnet');
});

test('return rejects external origins, encoded traversal and arbitrary anchors', () => {
  for (const value of [null, 'https://evil.example/daily/2026-11-28/resnet', '//evil.example',
    '/daily/2026-11-28/../resnet', '/daily/2026-11-28/%2f%2fevil.example',
    '/daily/2026-11-28/resnet?next=evil', '/daily/2026-11-28/resnet#unapproved']) {
    assert.equal(safeReturnPath(value), '/problems');
  }
});
