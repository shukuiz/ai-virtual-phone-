// Run from repository root. Simulate persistence without a browser.
const assert = require("node:assert/strict");
const ts = require("typescript");
const fs = require("fs");
const Module = require("module");
const data = new Map();
const load = Module._load;
Module._load = function (id, ...args) {
    if (id.endsWith("/kv-db")) return {
        kvGet: key => data.get(key), kvSet: (key, value) => data.set(key, value),
        kvRemove: key => data.delete(key), registerKvMigration: () => {}, registerDynamicPrefix: () => {},
    };
    return load.call(this, id.startsWith("@/") ? process.cwd() + id.slice(1) : id, ...args);
};
require.extensions[".ts"] = (mod, path) => {
    mod._compile(ts.transpileModule(fs.readFileSync(path, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText, path);
};
const { saveMixMaterial, resolveMixRecipeMaterials, isMixBookAutoAttached } = require("../lib/mixology/storage");
const character = { id: "char", name: "Character", kind: "character", bookExtras: ["extra"], bookExcluded: ["excluded"] };
const row = (id, owner, enabled = true) => ({ id, name: id, kind: "flavor", content: id, book: { owner, enabled } });
const rows = [
    row("own", "char"), row("extra", null), row("excluded", "char"),
    row("shared", null), row("other", "other"), row("disabled", null, false),
    { id: "style", kind: "flavor", name: "style", content: "style" },
];
[character, ...rows].forEach(saveMixMaterial);
assert.equal(isMixBookAutoAttached(rows[0], character), true);
assert.equal(isMixBookAutoAttached(rows[1], character), true);
assert.equal(isMixBookAutoAttached(rows[2], character), false);
const trigger = { type: "keyword", words: ["hello"], within: 2 };
const slots = {
    character: [{ materialId: "char" }],
    flavor: ["style", "own", "shared", "other", "disabled"].map(materialId => ({ materialId, when: trigger })),
};
const result = resolveMixRecipeMaterials({ slots });
assert.deepEqual(result.materials.flavor.map(m => m.id), ["style", "own", "shared", "other", "extra"]);
assert.deepEqual(result.entries.flavor.find(e => e.material.id === "shared").entry.when, trigger);
assert.deepEqual(resolveMixRecipeMaterials({ slots: { character: slots.character } }).materials.flavor.map(m => m.id), ["own", "extra"]);
console.log("Worldbook auto-attachment, explicit selection, disabled rows, deduplication, and conditions passed.");
