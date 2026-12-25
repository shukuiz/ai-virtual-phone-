const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
function unit(name, imports = {}) {
  const output = ts.transpileModule(fs.readFileSync('lib/' + name + '.ts','utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
  }).outputText;
  const exports = {};
  new Function('require','exports',output)(id => imports[id],exports);
  return exports;
}
const rules = unit('scene-memory');
const bridge = unit('scene-bridge', {
  './scene-memory':rules,
  './chat-storage':{loadChatSessions:()=>[{id:'s',contactId:'a'}]},
  './chat-offline-storage':{loadChatOfflineTurns:()=>[{createdAt:'3',userContent:'hello',assistantContent:'world'}]},
  './story-storage':{findMainStorySession:()=>({id:'main'}),loadStoryMessages:id=>{
    assert.equal(id,'main');
    return [{role:'user',rawContent:'ask'},{role:'assistant',createdAt:'2',rawContent:'yes<summary>hidden</summary>'}];
  }}
});
const chat = ['0','1'].map(timestamp=>({sourceApp:'chat',sourceDetail:'direct',timestamp,content:'text'+timestamp}));
const events = bridge.bridgeItems('a','offline',{bridgeCounts:{chat:1},bridgePrompt:'custom'},chat);
assert.deepEqual(events.map(e=>e.timestamp),['1','2']);
assert.match(events[0].text,/custom/);
assert.equal(events[1].text,'【正篇剧情】用户：ask\n角色：yes');
assert.deepEqual(bridge.bridgeItems('a','story',{bridgeCounts:{chat:0,offline:0}},chat),[]);
assert.deepEqual(bridge.bridgeItems('a','chat',{shortTermAllowedSources:{story:false}},chat).map(e=>e.timestamp),['3']);
assert.equal(rules.sourceOf({sourceApp:'chat',sourceDetail:'chat_offline',groupSessionId:'x'}),'group_chat');
const stored = [], dates = {a:'0'};
const config = {autoSummarizeEnabled:true,summarizationEventInterval:2,sourceRules:{offline:{interval:1}}};
const summary = unit('memory-summarizer',{
 './scene-memory':rules,'./memory-types':{DEFAULT_SUMMARIZATION_PROMPT:'{{events}}'},
 './memory-storage':{loadMemoryConfig:()=>config,loadMemoryEntries:()=>stored,
 getLastSummarizedTimestamp:id=>dates[id],setLastSummarizedTimestamp:(id,t)=>dates[id]=t,
 saveMemoryEntry:e=>stored.push(e),incrementCoreMemoryCounter:()=>{}},
 './settings-storage':{resolveAuxiliaryApiConfig:()=>({})},
 './short-term-assembler':{loadNativeTimeline:()=>[...chat,{sourceApp:'chat',sourceDetail:'chat_offline',timestamp:'3',content:'off'}],
 filterTimelineByAllowedSources:x=>x,formatTimelineForSummarization:x=>({eventsText:x.map(e=>e.content).join(','),latest:x.at(-1).timestamp})},
 './api-helpers':{simpleLLMCall:async(_,messages)=>({content:messages[0].content})},
 './core-memory-builder':{maybeRunCoreMemoryPipeline:async()=>{}}
});
(async()=>{
 const run=options=>summary.runSummarizationPipeline('a','test',options);
 await Promise.all([run({automatic:true}),run({automatic:true})]);
 assert.deepEqual(stored.map(e=>e.content),['off']);
 assert.equal(dates.a,'0');
 await run({source:'chat'});
 assert.deepEqual(stored.map(e=>e.content),['off','text1']);
 assert.equal(dates['a/chat'],'1');
 assert.equal(dates['a/offline'],'3');
 console.log('Scene bridge and summary tests passed');
})().catch(e=>{console.error(e);process.exitCode=1});
