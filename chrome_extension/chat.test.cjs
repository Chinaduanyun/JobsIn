const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { webcrypto, createHash } = require('node:crypto');
const vm = require('node:vm');
const source = readFileSync(`${__dirname}/chat.js`, 'utf8');

function fixture(change = '') {
  let clickCount = 0, listener, polls = 0;
  const nested = {};
  const incoming = {dataset: {messageId: 'm1', direction: 'incoming'},
    querySelectorAll: () => [visible({textContent: 'hello'})]};
  const messages = [visible(incoming)];
  const list = visible({dataset: {}, querySelectorAll: () => messages});
  function visible(el) { return Object.assign(el, {isConnected: true, getClientRects: () => [1], closest: () => root}); }
  class Input {
    get value() { return this.text || ''; }
    set value(v) { this.text = v; }
    dispatchEvent() { if (change === 'navigation') root.dataset.conversationId = 'other'; }
  }
  const input = visible(new Input());
  const button = visible({getAttribute: () => null, click() {
    clickCount++;
    if (change === 'no receipt') return;
    messages.push(visible({dataset: {messageId: 'm2', direction: 'outgoing', sendStatus: change.startsWith('pending') ? 'pending' : 'sent'},
      querySelectorAll: () => [visible({textContent: input.value})]}));
  }});
  const root = visible({dataset: {conversationId: 'chat1', recruiterId: 'hr1', recruiterName: 'HR', companyName: 'Co', jobTitle: 'Dev'},
    querySelectorAll: s => s.startsWith('[data-chat-message],') ? messages : [s.startsWith('[data-chat-messages') ? list : s.startsWith('textarea') ? input : button]});
  if (change === 'nested') { input.closest = () => nested; button.closest = () => nested; }
  let selected = 0;
  const selectList = visible({querySelectorAll: () => rows});
  class Row {
    type = 'button';
    getAttribute() { return null; }
    click() {
      selected++;
      root.dataset.conversationId = this.dataset.conversationId;
      root.dataset.recruiterId = this.dataset.recruiterId;
      if (change !== 'recycled stale panel') {
        messages[0] = visible({...incoming, dataset: {...incoming.dataset, direction: this.dataset.lastDirection}});
      }
    }
  }
  const rows = ['chat1', 'chat2'].map((id, i) => Object.assign(visible(new Row()), {
    closest: s => s === '[data-chat-list]' ? selectList : null,
    dataset: {conversationId: id, recruiterId: `hr${i+1}`, recruiterName: 'HR', lastMessageId: 'm1',
      lastDirection: i ? '?' : 'incoming', unread: i ? undefined : 'false'},
  }));
  const window = {}; window.top = window;
  vm.runInNewContext(source, {window, crypto: webcrypto, TextEncoder, Event,
    location: new URL('https://www.zhipin.com/web/geek/chat'), HTMLTextAreaElement: Input, HTMLButtonElement: Row,
    getComputedStyle: () => ({visibility: 'visible'}), setTimeout: fn => queueMicrotask(() => {
      if (++polls === 2 && change === 'pending then sent') messages.at(-1).dataset.sendStatus = 'sent';
      fn();
    }),
    document: {querySelectorAll: s => change === 'no markers' ? [] : s === '[data-chat-list]' ? [selectList] : [root]}, chrome: {runtime: {id: 'ext', onMessage: {addListener(fn) {listener = fn;}}}}});
  function invoke(action, command) {
    return new Promise(reply => listener({action, command}, {id: 'ext'}, reply));
  }
  return {invoke, root, messages, rows, selected: () => selected, clicks: () => clickCount};
}

async function send(f, mutate = () => {}) {
  const snapshot = (await f.invoke('bound_chat_snapshot')).data;
  const command = {attempt_id: 'one', expected: snapshot, expires_at: Date.now()/1000 + 10,
    preview_expires_at: Date.now()/1000 + 20, text: 'reply', text_hash: createHash('sha256').update('reply').digest('hex')};
  mutate(command);
  return (await f.invoke('bound_chat_send', command)).data;
}

test('only a positive outgoing receipt is accepted, repeated attempt never clicks', async () => {
  const f = fixture();
  const result = await send(f);
  assert.equal(result.status, 'sent');
  assert.equal(result.receipt.id, 'm2');
  assert.equal((await send(f)).status, 'unknown');
  assert.equal(f.clicks(), 1);
});

for (const change of ['navigation', 'no receipt', 'pending']) {
  test(`${change} is uncertain`, async () => {
    const f = fixture(change);
    assert.equal((await send(f)).status, 'unknown');
    assert.equal(f.clicks(), change === 'navigation' ? 0 : 1);
  });
}

