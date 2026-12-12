import { useEffect, useRef, useState } from 'react'
import { ChatFallback, ChatReview } from '../components/ChatReview'
import { matchesReview, resolveAttempt, type Attempt } from '../components/chatAttempt'

import {Link, useLocation} from 'react-router-dom'
import {ArrowLeft, ExternalLink, MessageSquareText, RefreshCw, Sparkles} from 'lucide-react'
import {request, connection, pageSupported, chatURL, type Item, type Draft, type Opened, type Prepared, type Bridge} from '@/lib/inbox'
import ConversationList from '@/components/ConversationList'
import BossSummaries from '@/components/BossSummaries'
import './inbox.css'

const greetingReply = '您好，我在。请问您想了解我哪方面的经历？'
const greeting = /^(您好|你好|在吗|您好在吗|你好在吗)[呀啊嘛吗？?！!，。\s]*$/u
function QuickReply({opened,locked,send}: {opened:Opened;locked:boolean;send:()=>void}) {
  const {snapshot} = opened
  const last = snapshot.messages.at(-1)
  if (!last || last.truncated || last.direction !== 'incoming' || !greeting.test(last.text.trim())) return null
  const reply = greetingReply
  return <div className="quick-reply">
    <strong>对方在打招呼 · 可快速回复</strong>
    <p>发给 {snapshot.company} 的 {snapshot.recruiter}（{snapshot.job_title}）</p>
    <blockquote>{reply}</blockquote>
    <button type="button" disabled={locked} onClick={send}>确认发送以上回复一次</button>
  </div>
}

