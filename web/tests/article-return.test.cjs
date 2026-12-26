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

test('return path preserves approved workspace routes and study plans', () => {
  for (const value of ['/architecture#changes', '/projects', '/problems', '/problems?tab=custom']) {
    assert.equal(safeReturnPath(value), value);
  }
  const plan = '/study-plans/plan_' + 'a'.repeat(32);
  assert.equal(safeReturnPath(plan), plan);
});

test('return rejects external origins, retired routes, traversal and arbitrary anchors', () => {
  for (const value of [null, 'https://evil.example/problems', '//evil.example',
    '/daily/2026-11-28/resnet#practice', '/universe?star=resnet',
    '/study-plans/../problems', '/architecture#unapproved']) {
    assert.equal(safeReturnPath(value), '/problems');
  }
});