test('pending receipt becomes sent only after explicit status', async () => {
  const f = fixture('pending then sent');
  assert.equal((await send(f)).status, 'sent');
  assert.equal(f.clicks(), 1);
});

test('nested inactive conversation controls are rejected before click', async () => {
  const f = fixture('nested');
  assert.equal((await send(f)).status, 'failed');
  assert.equal(f.clicks(), 0);
});

test('wrong receiver, anchor, text hash or expiry blocks before click', async () => {
  for (const mutate of [c => {c.expected.recruiter_id = 'other';}, c => {c.expected.anchor = 'other';},
    c => {c.text = 'changed';}, c => {c.preview_expires_at = 0;}]) {
    const f = fixture();
    assert.equal((await send(f, mutate)).status, 'failed');
    assert.equal(f.clicks(), 0);
  }
});

test('background rejects ambiguous tabs and tab identity or navigation changes', async () => {
  const background = readFileSync(`${__dirname}/background.js`, 'utf8');
  const source = background.slice(background.indexOf('async function handleBoundChat('), background.indexOf('// ── 确保采集标签页存在'));
  const tab = {id: 4, url: 'https://www.zhipin.com/web/geek/chat', status: 'complete'};
  let tabs = [tab, {...tab, id: 5}], after = tab, calls = 0;
  const context = vm.createContext({chrome: {tabs: {query: async () => tabs, get: async () => after}},
    sendToContent: async () => { calls++; return {success: true, data: {conversation_id: 'chat'}}; }});
  vm.runInContext(source, context);
  const cmd = {type: 'bound_chat_send', expected: {tab_id: 4, url: tab.url}};
  assert.equal((await context.handleBoundChat(cmd)).data.status, 'failed');
  tabs = [{...tab, id: 9}];
  assert.equal((await context.handleBoundChat(cmd)).data.status, 'failed');
  assert.equal(calls, 0);
  tabs = [tab];
  after = {...tab, pendingUrl: 'https://www.zhipin.com/'};
  assert.equal((await context.handleBoundChat(cmd)).success, false);
  assert.equal(calls, 1);
});

test('readonly list finds unvisited contacts and open selects only matching stable IDs', async () => {
  const f = fixture();
  const {data} = await f.invoke('bound_chat_inbox_list');
  assert.deepEqual(Array.from(data.items, i => [i.conversation_id, i.unread, i.direction]),
    [['chat1', false, 'incoming'], ['chat2', null, 'unknown']]);
  assert.equal(f.selected(), 0);
  const expected = {document_id: data.document_id, url: data.url, conversation_id: 'chat2', recruiter_id: 'hr2'};
  const open = overrides => f.invoke('bound_chat_inbox_open', {expires_at: Date.now()/1000 + 5, expected: {...expected, ...overrides}});
  assert.equal((await open({recruiter_id: 'hr1'})).success, false);
  assert.equal((await open({document_id: 'not this document'})).success, false);
  assert.equal(f.selected(), 0);
  const snap = (await open({})).data;
  assert.equal(snap.conversation_id, 'chat2');
  assert.equal(snap.messages[0].direction, 'unknown');
  assert.equal((await f.invoke('bound_chat_snapshot')).success, false);
  assert.equal(f.selected(), 1);
  f.rows[0].dataset.conversationId = 'chat2';
  assert.equal((await open({})).success, false);
  assert.equal(f.clicks(), 0);
});

test('recycled panel identity cannot authorize the prior contact message DOM', async () => {
  const f = fixture('recycled stale panel');
  const {data} = await f.invoke('bound_chat_inbox_list');
  const opened = await f.invoke('bound_chat_inbox_open', {expires_at: Date.now()/1000 + 5,
    expected: {document_id: data.document_id, url: data.url, conversation_id: 'chat2', recruiter_id: 'hr2'}});
  assert.equal(opened.success, false);
  assert.equal(f.clicks(), 0);
});

test('missing markers distinguish unsupported list, unverified selection and missing rows without clicks', async () => {
  const unsupported = fixture('no markers');
  assert.match((await unsupported.invoke('bound_chat_inbox_list')).error, /不支持安全同步/);
  assert.match((await unsupported.invoke('bound_chat_snapshot')).error, /手动选中/);
  const empty = fixture();
  empty.rows.length = 0;
  assert.match((await empty.invoke('bound_chat_inbox_list')).error, /无法判断列表是否为空/);
  for (const f of [unsupported, empty]) assert.equal(f.selected() + f.clicks(), 0);
});

test('no anchor means no snapshot', async () => {
  const f = fixture();
  f.messages.length = 0;
  assert.equal((await f.invoke('bound_chat_snapshot')).success, false);
});
