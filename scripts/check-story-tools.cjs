// Run from the repo root. Only persistence and browser globals are simulated.
const assert = require("node:assert/strict"),
  ts = require("typescript"),
  fs = require("fs"),
  Module = require("module");
const data = new Map(),
  original = Module._load;
Module._load = function (id, ...args) {
  if (id.endsWith("/kv-db"))
    return {
      kvGet: (k) => data.get(k),
      kvSet: (k, v) => data.set(k, v),
      kvRemove: (k) => data.delete(k),
      registerDynamicPrefix: () => {},
      registerKvMigration: () => {},
    };
  return original.call(
    this,
    id.startsWith("@/") ? process.cwd() + id.slice(1) : id,
    ...args,
  );
};
require.extensions[".ts"] = function (m, path) {
  m._compile(
    ts.transpileModule(fs.readFileSync(path, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
    path,
  );
};
const { forkStory } = require("../lib/mixology/engine");
const {
  saveMixSession,
  getMixSession,
  MIX_SESSION_MEMORY_PREFIX,
} = require("../lib/mixology/storage");
const { listMixMemories } = require("../lib/mixology/memory");
global.window = {};
const turns = ["a", "b", "c"].map((id) => ({
  id,
  role: "assistant",
  text: id,
}));
turns[2].mechanismStore = { future: { secret: "yes" } };
saveMixSession({
  id: "start",
  recipe: { slots: {} },
  turns,
  mechanismStore: turns[2].mechanismStore,
  sideChat: [{ role: "assistant", content: "future" }],
  clues: [{ text: "future" }],
});
data.set(
  MIX_SESSION_MEMORY_PREFIX + "start",
  JSON.stringify({
    entries: turns.map((t) => ({
      fromTurnId: "a",
      throughTurnId: t.id,
      content: t.id,
    })),
    throughTurnId: "c",
  }),
);
const a = getMixSession(forkStory("start", "b", "branch"));
assert.deepEqual(
  a.turns.map((t) => t.id),
  ["a", "b"],
);
assert.deepEqual(a.mechanismStore, {});
assert.equal(a.sideChat, undefined);
assert.equal(a.clues, undefined);
assert.deepEqual(
  listMixMemories(a).map((m) => m.content),
  ["a", "b"],
);
const b = getMixSession(forkStory(a.id, "a", "nested"));
assert.equal(b.tree.root, "start");
assert.equal(b.tree.parent, a.id);
const copy = getMixSession(forkStory("start", undefined, "backup", true));
assert.equal(copy.tree, undefined);
assert.equal(copy.sideChat.length, 1);
assert.equal(listMixMemories(copy).length, 3);
assert.throws(() => forkStory("start", "removed", "bad"));
assert.deepEqual(getMixSession("start").turns, turns);
console.log("Story branch isolation and snapshots passed");
const { saveMixMaterial, getMixMaterial } = require("../lib/mixology/storage");
const { mixToolUpdateMaterial } = require("../lib/mixology/mascot-tools");
window.dispatchEvent = () => true;
saveMixMaterial({
  id: "custom",
  name: "test",
  kind: "base",
  content: "blue red blue",
});
const patch = { id: "custom", patchField: "content", patchNew: "$&" };
assert.equal(
  mixToolUpdateMaterial({ ...patch, patchOld: "blue" }).success,
  false,
);
assert.equal(
  mixToolUpdateMaterial({ ...patch, patchOld: "red" }).success,
  true,
);
assert.equal(getMixMaterial("custom").content, "blue $& blue");
console.log("Local material edit passed");
