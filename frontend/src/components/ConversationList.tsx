import {useState} from 'react'
import {Search,Mail,CornerUpLeft} from 'lucide-react'
import type {Item} from '@/lib/inbox'

export default function ConversationList({items,selected,locked,select,snippets}:{
  items:Item[]; selected?:string; locked:boolean; select:(item:Item)=>void; snippets:string[]
}) {
  const [query,setQuery]=useState('')
  const [filter,setFilter]=useState('全部')
  const match=(s:string)=>s.toLowerCase().includes(query.trim().toLowerCase())
  const rows=items.filter(row=>match([row.recruiter,row.company,row.preview].join(' ')))
  const choices=[{name:'全部',rows},{name:'待回复',rows:rows.filter(r=>r.pending_reply===true)},
    {name:'未读',rows:rows.filter(r=>r.unread===true)}]
  const visible=choices.find(c=>c.name===filter)!.rows
  const loose=filter==='全部'?snippets.filter(match):[]
  return <aside className="mail-index" aria-label="会话列表">
    <div className="mail-index-tools">
      <label><Search size={16}/><input type="search" aria-label="搜索会话" placeholder="搜索联系人、公司或消息" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <div role="group" aria-label="筛选会话">{choices.map(c=><button type="button" key={c.name} aria-pressed={filter===c.name} onClick={()=>setFilter(c.name)}>{c.name} <small>{c.rows.length}</small></button>)}</div>
    </div>
    <div className="mail-rows">
      {loose.length>0&&<section className="mail-snippets"><h3>页面预览 · 身份未核实</h3>{loose.map((s,i)=><p key={i}>{s}</p>)}</section>}
      {!visible.length&&!loose.length&&<div className="mail-index-empty"><Mail size={22}/>{query||filter!=='全部'?'没有符合筛选条件的记录':'暂无已同步的会话'}</div>}
      {visible.map(item=><button type="button" className="mail-row" key={item.conversation_id} aria-pressed={selected===item.conversation_id}
        disabled={locked||!item.in_latest_sync} onClick={()=>select(item)}>
        <span className="mail-avatar" aria-hidden="true">{Array.from(item.recruiter)[0]}</span>
        <span className="mail-overview"><span><strong>{item.recruiter}</strong><time>{item.time}</time></span>
          {item.company&&<small>{item.company}</small>}<span className="mail-line">{item.sender&&`${item.sender}：`}{item.preview||'暂无消息预览'}</span>
          <span className="mail-flags">{!item.in_latest_sync?'历史记录':<>{item.unread===true&&<b>未读</b>}{item.pending_reply===true&&<b><CornerUpLeft size={12}/>待回复</b>}{item.pending_reply===null&&'方向未知'}</>}</span>
        </span>
      </button>)}
    </div>
  </aside>
}
