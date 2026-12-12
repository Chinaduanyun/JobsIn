/* Strict DOM adapter. These selectors require verification against a real read-only sample.
 * No fallback to names, inferred IDs, generic buttons, or unstated receipt status. */
(() => {
  const documentId = crypto.randomUUID();
  const seen = new Set();
  const fail = () => { throw new Error('无法核实当前 BOSS 会话、消息或发送控件；页面可能不受支持。'); };
  const visible = el => el.isConnected && el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility === 'visible';
  const owner = '[data-conversation-id], [data-recruiter-id], [data-chat-active]';
  const owns = (root, node) => {
    if (node.closest(owner) !== root) fail();
    return node;
  };
  const one = (parent, selector, guidance) => {
    const matches = [...parent.querySelectorAll(selector)].filter(visible);
    if (matches.length !== 1) {
      if (guidance) throw new Error(guidance);
      fail();
    }
    return matches[0];
  };
  const value = (input, n) => {
    if (!input || input.length > n || !input.trim()) fail();
    return input;
  };
  const assertPage = () => {
    if (location.origin !== 'https://www.zhipin.com' || location.pathname !== '/web/geek/chat') fail();
  };
  const native = () => globalThis.jobsInBossDOM && document.querySelector('.chat-user .user-list .user-list-content');
  function listRows() {
    assertPage();
    if (native()) return globalThis.jobsInBossDOM.rows();
    const list = one(document, '[data-chat-list]', '当前页面不支持安全同步：无法识别唯一的会话列表。这不代表没有消息，请在 BOSS 查看。');
    const seen = new Set();
    const nodes = [...list.querySelectorAll('[data-chat-row]')].filter(visible);
    if (!nodes.length) throw new Error('未找到能核实身份的可见会话，无法判断列表是否为空。请在 BOSS 查看。');
    if (nodes.length > 100) fail();
    return nodes.map(node => {
      if (node.closest('[data-chat-list]') !== list || node.parentElement?.closest('[data-chat-row]') || node.closest('[data-chat-active]')) fail();
      const d = node.dataset;
      const id = value(d.conversationId, 200);
      if (seen.has(id)) fail();
      seen.add(id);
      return {node, item: {conversation_id: id, recruiter_id: value(d.recruiterId, 200),
        recruiter: value(d.recruiterName, 200), company: (d.companyName || '').slice(0, 200),
        sender: (d.lastSender || '').slice(0, 200), time: (d.lastTime || '').slice(0, 100),
        preview: (d.lastPreview || '').slice(0, 500), anchor: (d.lastMessageId || '').slice(0, 200),
        direction: ['incoming', 'outgoing'].includes(d.lastDirection) ? d.lastDirection : 'unknown',
        unread: d.unread === 'true' ? true : d.unread === 'false' ? false : null}};
    });
  }
  async function open(command) {
    assertPage();
    const {expected, expires_at} = command;
    if (expected.document_id !== documentId || expected.url !== location.href || !(Date.now() < expires_at * 1000)) fail();
    const rows = listRows().filter(({item}) => item.conversation_id === expected.conversation_id && item.recruiter_id === expected.recruiter_id);
    if (rows.length !== 1) throw new Error('无法在可见列表中核实所选会话和招聘者，请重新同步。');
    if (native()) {
      const result = await globalThis.jobsInBossDOM.open(rows[0], expires_at * 1000);
      assertPage();
      if (location.href !== expected.url || Date.now() >= expires_at*1000) fail();
      return {...result.snapshot, document_id:documentId, can_send:result.canSend};
    }
    const {node, item} = rows[0];
    const active = '[data-conversation-id][data-recruiter-id][data-chat-active="true"]';
    const matchesTarget = root => root.dataset.conversationId === expected.conversation_id && root.dataset.recruiterId === expected.recruiter_id;
    const prior = [...document.querySelectorAll(active)].filter(visible);
    if (prior.length > 1) fail();
    const switching = !!prior[0] && !matchesTarget(prior[0]);
    const priorTail = switching ? [...prior[0].querySelectorAll('[data-chat-message], [data-message-id]')].at(-1) : undefined;
    if (!prior[0] || switching) {
      if (!(node instanceof HTMLButtonElement) || node.type !== 'button' || node.disabled || node.getAttribute('aria-disabled') === 'true') fail();
      node.click();
    }
    for (let i = 0; i < 12; i++) {
      if (location.href !== expected.url || !(Date.now() < expires_at * 1000)) fail();
      const roots = [...document.querySelectorAll(active)].filter(visible);
      if (roots.length > 1) fail();
      if (roots.length === 1 && matchesTarget(roots[0])) {
        try {
          const result = read(false, true);
          // A recycled panel may change its identity before replacing the old message DOM.
          if (!switching || (result.tail !== priorTail &&
              (item.anchor ? result.snapshot.anchor === item.anchor : roots[0] !== prior[0]))) return result.snapshot;
        } catch { /* allow the selected panel to finish loading */ }
      } else if (roots.length === 1 && roots[0] !== prior[0]) fail();
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error('无法核实所选会话的最新消息，请在 BOSS 打开该会话并检查。');
  }
  function read(receiptMode = false, readonly = false) {
    assertPage();
    if (native()) {
      const result = globalThis.jobsInBossDOM.read(receiptMode, readonly);
      result.snapshot.document_id = documentId;
      return result;
    }
    const root = one(document, '[data-conversation-id][data-recruiter-id][data-chat-active="true"]',
      '无法核实当前收件人。请在 BOSS 手动选中对应会话；若已选中，当前页面可能不支持核验。');
    if (root.parentElement?.closest(owner)) fail();
    const list = owns(root, one(root, '[data-chat-messages][data-at-latest="true"]'));
    const allNodes = [...list.querySelectorAll('[data-chat-message], [data-message-id]')];
    const nodes = allNodes.slice(-20);
    const ids = new Set();
    const messages = nodes.map((node, index) => {
      owns(root, node);
      const { messageId, direction, sendStatus } = node.dataset;
      value(messageId, 200);
      const verified = direction === 'incoming' || (direction === 'outgoing' &&
        (sendStatus === 'sent' || (receiptMode && index === nodes.length - 1 && sendStatus === 'pending')));
      if (ids.has(messageId) || (!verified && !readonly)) fail();
      ids.add(messageId);
      const text = owns(root, one(node, '[data-message-text]')).textContent;
      if (!text?.trim()) fail();
      const bounded = text.slice(0, 2000).replace(/[\uD800-\uDBFF]$/, '');
      return { id: messageId, direction: verified ? direction : 'unknown', text: bounded, truncated: text.length !== bounded.length };
    });
    if (!messages.length || !visible(nodes.at(-1))) throw new Error('无法核实最新消息，请在 BOSS 查看原会话。');
    return {root, tail: nodes.at(-1), lastStatus: nodes.at(-1).dataset.sendStatus, snapshot: {
      document_id: documentId, url: location.href,
      conversation_id: value(root.dataset.conversationId, 200),
      recruiter_id: value(root.dataset.recruiterId, 200),
      recruiter: value(root.dataset.recruiterName, 200),
      company: readonly && !root.dataset.companyName?.trim() ? '' : value(root.dataset.companyName, 200),
      job_title: readonly && !root.dataset.jobTitle?.trim() ? '' : value(root.dataset.jobTitle, 200),
      anchor: messages.at(-1).id, messages,
      complete: list.dataset.historyComplete === 'true' && allNodes.length <= 20 && !messages.some(m => m.truncated),
    }};
  }
  const matches = (actual, expected) => Object.keys(actual).every(k =>
    JSON.stringify(actual[k]) === JSON.stringify(expected?.[k]));
  const identity = (a, b) => ['document_id', 'url', 'conversation_id', 'recruiter_id', 'recruiter', 'company', 'job_title']
    .every(key => a[key] === b[key]);
  async function send(command) {
    let touched = false;
    try {
      const { attempt_id, text, text_hash, expires_at, preview_expires_at, expected } = command;
      const deadline = Math.min(expires_at, preview_expires_at);
      value(text, 1500);
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      if ([...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('') !== text_hash) fail();
      if (!attempt_id || seen.has(attempt_id)) return { status: 'unknown' };
      const {root, snapshot, native: realPage} = read();
      if (!matches(snapshot, expected) || !Number.isFinite(deadline) || Date.now() >= deadline * 1000) fail();
      if (realPage) {
        const {input,button}=globalThis.jobsInBossDOM.controls(root);
        if (input.textContent.trim() || input.querySelector('img,video,a,[contenteditable="false"]')) fail();
        seen.add(attempt_id);
        input.focus();
        const focused=read();
        if(focused.root!==root || !matches(focused.snapshot,expected) || input.textContent.trim() || !input.isConnected)fail();
        touched=true;
        input.textContent=text;
        input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}));
        await new Promise(resolve=>setTimeout(resolve,120));
        const after=read();
        const controls=globalThis.jobsInBossDOM.controls(after.root);
        if(after.root!==root || !matches(after.snapshot,expected) || controls.input!==input || controls.button!==button ||
            input.textContent!==text || button.disabled || button.classList.contains('disabled') ||
            button.getAttribute('aria-disabled')==='true' || Date.now()>=deadline*1000)fail();
        button.click();
      } else {
      const input = owns(root, one(root, 'textarea[data-chat-composer]'));
      const button = owns(root, one(root, 'button[type="button"][data-chat-send]'));
      if (input.value || input.disabled || input.readOnly || button.getAttribute('aria-disabled') === 'true') fail();
      seen.add(attempt_id);
      touched = true;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      // A framework input listener can synchronously replace the active chat or composer.
      const after = read();
      if (after.root !== root || !matches(after.snapshot, expected) || Date.now() >= deadline * 1000 ||
          owns(root, one(root, 'textarea[data-chat-composer]')) !== input || input.disabled || input.readOnly || input.value !== text ||
          owns(root, one(root, 'button[type="button"][data-chat-send]')) !== button || button.disabled ||
          button.getAttribute('aria-disabled') === 'true') fail();
      button.click();
      }
      let pendingId;
      for (let i = 0; i < 20; i++) {
        await new Promise(resolve => setTimeout(resolve, 250));
        const next = read(true);
        if (next.root !== root || !identity(next.snapshot, snapshot)) break;
        const messages = next.snapshot.messages;
        const pivot = messages.findIndex(m => m.id === snapshot.anchor);
        if (pivot < 0) break;
        const before = messages.slice(0, pivot + 1);
        if (JSON.stringify(before) !== JSON.stringify(snapshot.messages.slice(-before.length))) break;
        if (pivot === messages.length - 1) {
          if (pendingId) break;
          continue;
        }
        const receipt = messages[pivot + 1];
        if (pivot === messages.length - 2 && receipt.direction === 'outgoing' && !receipt.truncated &&
            receipt.text === text && !snapshot.messages.some(m => m.id === receipt.id) &&
            (!pendingId || pendingId === receipt.id)) {
          if (next.lastStatus === 'pending') { pendingId = receipt.id; continue; }
          return { status: 'sent', receipt, attempt_id, conversation_id: snapshot.conversation_id,
            recruiter_id: snapshot.recruiter_id, previous_anchor: snapshot.anchor };
        }
        break;
      }
      return { status: 'unknown' };
    } catch (error) {
      return touched ? {status: 'unknown'} : {status: 'failed', error: error.message};
    }
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.tab || window.top !== window) return;
    if (message.action === 'bound_chat_job_entry') {
      if (location.href !== message.url || location.origin !== 'https://www.zhipin.com' ||
          !/^\/job_detail\/[\w~-]+\.html$/.test(location.pathname)) return;
      const buttons = [...document.querySelectorAll('a.btn-startchat, button.btn-startchat, .btn-startchat-wrap a')].filter(visible);
      const button = buttons.length === 1 ? buttons[0] : null;
      const label = button?.innerText.trim();
      const disabled = button?.matches(':disabled,.disabled,[aria-disabled="true"]');
      const state = disabled ? 'unavailable' : label === '立即沟通' ? 'first' : label === '继续沟通' ? 'existing' : 'unclear';
      reply({success:true,data:{state}});
      return;
    }
    if (message.action === 'bound_chat_structure') {
      // Fixed read-only inventory. Never return text, URLs, attribute values or input contents.
      const shapes = new Map();
      for (const el of Array.from(document.querySelectorAll('body *')).slice(0, 10000)) {
        const classes = Array.from(el.classList).filter(c => /^[a-z][a-z-]{1,48}$/i.test(c));
        if (!classes.some(c => /chat|geek|friend|contact|message|bubble|conversation|send|input|unread|user-list|user-item/i.test(c))) continue;
        const attrs = el.getAttributeNames().filter(n => /^(?:data-[a-z][a-z-]{0,40}|contenteditable|role|disabled)$/.test(n)).slice(0, 12);
        const key = `${el.localName}.${classes.slice(0, 5).join('.')}[${attrs.join(',')}]`;
        if (shapes.has(key) || shapes.size < 180) shapes.set(key, (shapes.get(key) || 0) + 1);
      }
      const panel = document.querySelector('.chat-conversation');
      const selected = document.querySelector('.friend-content.selected');
      const describe = root => root ? [root,...root.querySelectorAll('*')].filter(el=>!el.closest('.chat-record,.chat-editor,.chat-recommend-position')).slice(0,90).map(el=>({tag:el.localName,classes:[...el.classList].filter(c=>/^[a-z-]{2,40}$/i.test(c)).slice(0,4),attrs:el.getAttributeNames().filter(a=>/^(id|href|title|data-[a-z-]+)$/.test(a)).slice(0,8)})) : [];
      reply({success:true,data:{selected:describe(selected),panel:describe(panel),listMarkers:document.querySelectorAll('[data-chat-list]').length,rowMarkers:document.querySelectorAll('[data-chat-row]').length,frames:document.querySelectorAll('iframe').length,shapes:Object.fromEntries(shapes)}});
      return;
    }
    if (message.action === 'bound_chat_visible') {
      try {
        assertPage();
        // Real BOSS markup observed on Mlinux. These visible snippets are NOT identities.
        const root = one(document, '.chat-user .user-list .user-list-content', '没有读到会话列表，请在 BOSS 确认页面已加载。');
        const snippets = [...root.querySelectorAll('.friend-content')].filter(visible)
          .slice(0,100).map(node => (node.innerText || '').trim().slice(0,500)).filter(Boolean);
        if (!snippets.length) throw new Error('暂时无法读取列表，请在 BOSS 核对。');
        reply({success:true,data:{snippets}});
      } catch (error) { reply({success:false,error:error.message}); }
      return;
    }
    if (message.action === 'bound_chat_inbox_list') {
      try { reply({success: true, data: {document_id: documentId, url: location.href, items: listRows().map(({item}) => item)}}); }
      catch (error) { reply({success: false, error: error.message}); }
    }
    if (message.action === 'bound_chat_inbox_open') {
      open(message.command).then(data => reply({success: true, data}), error => reply({success: false, error: error.message}));
      return true;
    }
    if (message.action === 'bound_chat_snapshot') {
      try { reply({ success: true, data: read(false, message.command?.readonly === true).snapshot }); }
      catch (error) { reply({ success: false, error: error.message }); }
    }
    if (message.action === 'bound_chat_send') {
      send(message.command).then(data => reply({ success: true, data }));
      return true;
    }
  });
})();
