const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const source = readFileSync(`${__dirname}/background.js`,'utf8');
const url = 'https://www.zhipin.com/web/geek/chat';
function browser(tabs) {
  const calls = [];
  const chrome = {tabs: {
    query:async()=>tabs,
    create:async options=>{calls.push(['create',options.url,options.active]);const tab={...options,id:2,status:'complete'};tabs.push(tab);return tab},
    get:async id=>tabs.find(t=>t.id===id),
    update:async id=>calls.push(['activate',id]),
  },windows:{update:async id=>calls.push(['focus',id])}};
  const ensure = vm.runInNewContext(source.slice(source.indexOf('const CHAT_URL ='),source.indexOf('async function handleBoundChat'))+';ensureChatPage',{chrome,setTimeout});
  return {calls,run:(focus=false)=>ensure({focus,expires_at:Date.now()/1000+12})};
}
test('missing chat opens once, next entry reuses tab without stealing focus', async()=>{
  const b=browser([{id:3,url:url+'ty'}]);
  assert.equal((await b.run()).data.state,'opened');
  assert.equal((await b.run()).data.state,'reused');
  assert.deepEqual(b.calls,[['create',url,false]]);
});
test('explicit foreground action focuses one existing chat without navigation',async()=>{
  const b=browser([{id:7,url:url+'?from=test',windowId:3,status:'complete'}]);
  await b.run(true);assert.deepEqual(b.calls,[['activate',7],['focus',3]]);
});
test('ambiguous or pending second tab is never closed, focused or duplicated',async()=>{
  const b=browser([{url},{pendingUrl:url}]);assert.equal((await b.run(true)).success,false);assert.deepEqual(b.calls,[]);
});
