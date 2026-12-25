// Validates the shared announcement data and generates the Markdown mirror.
// Run: node scripts/check-update-announcements.mjs --write
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const dataPath = new URL("data/update-announcements.json", root);
const logPath = new URL("CHANGELOG.md", root);
const releases = JSON.parse(readFileSync(dataPath, "utf8"));
const nonempty = value => typeof value === "string" && !!value.trim() && !/[\r\n]/.test(value);
assert(Array.isArray(releases) && releases.length>0,"至少保留一份更新公告");
const ids = new Set();
let previous;
let markdown = "# Float 更新日记\n\n由 `data/update-announcements.json` 生成。应用中的公告和历史记录使用同一份内容。\n\n";
for (const r of releases) {
    assert(typeof r.date==="string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && new Date(r.date).toISOString().slice(0,10)===r.date,"日期必须有效");
    assert(typeof r.id==="string" && new RegExp("^"+r.date+"-\\d{2,}$").test(r.id),"公告 ID 必须使用 YYYY-MM-DD-NN");
    assert(!ids.has(r.id),"公告 ID 重复："+r.id);
    assert(!previous || r.date<previous.date || (r.date===previous.date && Number(r.id.slice(11))<Number(previous.id.slice(11))),"最新公告应放在数组最前面");
    ids.add(r.id);
    previous=r;
    assert(nonempty(r.title) && nonempty(r.face),"标题和颜文字不可为空");
    assert(Array.isArray(r.items) && r.items.length>0,"至少写一条用户可感知的更新");
    const itemTitles=new Set();
    markdown += "## "+r.date+" · "+r.id.slice(11)+"\n\n**"+r.title+"** "+r.face+"\n\n";
    for (const i of r.items) {
        assert(nonempty(i.title) && nonempty(i.body),"每项更新都要有标题和正文");
        assert(!itemTitles.has(i.title),"同一公告内标题应唯一");
        itemTitles.add(i.title);
        assert(i.entry===undefined || nonempty(i.entry),"入口须为非空字符串");
        markdown += "- **"+i.title+"** — "+i.body+(i.entry?"（"+i.entry+"）":"")+"\n";
    }
    assert(r.note===undefined || nonempty(r.note),"note 须为非空字符串");
    if (r.note) markdown += "\n"+r.note+"\n";
    markdown += "\n";
}
if (process.argv.includes("--write")) writeFileSync(logPath,markdown,"utf8");
assert.equal(readFileSync(logPath,"utf8"),markdown,"更新日志未同步，请执行 node scripts/check-update-announcements.mjs --write");
console.log("更新公告校验通过："+ids.size+" 条");
