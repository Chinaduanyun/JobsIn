import { useEffect, useRef, useState } from 'react'
import { ChatFallback, ChatReview } from '../components/ChatReview'
import { matchesReview, resolveAttempt, type Attempt, type Recipient } from '../components/chatAttempt'

type Item = { in_latest_sync: boolean; conversation_id: string; recruiter: string; company: string; sender: string; time: string; preview: string; unread: boolean | null; pending_reply: boolean | null }
type Draft = { reply: string; basis: string; needs_confirmation: string }
type Opened = { review_token: string; summary: Item; snapshot: Recipient & { complete: boolean; messages: { id: string; direction: string; text: string; truncated: boolean }[] }; last_attempt: Attempt | null }
type Prepared = { conversation_id: string; anchor: string; draft?: Draft; error?: string }
const label = (value: boolean | null, yes: string, no: string) => value === null ? '未知' : value ? yes : no


async function request<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api' + path, { redirect: 'error', headers: {'Content-Type':'application/json'}, signal,
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }) })
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) throw new Error(typeof data?.detail === 'string' ? data.detail : '请求未完成，请检查本地服务。')
  return data
}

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
  const [items, setItems] = useState<Item[]>([])
  const [syncFailed, setSyncFailed] = useState(false)
  const initial = useRef<AbortController | null>(null)
  const [opened, setOpened] = useState<Opened>()
  const [attempt, setAttempt] = useState<Attempt>()
  const [prepared, setPrepared] = useState<Prepared[]>([])
  const [consent, setConsent] = useState(false)
  const [autoDraft, setAutoDraft] = useState(false)
  const [watching, setWatching] = useState(false)
  const watch = useRef<AbortController | null>(null)
  const [text, setText] = useState('')
  const [advice, setAdvice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const guard = useRef(false)
  const locked = busy
  const unsafe = attempt?.status === 'unknown' || attempt?.status === 'sending'
  const target = { conversation_id: opened?.snapshot.conversation_id, anchor: opened?.snapshot.anchor, review_token: opened?.review_token }
  const eligible = !!opened && !!opened.snapshot.company && !!opened.snapshot.job_title && opened.snapshot.messages.every(m => m.direction !== 'unknown')

  useEffect(() => {
    const controller = new AbortController()
    initial.current = controller
    request<Item[]>('/inbox', undefined, controller.signal).then(data => { if (!controller.signal.aborted) setItems(data) })
      .catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => {controller.abort();watch.current?.abort()}
  }, [])

  async function run(fn: () => Promise<void>) {
    if (guard.current) return
    initial.current?.abort()
    guard.current = true; setBusy(true); setError('')
    try { await fn() } catch (e) { setError(e instanceof Error ? e.message : '请求失败') }
    finally { guard.current = false; setBusy(false) }
  }
  async function sendGreeting(found: Opened, signal?: AbortSignal, deadline=Infinity) {
    const snap = found.snapshot
    const review = await request<Attempt>('/inbox/send-preview', {
      conversation_id:snap.conversation_id, anchor:snap.anchor, review_token:found.review_token, text:greetingReply,
    }, signal)
    if (signal?.aborted || Date.now() >= deadline) return
    if (review.status !== 'preview' || !matchesReview(review, snap, greetingReply)) throw new Error('会话已变化，未发送，请重新读取。')
    setWatching(false)
    setAttempt({...review, status:'sending'})
    const result = await resolveAttempt(review, true)
    setAttempt(result)
    if (result.status === 'sent' || result.status === 'unknown') { resetAfterSend(); setItems(await request<Item[]>('/inbox')) }
  }
  function armOnce(found:Opened) {
    if(guard.current)return
    const controller = new AbortController()
    watch.current = controller
    setWatching(true)
    const deadline = Date.now()+60000
    const expiry = window.setTimeout(()=>controller.abort(),60000)
    void run(async () => {
      try {
        while (!controller.signal.aborted && Date.now()<deadline) {
          const update = await request<Opened & {changed:boolean}>('/inbox/check-next',target,controller.signal)
          if (controller.signal.aborted) return
          if (!update.changed) {await new Promise(resolve=>setTimeout(resolve,4000)); continue}
          const a=found.snapshot, b=update.snapshot, last=b.messages.at(-1)
          if (b.anchor===a.anchor || a.conversation_id!==b.conversation_id || a.recruiter_id!==b.recruiter_id ||
              a.recruiter!==b.recruiter || a.company!==b.company || a.job_title!==b.job_title) throw new Error('会话已变化，未发送。')
          setOpened(update)
          setItems(rows=>rows.map(row=>row.conversation_id===b.conversation_id?update.summary:row))
          if (!last || last.truncated || last.direction!=='incoming' || !greeting.test(last.text.trim())) {
            setAdvice('新消息不是简单问候，未自动发送。请核对后回复。'); return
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
  function resetAfterSend() { setOpened(undefined); setText(''); setAdvice(''); setPrepared([]) }
  function reset() { setOpened(undefined); setAttempt(undefined); setText(''); setAdvice('') }
  function applyDraft(draft: Draft) {
    setText(draft.reply); setAdvice(`依据：${draft.basis}；待确认：${draft.needs_confirmation}`)
    setAttempt(prior => prior?.status === 'preview' ? undefined : prior)
  }
  return <section className="inbox-workspace">
    <header className="page-head"><h1>消息</h1></header>
    <p>在 Chrome 中保留一个 BOSS 聊天页，然后同步列表。打开具体会话时，BOSS 可能将它标为已读。</p>

    <button type="button" disabled={locked} onClick={() => void run(async () => {
      setSyncFailed(true); setPrepared([])
      if (attempt?.status === 'preview') setAttempt(undefined)
      const rows = await request<Item[]>('/inbox/sync', {})
      reset(); setItems(rows); setSyncFailed(false)
    })}>同步 BOSS 可见会话</button>
    <p>未读来自 BOSS 明确标记；待回复仅表示最新可核实消息来自对方，两者互不等同。缺少证据显示未知。此处不是实时通知。</p>
    {syncFailed && !busy && <p>未能更新，以下仅为本地记录。请在 BOSS 查看原会话。</p>}
    {!syncFailed && !error && items.length === 0 && <p>本地暂无记录，不代表 BOSS 没有消息。请手动同步。</p>}
    {error && <p role="alert">{error}</p>}
    {!opened && !attempt && !busy && <ChatFallback text="" />}
    <label className="reply-option"><input type="checkbox" checked={autoDraft} disabled={locked} onChange={e=>setAutoDraft(e.target.checked)}/> 打开待回复会话时，自动用 AI 拟稿（仅本页有效，会使用简历和对话，可能计费，不自动发出）</label>
    <ul className="conversation-list">{items.map(item => <li key={item.conversation_id}>
      <button type="button" disabled={locked || syncFailed || !item.in_latest_sync} aria-pressed={item.conversation_id === target.conversation_id} onClick={() => void run(async () => {
        if (attempt?.status === 'preview') setAttempt(undefined)
        setSyncFailed(true)
        const found = await request<Opened>('/inbox/open', { conversation_id: item.conversation_id })
        setSyncFailed(false)
        reset(); setOpened(found); setAttempt(found.last_attempt ?? undefined)
        setItems(prior => prior.map(row => row.conversation_id === item.conversation_id ? found.summary : row))
        const snap = found.snapshot
        if (autoDraft && found.summary.pending_reply === true && !['unknown','sending'].includes(found.last_attempt?.status ?? '') &&
            snap.messages.at(-1)?.direction === 'incoming' && snap.messages.every(m=>!m.truncated && m.direction!=='unknown')) {
          applyDraft(await request<Draft>('/inbox/reply-draft', {conversation_id:snap.conversation_id, anchor:snap.anchor, review_token:found.review_token}))
        }
      })}>读取 {item.recruiter} {item.company}</button>
      {!item.in_latest_sync && '（历史记录，需重新同步）'}{' · '}未读：{label(item.unread, '未读', '已读')} · 待回复：{label(item.pending_reply, '是', '否')}
      <p>{item.sender || '发送者未知'} · {item.time || '时间未知'} · {item.preview || '暂无预览'}</p>
    </li>)}</ul>
    <p>生成草稿会将当前简历、求职偏好及有限聊天内容发给已配置的 AI，不会发送 BOSS 消息。</p>
    <label><input type="checkbox" checked={consent} disabled={locked} onChange={e => setConsent(e.target.checked)} /> 同意本次自动准备最多 3 个已读取且核实待回复的草稿</label>{' '}
    <button type="button" disabled={locked || syncFailed || !consent} onClick={() => void run(async () => {
      setConsent(false); setPrepared(await request<Prepared[]>('/inbox/prepare-drafts', { consent: true, limit: 3 }))
    })}>准备草稿</button>
    {prepared.length > 0 && <ul>{prepared.map(row => <li key={row.conversation_id}>{items.find(i => i.conversation_id === row.conversation_id)?.recruiter}: {row.error || '已准备，可在对应会话生成／加载草稿。'}</li>)}</ul>}
    {opened && <section className="conversation-detail">
      <h2>{opened.snapshot.recruiter} · {opened.snapshot.company} · {opened.snapshot.job_title}</h2>
      <p>最近消息（{opened.snapshot.complete ? '完整' : '仅显示可读取的近期消息'}）</p>
      {opened.snapshot.messages.map(m => <p key={m.id} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.direction === 'incoming' ? '对方' : m.direction === 'outgoing' ? '我' : '方向未知'}：{m.text}{m.truncated ? '…（截断）' : ''}</p>)}
      <button type="button" disabled={locked} onClick={() => void run(async () => {
        applyDraft(await request<Draft>('/inbox/reply-draft', target))
      })}>生成／加载 AI 回复草稿</button>
      {advice && <p>{advice}</p>}
      <label>回复正文 <textarea rows={4} maxLength={1500} value={text} disabled={locked} onChange={e => {
        setText(e.target.value); if (attempt?.status === 'preview') setAttempt(undefined)
      }} /></label>
      {!eligible && <p>消息方向或会话资料无法核实，不能在此发送。</p>}
      {eligible && !unsafe && !syncFailed && opened.summary.pending_reply === true && !text && !attempt &&
        <QuickReply opened={opened} locked={locked} send={()=>void run(()=>sendGreeting(opened))}/>}
      {eligible && !unsafe && !syncFailed && !text && (!attempt || attempt.status==='sent') && opened.summary.pending_reply === false && <div className="quick-reply">
        <strong>仅为 {opened.snapshot.recruiter} 开启一次自动回复</strong>
        <p>保持当前聊天页不变。接下来 60 秒，只在对方下一条是「你好」「您好」「在吗」等简单问候时，自动发送以下固定内容一次。其他问题不会发，离开消息页即停止等待。</p>
        <blockquote>{greetingReply}</blockquote>
        {watching ? <button type="button" onClick={()=>watch.current?.abort()}>停止等待</button> : <button type="button" disabled={locked} onClick={()=>armOnce(opened)}>授权自动回复一次</button>}
      </div>}
      <button type="button" disabled={locked || syncFailed || unsafe || !eligible || !text.trim() || attempt?.status === 'preview'} onClick={() => void run(async () => {
        if (attempt?.status === 'preview') setAttempt(undefined)
        const review = await request<Attempt>('/inbox/send-preview', { ...target, text })
        if (review.status !== 'preview' || !matchesReview(review, opened.snapshot, text)) throw new Error('预览与当前会话或正文不一致，请重新读取。')
        setAttempt(review)
      })}>预览发送</button>
    </section>}
    {attempt && <ChatReview attempt={attempt} disabled={locked} onResolve={() => void run(async () => {
      const confirm = attempt.status === 'preview'
      if (confirm) setAttempt({ ...attempt, status: 'sending' })
      const result = await resolveAttempt(attempt, confirm)
      setAttempt(result)
      if (result.status === 'sent' || result.status === 'unknown') {
        resetAfterSend()
        setItems(await request<Item[]>('/inbox'))
      }
    })} />}
    {(opened || attempt) && !busy && <ChatFallback key={text} text={unsafe ? '' : text} />}
    {busy && <p role="status">{watching?'正在等待这位招聘者的下一条问候…':'处理中…'}</p>}
  </section>
}
