// Visible web UI only. Never infer an address from a name, list position or message text.
(() => {
  const localRows = new WeakMap();
  const visible = el => el.isConnected && el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
  const all = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  function unique(root, selector) {
    const found = all(root, selector);
    if (found.length !== 1) throw Error('聊天页面已变化，请重新同步消息。');
    return found[0];
  }
  const text = el => (el?.innerText || '').trim();
  const bounded = (s, n) => s.slice(0, n).replace(/[\uD800-\uDBFF]$/, '');
  function field(root, selector) {
    const values = [...new Set(all(root,selector).map(text).filter(Boolean))];
    return values.length === 1 && values[0].length <= 200 ? values[0] : '';
  }
  function address(root) {
    const ids = new Set();
    for (const el of [root,...all(root,'[data-boss-id], [data-recruiter-id], a[href*="/boss_detail/"]')]) {
      if (el.closest('.message-item,.chat-recommend-position,.chat-editor')) continue;
      for (const key of ['bossId','recruiterId']) {
        const id=el.dataset[key];
        if (id && /^[a-zA-Z0-9_~-]{1,160}$/.test(id)) ids.add(id);
      }
      if (el.tagName==='A' && el.origin===location.origin) {
        const match=el.pathname.match(/^\/boss_detail\/([a-zA-Z0-9_~-]{1,160})\.html$/);
        if(match)ids.add(match[1]);
      }
    }
    return ids.size===1 ? [...ids][0] : '';
  }
  function rows() {
    const list=unique(document,'.chat-user .user-list .user-list-content');
    const nodes=all(list,'.friend-content');
    if (!nodes.length || nodes.length>100) throw Error('无法读取会话列表。请等待 BOSS 聊天页加载后再同步。');
    const ids=new Set();
    return nodes.map(node=>{
      const wrapper=node.closest('.friend-content-warp');
      const scope=wrapper && all(wrapper,'.friend-content').length===1 ? wrapper : node;
      const id=address(scope);
      const name=field(node,'.title-box .name-box .name-text, .friend-name, .boss-name, .name, [data-recruiter-name]');
      const company=field(node,'.company-name, .company');
      const preview=field(node,'.last-msg .last-msg-text');
      const lines=text(node).split(/\n+/).map(s=>s.trim()).filter(Boolean);
      const label=name || 'BOSS 联系人';
      const signature=JSON.stringify([label,company, name ? '' : lines.slice(0,3)]);
      if (!localRows.has(node) || localRows.get(node).signature!==signature) localRows.set(node,{signature,key:crypto.randomUUID()});
      const key=id ? 'boss:'+id : 'panel:'+localRows.get(node).key;
      if(ids.has(key))throw Error('有多个会话指向同一联系人，请在 BOSS 核对。');
      ids.add(key);
      return {node,id,name,company,item:{conversation_id:key,recruiter_id:key,recruiter:label,company,
        sender:'',time:field(node,'.time, time').slice(0,100),preview:bounded(preview || lines.filter(s=>s!==label&&s!==company).join(' · '),500),
        direction:'unknown',unread:null,anchor:''}};
    });
  }
  const selected = row => row.node.classList.contains('selected');
  function read(receiptMode=false, readonly=false) {
    const active=rows().filter(selected);
    if(active.length!==1)throw Error('请先选择一位招聘者。');
    const row=active[0];
    const root=unique(document,'.chat-conversation');
    const list=unique(root,'.chat-record');
    const panelId=address(root);
    if(row.id && panelId && row.id!==panelId)throw Error('正在切换会话，请稍后重试。');
    const position=all(root,'.chat-position-content');
    const title=position.length===1 ? field(position[0],'.job-name,.position-name,.job-title,a[href*="/job_detail/"]') : '';
    const panelName=field(root,'.top-info-content .base-info .name-content .name-text,.chat-header .name,.chat-header .boss-name,.chat-user-info .name,.boss-info .name');
    const panelCompany=field(root,'.chat-header .company-name,.chat-position-content .company-name,.chat-user-info .company-name');
    if((panelName && row.name && panelName!==row.name)||(panelCompany && row.company && panelCompany!==row.company))throw Error('聊天窗口与所选联系人不一致，请重新读取。');
    const recruiter=panelName||row.name||row.item.recruiter;
    const company=panelCompany||row.company;
    const canSend=!!(row.id && panelId===row.id && (row.name||panelName) && company && title);
    if(!readonly && !canSend)throw Error('无法在列表和聊天窗口同时确认这位招聘者，请到 BOSS 发送。');
    const nodes=all(list,'li.message-item');
    if (!readonly && [list,...all(list,'.chat-message')].some(el=>
        el.scrollHeight>el.clientHeight+6 && el.scrollHeight-el.scrollTop-el.clientHeight>6)) {
      throw Error('请先在 BOSS 滚动到最新一条消息，再重新核对。');
    }
    const tail=nodes.at(-1);
    if(!tail || !tail.dataset.mid)throw Error('还没有可读取的聊天记录，请等消息加载后重试。');
    const seen=new Set();
    const messages=nodes.slice(-20).map(node=>{
      const id=node.dataset.mid;
      if(!id || id.length>200 || seen.has(id))throw Error('消息编号不完整，请重新读取。');
      seen.add(id);
      const mine=node.classList.contains('item-myself'), other=node.classList.contains('item-friend');
      const direction=mine===other?'unknown':mine?'outgoing':'incoming';
      const bodies=all(node,'.message-content');
      const copy=(bodies.length===1?bodies[0]:node).cloneNode(true);
      copy.querySelectorAll('.message-status, .message-card-buttons, button, .message-time, time, script, style').forEach(el=>el.remove());
      copy.querySelectorAll('br').forEach(el=>el.replaceWith('\n'));
      const raw=(copy.textContent||'').trim();
      const content=bounded(raw||'［非文字消息，请查看 BOSS］',2000);
      return {id,direction,text:content,truncated:!raw||content!==raw};
    });
    const status=all(tail,'.message-status');
    const delivered=status.length===1 && !status[0].matches('.status-failed,.status-error,.status-sending') &&
      (status[0].classList.contains('status-read') || status[0].classList.contains('status-delivery'));
    return {native:true,root,tail,canSend,lastStatus:delivered?'sent':'pending',snapshot:{
      url:location.href,conversation_id:row.item.conversation_id,recruiter_id:row.item.recruiter_id,recruiter,
      company,job_title:title,anchor:messages.at(-1).id,messages,complete:false,
    }};
  }
  async function open(row,deadline) {
    const prior=all(document,'.chat-conversation .chat-record li.message-item').at(-1)?.dataset.mid;
    const switching=!selected(row);
    if(switching){
      if(row.node.closest('a,button,[role="button"]') || row.node.getAttribute('aria-disabled')==='true')throw Error('请选择 BOSS 中的对应会话。');
      row.node.click();
    }
    let stable='';
    for(let i=0;i<20 && Date.now()<deadline;i++){
      await new Promise(resolve=>setTimeout(resolve,180));
      if(!row.node.isConnected || !selected(row))continue;
      let result;
      try{result=read(false,true)}catch{continue}
      const s=result.snapshot;
      if(s.conversation_id!==row.item.conversation_id || (switching&&s.anchor===prior))continue;
      const key=JSON.stringify(s);
      if(stable===key)return result;
      stable=key;
    }
    throw Error('会话还未加载完成。请在 BOSS 选中对应联系人再同步。');
  }
  function controls(root){
    const editor=unique(root,'.chat-im.chat-editor');
    const input=unique(editor,'.chat-input[contenteditable="true"]');
    const button=unique(editor,'button.btn-send');
    if(!input.isContentEditable || button.type==='submit'&&button.form)throw Error('不能确认发送控件。');
    return {input,button};
  }
  globalThis.jobsInBossDOM={rows,read,open,controls};
})();
