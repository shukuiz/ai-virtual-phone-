// Run with Node 22.18+ (native TypeScript stripping).
import assert from "node:assert/strict";
import { shouldShowUpdate, updateSeenKey } from "../lib/update-announcement-state.ts";

const device = new Map();
const read = key => device.get(key) ?? null;
const acknowledge = id => device.set(updateSeenKey(id),"acknowledged");
assert(!shouldShowUpdate(undefined,read));
const first="2026-12-24-01", second="2026-12-25-01", sameDay="2026-12-25-02";
assert(shouldShowUpdate(first,read));
acknowledge(first);
assert(!shouldShowUpdate(first,read));
assert(shouldShowUpdate(second,read));
acknowledge(second);
assert(!shouldShowUpdate(second,read));
assert(!shouldShowUpdate(first,read)); // rollback
assert(shouldShowUpdate(sameDay,read)); // second release on the same day
assert(shouldShowUpdate(second,()=>null)); // new device
assert(!shouldShowUpdate(second,key=>new Map([...device]).get(key)??null)); // reloaded store
console.log("首次进入、同版本、更新、回滚及新设备公告确认状态测试通过");
