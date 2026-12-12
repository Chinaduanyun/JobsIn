import {useState} from 'react'
import {ArrowLeft, Clipboard, ExternalLink, MessageSquareText, Search} from 'lucide-react'
import {chatURL, request} from '@/lib/inbox'

// A visible block is not a conversation ID. Never use its text to address a send.
export default function BossSummaries({rows,connected,locked,onDirty}:{rows:string[];connected:boolean;locked:boolean;onDirty:(value:boolean)=>void}) {
  const [query,setQuery]=useState('')
  const [index,setIndex]=useState<number>()
  const [drafts,setDrafts]=useState<Record<number,string>>({})
  const [notice,setNotice]=useState('')
  const [opening,setOpening]=useState(false)
  const match=rows.map((body,id)=>({body,id})).filter(r=>r.body.toLowerCase().includes(query.trim().toLowerCase()))
  const current=index===undefined?'':rows[index]
  const draft=index===undefined?'':drafts[index]||''
  async function reply(){
    setOpening(true);setNotice('')
    try {
      if(draft.trim()){
        try {await navigator.clipboard.writeText(draft)}
        catch {setNotice('没有复制成功。请选中草稿手动复制，再打开 BOSS。');return}
      }
      try {
        await request('/inbox/chat-page',{focus:true})
        setNotice(draft.trim()?'草稿已复制，尚未发送。':'已打开 BOSS 聊天页。')
      } catch {setNotice(draft.trim()?'已复制，请切换到 Chrome 的 BOSS 聊天页。':'请在 Chrome 中打开 BOSS 聊天页。')}
    } finally {setOpening(false)}
  }
  return <div className={'mail-layout mail-summaries'+(current?' reading':'')}>
    <aside className="mail-index" aria-label="BOSS 消息摘要">
      <div className="mail-index-tools">
        <label><Search size={16}/><input type="search" aria-label="搜索消息摘要" placeholder="搜索消息内容" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <h3>最近消息 <small>{match.length}</small></h3>
      </div>
      <div className="mail-rows">{match.map(({id,body})=><button key={id} type="button" className="mail-row" aria-pressed={index===id} disabled={locked||opening} onClick={()=>{setIndex(id);setNotice('')}}>
        <span className="mail-avatar"><MessageSquareText size={19}/></span><span className="summary-lines">{body}{drafts[id]?.trim()&&<small>草稿</small>}</span>
      </button>)}{!match.length&&<p className="mail-index-empty">没有找到相关消息</p>}</div>
    </aside>
    <div className="mail-reader">
      {index!==undefined&&current?<section className="mail-conversation">
        <button className="mail-back" onClick={()=>setIndex(undefined)}><ArrowLeft size={15}/>返回消息</button>
        <header><h2>消息摘要</h2></header>
        <div className="mail-transcript"><p className="summary-lines">{current}</p></div>
        <div className="mail-composer">
          <label>回复草稿<textarea rows={4} maxLength={1500} placeholder="在这里写好回复…" value={draft} disabled={opening||locked} onChange={e=>{const next={...drafts,[index]:e.target.value};onDirty(Object.values(next).some(s=>s.trim()));setDrafts(next);setNotice('')}}/></label>
          <p>这里只能读取列表文字。请到 BOSS 选择对应联系人，核对后发送。</p>
          {connected?<button className="primary-button" disabled={opening||locked} onClick={()=>void reply()}>{draft.trim()?<Clipboard size={16}/>:<ExternalLink size={16}/>}{draft.trim()?'复制草稿并打开 BOSS':'去 BOSS 回复'}</button>:<a href={chatURL} className="text-link" target="_blank" rel="noreferrer">打开 BOSS 聊天页 ↗</a>}
          {notice&&<p role="status">{notice}</p>}
        </div>
      </section>:<div className="mail-empty"><span><MessageSquareText size={32}/></span><h2>选择一条消息</h2><p>查看摘要、写好回复，再到 BOSS 发送。</p></div>}
    </div>
  </div>
}
