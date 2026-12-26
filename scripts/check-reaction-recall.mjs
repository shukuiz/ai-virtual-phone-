import assert from "node:assert/strict";
import { recall, defaults } from "../lib/reaction-recall.ts";
import groups from "../data/kaomoji.json" with { type: "json" };
const items = Array.from({ length: 5000 }, (_, i) => ({ owner: "角色" + (i % 6), name: "委屈" + i }));
for (const budget of [0, 60, 300, 1000]) {
    const result = recall("今天好委屈", "", items, groups, { ...defaults, budget });
    assert(Buffer.byteLength(result) <= budget);
    assert((result.match(/委屈/g) || []).length <= 5);
    assert((result.split("可选颜文字：")[1]?.split(" ").length || 0) <= 5);
    if (budget >= 300) assert(result.includes("委屈") && result.includes("颜文字"));
}
assert.equal(recall("今天天气如何", "", items, groups), "");
assert.equal(recall("今天好委屈", "", items, groups, { stickers: 0, faces: 0, budget: 300 }), "");
assert(!recall("委屈", "委屈0", items, groups).includes("委屈0"));
console.log("Passed", items.length, Object.values(groups).flat().length);
import JSZip from "jszip";
import { readFiles } from "../components/chat/reaction-import.ts";
const z = new JSZip();
z.file("猫猫/开心.gif", "GIF89a");
z.file("test.txt", "ignore");
const result = await readFiles([
    new File([await z.generateAsync({ type: "uint8array" })], "test.zip"),
    new File(["抱抱 https://example.com/a.png"], "test.txt"),
    new File(['{"哭泣":"https://example.com/b.gif"}'], "test.json"),
]);
assert.deepEqual(
    result.map((x) => x.name),
    ["开心", "抱抱", "哭泣"],
);
assert.equal(result[0].group, "猫猫");