export default function InboxPage() {
  const location = useLocation()
  const [jobContext] = useState(() => location.state as {jobContact?:string; recruiter?:string} | null)
  const [items, setItems] = useState<Item[]>([])
  const [syncFailed, setSyncFailed] = useState(false)
  const [bridge,setBridge]=useState<Bridge>()
  const [pageState,setPageState]=useState('')
  const [snippets,setSnippets]=useState<string[]>([])
  const [summaryRevision,setSummaryRevision]=useState(0)
  const summaryDirty=useRef(false)
  const [opening,setOpening]=useState(false)
  const [loading,setLoading]=useState(true)
  const drafts=useRef(new Map<string,string>())
  const reader=useRef<HTMLDivElement>(null)
  const initial = useRef<AbortController | null>(null)
  const [opened, setOpened] = useState<Opened>()
  const [attempt, setAttempt] = useState<Attempt>()
  const [prepared, setPrepared] = useState<Prepared[]>([])
  const [consent, setConsent] = useState(false)
  const [autoDraft, setAutoDraft] = useState(false)
  const [watching, setWatching] = useState(false)
  const [draftWatch, setDraftWatch] = useState(false)
  const watch = useRef<AbortController | null>(null)
  const [text, setText] = useState('')
  const [advice, setAdvice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const guard = useRef(false)
  const locked = busy || opening || loading
  const unsafe = attempt?.status === 'unknown' || attempt?.status === 'sending'
  const target = { conversation_id: opened?.snapshot.conversation_id, anchor: opened?.snapshot.anchor, review_token: opened?.review_token }
  const eligible = !!bridge?.connected && bridge.logged_in && !bridge.security_check && !!opened && opened.can_send!==false && !!opened.snapshot.company && !!opened.snapshot.job_title && opened.snapshot.messages.every(m => m.direction !== 'unknown')

  useEffect(() => {
    const controller = new AbortController()
    initial.current = controller
    request<Item[]>('/inbox', undefined, controller.signal).then(data => { if (!controller.signal.aborted) setItems(data) })
      .catch(e => { if (!controller.signal.aborted) setError(e.message) })
      .finally(()=>{if(!controller.signal.aborted)setLoading(false)})
    return () => {controller.abort();watch.current?.abort()}
  }, [])

  useEffect(()=>{
    const controller=new AbortController()
    let attempted=false
    let timer:number|undefined
    async function check(){
      try {
        const status=await request<Bridge>('/extension/status',undefined,controller.signal)
        if(controller.signal.aborted)return
        setBridge(status)
        if(!attempted && pageSupported(status) && status.logged_in && !status.security_check && !guard.current && document.visibilityState==='visible'){
          attempted=true;setOpening(true)
          const result=await request<{state:string}>('/inbox/chat-page',{focus:false},controller.signal)
          if(status.version!=='1.6.17' && !controller.signal.aborted && !guard.current){
            initial.current?.abort();setLoading(false)
            const rows=await request<Item[]>('/inbox/sync',{},controller.signal)
            if(!controller.signal.aborted){
              setItems(rows);setSyncFailed(false);setPageState('已更新 BOSS 会话')
              const linked = jobContext?.jobContact
              const match = linked && !linked.startsWith('panel:') && rows.find(r=>r.in_latest_sync && r.conversation_id===linked && r.recruiter===jobContext.recruiter)
              if(match){
                const found=await request<Opened>('/inbox/open',{conversation_id:linked},controller.signal)
                if(controller.signal.aborted)return
                if(found.snapshot.conversation_id!==linked || found.snapshot.recruiter!==jobContext.recruiter)throw new Error('联系人已变化，请重新选择。')
                setOpened(found);setAttempt(found.last_attempt ?? undefined)
                setItems(rows.map(row=>row.conversation_id===linked?found.summary:row))
              } else if(jobContext) setPageState('请选择对应的聊天记录，确认后再回复。')
            }
          } else setPageState(result.state==='opened'?'已在 Chrome 新建 BOSS 聊天页':'已找到 BOSS 聊天页')
        }
      } catch(e){if(!controller.signal.aborted)setPageState(e instanceof Error?e.message:'请检查 Chrome')}
      finally{if(!controller.signal.aborted){setOpening(false);timer=window.setTimeout(check,8000)}}
    }
    timer=window.setTimeout(check,0)
    return ()=>{controller.abort();clearTimeout(timer)}
  },[jobContext])

  useEffect(()=>{
    if(reader.current)reader.current.scrollTop=attempt?reader.current.scrollHeight:0
  },[attempt,opened?.snapshot.conversation_id])

  async function run(fn: () => Promise<void>) {
    if (guard.current) return
    initial.current?.abort();setLoading(false)
    guard.current = true; setBusy(true); setError('')
    try { await fn() } catch (e) { setError(e instanceof Error ? e.message : '请求失败') }
    finally { guard.current = false; setBusy(false) }
  }
  async function sendGreeting(found: Opened, signal?: AbortSignal, deadline=Infinity) {
    const snap = found.snapshot
    const review = await request<Attempt>('/inbox/send-preview', {
      conversation_id:snap.conversation_id, anchor:snap.anchor, review_token:found.review_token, text:greetingReply,
      ...(Number.isFinite(deadline) ? {watch_deadline:deadline/1000} : {}),
    }, signal)
    if (signal?.aborted || Date.now() >= deadline) return
    if (review.status !== 'preview' || !matchesReview(review, snap, greetingReply)) throw new Error('会话已变化，未发送，请重新读取。')
    setWatching(false)
    setAttempt({...review, status:'sending'})
    const result = await resolveAttempt(review, true)
    setAttempt(result)
    if (result.status === 'sent' || result.status === 'unknown') { resetAfterSend(); setItems(await request<Item[]>('/inbox')) }
  }
  function armOnce(found:Opened, draftOnly=false) {
    if(guard.current)return
    const controller = new AbortController()
    watch.current = controller
    setDraftWatch(draftOnly);setWatching(true)
    const deadline = Date.now()+60000
    const expiry = window.setTimeout(()=>controller.abort(),60000)
    void run(async () => {
      try {
        while (!controller.signal.aborted && Date.now()<deadline) {
          const update = await request<Opened & {changed:boolean}>(draftOnly?'/inbox/check-next?draft_only=true':'/inbox/check-next',target,controller.signal)
          if (controller.signal.aborted) return
          if (!update.changed) {await new Promise(resolve=>setTimeout(resolve,4000)); continue}
          const a=found.snapshot, b=update.snapshot, last=b.messages.at(-1)
          if (b.anchor===a.anchor || a.conversation_id!==b.conversation_id || a.recruiter_id!==b.recruiter_id ||
              a.recruiter!==b.recruiter || a.company!==b.company || a.job_title!==b.job_title) throw new Error('会话已变化，未发送。')
          setOpened(update)
          setItems(rows=>rows.map(row=>row.conversation_id===b.conversation_id?update.summary:row))
          if (draftOnly || !last || last.truncated || last.direction!=='incoming' || !greeting.test(last.text.trim())) {
            if((draftOnly || autoDraft) && last?.direction==='incoming' && b.messages.every(m=>!m.truncated && m.direction!=='unknown')){
              clearTimeout(expiry);setWatching(false)
              setAdvice('收到新问题，AI 正在准备回复，不会自动发送。')
              const draft=await request<Draft>('/inbox/reply-draft',{conversation_id:b.conversation_id,anchor:b.anchor,review_token:update.review_token},controller.signal)
              if(!controller.signal.aborted)applyDraft(draft)
            } else setAdvice('新消息不是简单问候，未自动发送。请核对后回复。')
            return
          }
          await sendGreeting(update, controller.signal, deadline)
          return
        }
      } catch (e) {
        if (!controller.signal.aborted) throw e
      } finally {
        clearTimeout(expiry)
        if (controller.signal.aborted) setAdvice('本次等待已结束。')
        setWatching(false); watch.current=null
      }
    })
  }
  function resetAfterSend() { if(opened)drafts.current.delete(draftKey(opened));setOpened(undefined); setText(''); setAdvice(''); setPrepared([]) }
  function draftKey(row:Opened){const s=row.snapshot;return JSON.stringify([s.conversation_id,s.recruiter_id,s.anchor,s.company,s.job_title])}
  function remember(){if(opened){if(text.trim())drafts.current.set(draftKey(opened),text);else drafts.current.delete(draftKey(opened))}}
  function reset() { setOpened(undefined); setAttempt(undefined); setText(''); setAdvice('') }
  function applyDraft(draft: Draft) {
    setText(draft.reply); setAdvice(`依据：${draft.basis}；待确认：${draft.needs_confirmation}`)
    setAttempt(prior => prior?.status === 'preview' ? undefined : prior)
  }
  const ready=!!bridge?.connected && bridge.logged_in && !bridge.security_check
  const canOpen=ready && pageSupported(bridge)
  const latest=Math.max(0,...items.map(i=>i.synced_at||0))
  function sync(){
    void run(async()=>{
      if(summaryDirty.current&&!window.confirm('重新同步会清空本页的摘要草稿。确认已复制需要保留的内容？'))return
      remember();setPageState('');setSyncFailed(true);setPrepared([])
      if(attempt?.status==='preview')setAttempt(undefined)
      if(canOpen)await request('/inbox/chat-page',{focus:false})
      try {
        const rows=await request<Item[]>('/inbox/sync',{})
        reset();setItems(rows);setSnippets([]);summaryDirty.current=false;setSyncFailed(false);setPageState('已同步可见会话')
      } catch(e){
        if(canOpen && e instanceof Error && /会话列表|会话，无法判断/.test(e.message)){
          const result=await request<{snippets:string[]}>('/inbox/visible',{})
          setSnippets(result.snippets);setSummaryRevision(n=>n+1);summaryDirty.current=false
          setSyncFailed(false);setPageState('');reset();return
        }
        throw e
      }
    })
  }
  function select(item:Item){
    void run(async()=>{
        remember()
        if (attempt?.status === 'preview') setAttempt(undefined)
        setSyncFailed(true)
        const found = await request<Opened>('/inbox/open', { conversation_id: item.conversation_id })
        setSyncFailed(false)
        const restored=drafts.current.get(draftKey(found))
        reset(); setOpened(found); setAttempt(found.last_attempt ?? undefined)
        if(restored){setText(restored);setAdvice('已恢复本页中未发送的草稿。')}
        setItems(prior => prior.map(row => row.conversation_id === item.conversation_id ? found.summary : row))
        const snap = found.snapshot
        if (!restored && autoDraft && found.summary.pending_reply === true && !['unknown','sending'].includes(found.last_attempt?.status ?? '') &&
            snap.messages.at(-1)?.direction === 'incoming' && snap.messages.every(m=>!m.truncated && m.direction!=='unknown')) {
          applyDraft(await request<Draft>('/inbox/reply-draft', {conversation_id:snap.conversation_id, anchor:snap.anchor, review_token:found.review_token}))
        }
    })
  }
  return <section className="mail-page">
    <header className="page-head"><div><h1>消息</h1><p className={'mail-state'+(canOpen?' online':'')}>{connection(bridge)}{!snippets.length&&latest>0&&` · 上次同步 ${new Date(latest*1000).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}`}</p></div>
      <div className="mail-actions">
        {canOpen?<button disabled={locked} onClick={()=>void run(async()=>{await request('/inbox/chat-page',{focus:true})})}><ExternalLink size={16}/>查看 BOSS</button>:<a href={chatURL} target="_blank" rel="noreferrer"><ExternalLink size={16}/>打开 BOSS</a>}
        <button className="primary-button" disabled={!ready||locked} onClick={sync}><RefreshCw size={16} className={busy&&!watching?'animate-spin':''}/>{opening?'打开聊天页…':'同步消息'}</button>
      </div>
    </header>
    {bridge&&!canOpen&&<div className="mail-notice">{!bridge.connected?'请连接 Chrome 扩展后再同步。':!ready?'请在 Chrome 中登录 BOSS 或完成验证。':'自动打开需要扩展 1.6.17。请在 Chrome 扩展管理页重新加载 JobsIn 助手，并刷新旧聊天页。'} <Link to="/settings#browser">查看连接设置 →</Link></div>}
    {canOpen && bridge?.version==='1.6.17' && <p className="mail-notice">请重新加载 JobsIn 助手并刷新 BOSS 聊天页，使用新版会话读取功能。</p>}
    {canOpen && pageState && <p className="mail-hint" role="status">{pageState}</p>}
    {error && <p role="alert" className="mail-notice">{error}</p>}
    {snippets.length>0?<BossSummaries key={summaryRevision} rows={snippets} connected={canOpen} locked={locked} onDirty={value=>{summaryDirty.current=value}}/>:<>
    <section className="mail-assist"><Sparkles size={18}/><div><strong>AI 自动拟回复</strong><p>打开待回复会话或等待时收到新问题，自动根据简历和近期对话拟稿。会调用已配置的模型，可能产生费用；本页有效，不自动发送 AI 草稿。</p></div><label><input type="checkbox" checked={autoDraft} disabled={locked} onChange={e=>setAutoDraft(e.target.checked)}/> {autoDraft?'已开启':'开启'}</label></section>
    <details className="mail-tools"><summary>批量准备回复</summary>
    <p>生成草稿会将简历、求职偏好和近期对话发给配置的模型，可能产生费用。不会自动发送草稿。</p>
    <label><input type="checkbox" checked={consent} disabled={locked} onChange={e => setConsent(e.target.checked)} /> 同意本次自动准备最多 3 个已读取且核实待回复的草稿</label>{' '}
    <button type="button" disabled={locked || syncFailed || !consent || !items.some(row=>row.in_latest_sync && row.has_messages && row.pending_reply===true)} onClick={() => void run(async () => {
      setConsent(false); setPrepared(await request<Prepared[]>('/inbox/prepare-drafts', { consent: true, limit: 3 }))
    })}>准备草稿</button>
    {prepared.length > 0 && <ul>{prepared.map(row => <li key={row.conversation_id}>{items.find(i => i.conversation_id === row.conversation_id)?.recruiter}: {row.error || '已准备，可在对应会话生成／加载草稿。'}</li>)}</ul>}
    </details>
    <div className={'mail-layout'+(opened||attempt?' reading':'')}>
      <ConversationList initialQuery={jobContext?.recruiter} items={items} selected={target.conversation_id} locked={locked||syncFailed||!ready} select={select}/>
      <div className="mail-reader" ref={reader}>
      {(opened||attempt)&&<button className="mail-back" disabled={locked} onClick={()=>{remember();reset()}}><ArrowLeft size={15}/>返回会话</button>}
      {!opened&&!attempt&&<div className="mail-empty"><span><MessageSquareText size={32}/></span>
        <h2>{loading?'正在读取消息…':items.length?'选择一位联系人':'同步 BOSS 消息'}</h2>
        <p>{items.length?'打开会话可能会在 BOSS 标为已读。切换联系人时，未发送的草稿会暂留在本页。':'同步只读取可见列表，不打开联系人，也不发送消息。未读和待回复分别统计。'}</p>
        {!ready&&<Link to="/settings#browser">检查浏览器连接 →</Link>}
      </div>}
    {opened && <section className="mail-conversation">
      <header><h2>{opened.snapshot.recruiter}</h2><p>{[opened.snapshot.company,opened.snapshot.job_title].filter(Boolean).join(' · ')||'公司和岗位待核实'}</p></header>
      <div className="mail-transcript" key={opened.snapshot.conversation_id} ref={el=>{if(el && !el.dataset.loaded){el.scrollTop=el.scrollHeight;el.dataset.loaded='1'}}}>
      {!opened.snapshot.complete&&<small>仅显示可读取的近期消息</small>}
      {opened.snapshot.messages.map(m => <div key={m.id} className={'mail-bubble '+m.direction}><small>{m.direction === 'incoming' ? '对方' : m.direction === 'outgoing' ? '我' : '方向未知'}</small><p>{m.text}{m.truncated ? '…（截断）' : ''}</p></div>)}
      </div><div className="mail-composer">
      <button type="button" disabled={locked||syncFailed} onClick={() => void run(async () => {
        if(text.trim()&&!window.confirm('使用 AI 草稿替换当前输入的内容？'))return
        applyDraft(await request<Draft>('/inbox/reply-draft', target))
      })}><Sparkles size={15}/>AI 拟回复</button>
      {advice && <p>{advice}</p>}
      <label>回复正文 <textarea rows={4} maxLength={1500} value={text} disabled={locked} onChange={e => {
        setText(e.target.value); if (attempt?.status === 'preview') setAttempt(undefined)
      }} /></label>
      {!eligible && <p>可以根据记录拟稿。请复制回复，回到 BOSS 核对联系人并发送。</p>}
      {eligible && !unsafe && !syncFailed && opened.summary.pending_reply === true && !text && !attempt &&
        <QuickReply opened={opened} locked={locked} send={()=>void run(()=>sendGreeting(opened))}/>}
      {(!watching || draftWatch) && !unsafe && !syncFailed && !text && (!attempt || attempt.status==='sent') && opened.summary.pending_reply === false && <div className="quick-reply">
        <strong>等对方回复</strong>
        <p>接下来 60 秒内收到一条新消息，就用当前对话和简历生成回复，交给你确认。不会自动发送。</p>
        {watching ? <button type="button" onClick={()=>watch.current?.abort()}>停止等待</button> : <button type="button" disabled={locked} onClick={()=>armOnce(opened,true)}>收到新消息后帮我拟稿</button>}
      </div>}
      {eligible && (!watching || !draftWatch) && !unsafe && !syncFailed && !text && (!attempt || attempt.status==='sent') && opened.summary.pending_reply === false && <div className="quick-reply">
        <strong>仅为 {opened.snapshot.recruiter} 开启一次自动回复</strong>
        <p>保持当前聊天页不变。接下来 60 秒，只在对方下一条是「你好」「您好」「在吗」等简单问候时，自动发送以下固定内容一次。其他问题不会发，离开消息页即停止等待。</p>
        <blockquote>{greetingReply}</blockquote>
        {watching ? <button type="button" onClick={()=>watch.current?.abort()}>停止等待</button> : <button type="button" disabled={locked} onClick={()=>armOnce(opened)}>授权自动回复一次</button>}
      </div>}
      {eligible && <button type="button" disabled={locked || syncFailed || unsafe || !text.trim() || attempt?.status === 'preview'} onClick={() => void run(async () => {
        if (attempt?.status === 'preview') setAttempt(undefined)
        const review = await request<Attempt>('/inbox/send-preview', { ...target, text })
        if (review.status !== 'preview' || !matchesReview(review, opened.snapshot, text)) throw new Error('预览与当前会话或正文不一致，请重新读取。')
        setAttempt(review)
      })} className="primary-button">预览发送</button>}<small> {text.length} / 1500</small>
      </div>
    </section>}
    {attempt && <ChatReview attempt={attempt} disabled={locked || (attempt.status==='preview'&&(!ready||syncFailed))} onResolve={() => void run(async () => {
      const confirm = attempt.status === 'preview'
      if (confirm) setAttempt({ ...attempt, status: 'sending' })
      const result = await resolveAttempt(attempt, confirm)
      setAttempt(result)
      if (result.status === 'sent' || result.status === 'unknown') {
        resetAfterSend()
        setItems(await request<Item[]>('/inbox'))
      }
    })} />}
    {(opened || attempt) && !busy && !canOpen && <ChatFallback key={text} text={unsafe ? '' : text} />}
    {opened && !busy && canOpen && !unsafe && !!text.trim() && <button onClick={async()=>{try{await navigator.clipboard.writeText(text);setAdvice('已复制草稿，尚未发送。')}catch{setAdvice('请选中正文手动复制。')}}}>复制草稿</button>}
    </div></div>
    </>}
    {busy && <p role="status">{watching?'正在等待这位招聘者的下一条问候…':'处理中…'}</p>}
  </section>
}
