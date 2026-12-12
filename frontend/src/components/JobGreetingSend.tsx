import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChatReview } from './ChatReview'
import { request } from '@/lib/inbox'
import './contact-route.css'
import { matchesReview, resolveAttempt, type Attempt, type Recipient } from './chatAttempt'

type Props = { id: number; text: string; url: string; disabled: boolean; onSending: (busy: boolean) => void; recruiter: string; onSent: () => void; onFirst: () => void; onReturning: () => void }
type Entry = {state:'first'|'existing'|'linked'|'unavailable'|'missing'|'manual'|'unclear'|'blocked'|'sent'|'focused'; conversation_id?:string; attempt?:Attempt}
type Snapshot = Recipient & { review_token: string; last_attempt: Attempt | null }

async function post<T>(path: string, body: object): Promise<T> {
  const response = await fetch(path, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body), redirect: 'error' })
  const data = await response.json()
  if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : '无法核实对应会话。')
  return data
}

export default function JobGreetingSend({ id, text, url, disabled, onSending, recruiter, onSent, onFirst, onReturning }: Props) {
  const callbacks = useRef({onFirst,onReturning})
  useEffect(()=>{callbacks.current={onFirst,onReturning}},[onFirst,onReturning])
  const [attempt, setAttempt] = useState<Attempt>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const guard = useRef(false)
  const [entry, setEntry] = useState<Entry>()
  const [copied, setCopied] = useState<string>()
  const [handoff,setHandoff]=useState(false)
  const [checking,setChecking]=useState(false)
  const [directText, setDirectText] = useState<string>()
  const direct = directText === text
  const safeUrl = /^https:\/\/www\.zhipin\.com\/job_detail\/[\w~-]+\.html(?:[?#].*)?$/.test(url) ? url : ''
  const base = `/api/jobs/${id}/chat/`
  const preview = attempt?.status === 'preview'
  const unsafe = attempt?.status === 'sending' || attempt?.status === 'unknown'
  if (preview && (attempt.text !== text || attempt.recruiter.trim() !== recruiter?.trim())) setAttempt(undefined)

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      request<Entry>(`/jobs/${id}/chat/entry`, {}, controller.signal).then(result => {
        if (controller.signal.aborted) return
        setEntry(result)
        if (result.attempt) setAttempt(result.attempt)
        if (result.state==='first') callbacks.current.onFirst()
        if (['linked','existing','sent','blocked'].includes(result.state)) callbacks.current.onReturning()
      }).catch(() => {
        if (!controller.signal.aborted) setEntry({state:'unclear'})
      })
    }, 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [id])

  useEffect(()=>{
    if(!handoff || entry?.state!=='first')return
    const controller=new AbortController()
    let checkingNow=false
    async function check(){
      if(document.visibilityState!=='visible' || checkingNow || guard.current || controller.signal.aborted)return
      checkingNow=true;setChecking(true)
      try{
        const result=await request<Entry>(`/jobs/${id}/chat/entry`,{},controller.signal)
        if(controller.signal.aborted)return
        if(['existing','linked','blocked','sent'].includes(result.state)){
          setEntry(result);setHandoff(false);callbacks.current.onReturning()
          if(result.attempt)setAttempt(result.attempt)
        }
      }catch{ /* Keep the original draft available if the browser is busy. */ }
      finally{checkingNow=false;if(!controller.signal.aborted)setChecking(false)}
    }
    document.addEventListener('visibilitychange',check)
    return ()=>{controller.abort();document.removeEventListener('visibilitychange',check)}
  },[handoff,entry,id])

  async function run(action: () => Promise<void>) {
    if (guard.current || disabled) return
    guard.current = true; setBusy(true); onSending(true); setError('')
    try { await action() }
    finally { guard.current = false; setBusy(false); onSending(false) }
  }

  async function prepare() {
    if (unsafe || !text.trim() || entry?.state !== 'linked' || !entry.conversation_id) return
    try {
      const snap = await post<Snapshot>(base + 'sync', {conversation_id:entry.conversation_id})
      if (snap.conversation_id !== entry.conversation_id) throw new Error('对话已变化，请重新打开。')
      if (snap.last_attempt && ['sending', 'unknown'].includes(snap.last_attempt.status)) {
        setAttempt(snap.last_attempt); return
      }
      if (!recruiter?.trim() || snap.recruiter.trim() !== recruiter.trim()) throw new Error('无法确认该岗位的招聘者。')
      const result = await post<Attempt>(base + 'send-preview', {
        review_token: snap.review_token, anchor: snap.anchor, conversation_id: snap.conversation_id, text,
      })
      if (result.status !== 'preview' || !matchesReview(result, snap, text)) throw new Error('收件人或正文不一致。')
      setAttempt(result)
    } catch (e) {
      setError('未发送：' + (e instanceof Error && !(e instanceof TypeError || e instanceof SyntaxError) ? e.message : '无法核实会话，请检查本地服务。'))
    }
  }

  return <div>
    {!entry && <p role="status">正在查找这个岗位的沟通入口…</p>}
    {entry && !preview && !unsafe && attempt?.status !== 'sent' && <section className="contact-route">
      {entry.state==='linked' || entry.state==='existing' ? <>
        <strong>已经聊过，先看看对方说了什么</strong>
        <Link className="primary-link" to="/messages" state={{jobContact:entry.conversation_id, recruiter}}>查看对话并回复</Link>
        {entry.state==='linked' && recruiter && <button type="button" disabled={disabled || busy || !text.trim()} onClick={() => void run(prepare)}>用当前草稿预览回复</button>}
      </> : entry.state==='unavailable' ? <strong>该岗位的沟通按钮暂不可用</strong> : entry.state==='missing' || !safeUrl ? <strong>没有原岗位链接，可以先保存这份草稿。</strong> : <>
        <strong>{entry.state==='first'?'首次联系 · BOSS 显示「立即沟通」':'在原岗位联系招聘者'}</strong>
        <p>草稿会复制到剪贴板。BOSS 可能直接发出默认问候，先看页面提示，再决定是否粘贴。</p>
        {!direct && !handoff && <button type="button" className="primary-button" disabled={disabled || busy || !text.trim()} onClick={()=>void run(async()=>{
          try { await navigator.clipboard.writeText(text) }
          catch { setError('无法自动复制，请选中上方草稿复制。'); setDirectText(text); return }
          setCopied(text)
          try {
            if (entry.state==='manual' || entry.state==='unclear') {
              window.open(safeUrl,'_blank','noopener,noreferrer'); setDirectText(text); return
            }
            const result = await post<Entry>(base+'entry?focus=true',{})
            if (result.attempt) setAttempt(result.attempt)
            else if (result.state==='focused') setHandoff(true)
            else setDirectText(text)
          } catch { setDirectText(text) }
        })}>{busy?'正在打开…':'复制草稿并打开原岗位 ↗'}</button>}
      </>}
      {copied===text && <small role="status">草稿已复制，JobsIn 没有代发。</small>}
      {handoff && <><small role="status">{checking?'正在核对原岗位…':'从 BOSS 返回后，将检查是否已建立对话。'}</small><Link className="primary-link" to="/messages" state={{recruiter}}>查看对方回复</Link></>}
      {safeUrl && <a className="text-link" href={safeUrl} target="_blank" rel="noreferrer">{direct?'打开原岗位 ↗':'只查看原岗位 ↗'}</a>}
    </section>}
    {attempt && <ChatReview attempt={attempt} disabled={disabled || busy} onResolve={() => void run(async () => {
      if (preview) setAttempt({ ...attempt, status: 'sending' })
      const resolved=await resolveAttempt(attempt, preview)
      setAttempt(resolved)
      if(resolved.status==='sent')onSent()
    })} />}
    {error && <p role="alert">{error}</p>}
    {unsafe && <Link to="/messages">查看消息记录</Link>}
    {attempt?.status==='sent' && <Link className="primary-link" to="/messages" state={{jobContact:attempt.conversation_id,recruiter:attempt.recruiter}}>查看对话，继续回复</Link>}
  </div>
}
