import {useEffect, useState} from 'react'
import {request} from '@/lib/inbox'

interface FollowUp {
  state: 'waiting' | 'continued' | 'replied' | 'paused' | 'unavailable'
  count?: number
  latest?: {text:string; truncated:boolean}
}

export default function ReceiptFollowUp({id}:{id:string}) {
  const [result,setResult]=useState<FollowUp>()
  const [round,restart]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    const deadline=Date.now()+60000
    let timer:number
    async function check(){
      if(controller.signal.aborted)return
      if(Date.now()>=deadline){setResult({state:'paused'});return}
      if(document.visibilityState!=='visible'){timer=window.setTimeout(check,4000);return}
      try {
        const next=await request<FollowUp>(`/message-attempts/${encodeURIComponent(id)}/follow-up`,{},controller.signal)
        if(controller.signal.aborted)return
        setResult(next)
        if(next.state==='waiting')timer=window.setTimeout(check,6000)
      } catch { if(!controller.signal.aborted)setResult({state:'unavailable'}) }
    }
    timer=window.setTimeout(check,300)
    return ()=>{controller.abort();clearTimeout(timer)}
  },[id,round])
  return <div className="receipt-follow-up" role="status">
    {!result && '正在检查后续回复…'}
    {result?.state==='waiting' && '正在等对方回复，离开此页后停止检查。'}
    {result?.state==='replied' && <><strong>对方回复了 {result.count} 条消息</strong><p>{result.latest?.text}{result.latest?.truncated?'…':''}</p></>}
    {result?.state==='continued' && '对话有更新，请查看最新消息。'}
    {(result?.state==='paused'||result?.state==='unavailable') && <>{result.state==='paused'?'本次检查已结束。':'暂时无法核对原对话。'} <button type="button" onClick={()=>{setResult(undefined);restart(n=>n+1)}}>再查一次</button></>}
  </div>
}
