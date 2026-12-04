import {useEffect,useRef,useState} from 'react'

type Attempt = {id:string;status:string;detail?:string}
async function post<T>(path:string,body:object):Promise<T>{
 const r=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error'})
 const data=await r.json();if(!r.ok)throw new Error(typeof data.detail==='string'?data.detail:'操作失败');return data
}

// The click authorizes exactly the displayed job and text. Resolve the matching
// conversation internally; never redirect a failed match to the currently open chat.
export default function JobGreetingSend({id,text,url,disabled,onSending,recruiter}:{id:number;text:string;url:string;disabled:boolean;onSending:(busy:boolean)=>void;recruiter:string}){
 const [state,setState]=useState(''),[fallback,setFallback]=useState(false),[busy,setBusy]=useState(false),[blocked,setBlocked]=useState(false)
 const guard=useRef(false),alive=useRef(true)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 async function send(){
  if(guard.current||blocked||!text.trim())return
  guard.current=true;onSending(true);setBusy(true);setFallback(false);setState('正在核对岗位并发送…')
  const base=`jobs/${id}/chat/`;let dispatched=false
  try{
   const s=await post<{recruiter:string;review_token:string;anchor:string;conversation_id:string;last_attempt:Attempt|null}>(base+'sync',{})
   if(!alive.current)return
   if(!recruiter?.trim()||s.recruiter.trim()!==recruiter.trim()){setFallback(true);setState('未发送：无法确认该岗位的招聘者。');return}
   if(s.last_attempt&&['sending','unknown'].includes(s.last_attempt.status)){setBlocked(true);setState('上一次发送结果待核实，请先在 BOSS 查看，不要重复发送。');return}
   const preview=await post<Attempt>(base+'send-preview',{review_token:s.review_token,anchor:s.anchor,conversation_id:s.conversation_id,text})
   if(!alive.current)return
   dispatched=true
   const result=await post<Attempt>(`message-attempts/${preview.id}/confirm`,{})
   if(!alive.current)return
   setBlocked(['sent','sending','unknown'].includes(result.status));setState(result.status==='sent'?'BOSS 页面已显示发送成功。':result.status==='failed'||result.status==='expired'?'未发送。'+(result.detail||'岗位或会话已变化。'):'结果待核实，请在 BOSS 查看，不要重复发送。');setFallback(result.status==='failed'||result.status==='expired')
  }catch{if(alive.current){setBlocked(dispatched);setFallback(!dispatched);setState(dispatched?'发送结果待核实，请先在 BOSS 查看，不要重复发送。':'未发送：未能核实这个岗位的 BOSS 会话。可以复制草稿，到原岗位发送。')}}
  finally{guard.current=false;if(alive.current){setBusy(false);onSending(false)}}
 }
 return <div><button type="button" className="primary-button" disabled={disabled||busy||blocked||!text.trim()} onClick={()=>void send()}>{busy?'处理中…':'确认发送当前草稿'}</button>{state&&<p role="status">{state}</p>}{fallback&&<div className="action-row"><button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(text);setState('已复制草稿，尚未发送。')}catch{setState('请选中上方草稿手动复制。')}}}>复制草稿</button>{/^https:\/\/www\.zhipin\.com\/job_detail\//.test(url)&&<a className="text-link" href={url} target="_blank" rel="noreferrer">打开 BOSS 原岗位 ↗</a>}</div>}</div>
}
