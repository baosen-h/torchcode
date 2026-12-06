const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../src/lib/library-state.ts"), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const compiledModule = { exports: {} };
new Function("module", "exports", compiled.outputText)(compiledModule, compiledModule.exports);
const { reconcileLibrary, withTaskProgress } = compiledModule.exports;
const library = () => ({ database_id: "one", categories: [{ id: "c", name: "Category" }], study_plans: [], learning_reviews: [],
  tasks: ["a", "b"].map((id) => ({ id, progress: { status: "todo", updated_at: "2026-11-26T00:00:00Z", last_opened_at: null } })) });

test("unchanged snapshots retain identity; one changed task retains all other branches", () => {
  const before = library();
  assert.equal(reconcileLibrary(before, structuredClone(before)), before);
  const incoming = structuredClone(before);
  incoming.tasks[0].progress.status = "solved";
  const after = reconcileLibrary(before, incoming);
  assert.notEqual(after.tasks[0], before.tasks[0]);
  assert.equal(after.tasks[1], before.tasks[1]);
  assert.equal(after.categories, before.categories);
  assert.equal(after.study_plans, before.study_plans);
  const otherDatabase = { ...structuredClone(before), database_id: "two" };
  assert.equal(reconcileLibrary(before, otherDatabase), otherDatabase);
});

test("targeted progress updates preserve other tasks, reject stale saves, and exclude private drafts", () => {
  const before = library();
  const after = withTaskProgress(before, "a", { status: "solved", updated_at: "2026-11-27T00:00:00Z", code: "private" });
  assert.equal(after.tasks[0].progress.status, "solved");
  assert.equal(after.tasks[0].progress.code, undefined);
  assert.equal(after.tasks[1], before.tasks[1]);
  assert.equal(withTaskProgress(after, "a", { status: "todo", updated_at: "2026-11-25T00:00:00Z" }), after);
  assert.equal(withTaskProgress(after, "missing", { status: "solved" }), after);
  assert.equal(reconcileLibrary(after, structuredClone(before)), after);
});
