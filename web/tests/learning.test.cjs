const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../src/lib/random-problem.ts"), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const compiledModule = { exports: {} };
new Function("exports", compiled.outputText)(compiledModule.exports);
const { pickRandomProblem } = compiledModule.exports;

test("the seed selects across the library and skips the last draw", () => {
  const tasks = ["a", "b", "c"].map((id) => ({ id }));
  assert.equal(pickRandomProblem(tasks, 0, "a").id, "b");
  assert.equal(pickRandomProblem(tasks, 2 ** 32 - 1, "b").id, "c");
  assert.equal(pickRandomProblem(tasks, 0, "missing").id, "a");
  assert.equal(pickRandomProblem([tasks[0]], 0, "a").id, "a");
  assert.equal(pickRandomProblem([], 0), undefined);
});
