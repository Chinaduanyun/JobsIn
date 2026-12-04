import { useEffect, useRef, useState } from 'react'
import { saveWorkspaceKey, workspaceHeaders, workspaceKey } from '@/lib/localAuth'

type Item = { in_latest_sync: boolean; conversation_id: string; recruiter: string; company: string; sender: string; time: string; preview: string; unread: boolean | null; pending_reply: boolean | null }
type Draft = { reply: string; basis: string; needs_confirmation: string }
type Attempt = { id: string; status: string; text: string; detail: string; recruiter: string; recruiter_id: string; company: string; job_title: string; anchor: string; expires_at: number }
type Opened = { review_token: string; summary: Item; snapshot: { company: string; job_title: string; conversation_id: string; anchor: string; complete: boolean; messages: { id: string; direction: string; text: string; truncated: boolean }[] }; last_attempt: Attempt | null }
type Prepared = { conversation_id: string; anchor: string; draft?: Draft; error?: string }
const label = (value: boolean | null, yes: string, no: string) => value === null ? '未知' : value ? yes : no
const status: Record<string, string> = { sending: '核实中', sent: '页面显示已发送（不代表已读）', failed: '未发送', unknown: '结果未知，请到 BOSS 核对，勿重发', expired: '预览已过期' }

async function request<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api' + path, { redirect: 'error', headers: workspaceHeaders(), signal,
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }) })
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) throw new Error(typeof data?.detail === 'string' ? data.detail : '请求未完成，请检查本地服务。')
  return data
}

export default function InboxPage() {
  const [paired, setPaired] = useState(() => Boolean(workspaceKey()))
  const [changing, setChanging] = useState(false)
  const [key, setKey] = useState('')
  const [items, setItems] = useState<Item[]>([])
  const [opened, setOpened] = useState<Opened>()
  const [attempt, setAttempt] = useState<Attempt>()
  const [prepared, setPrepared] = useState<Prepared[]>([])
  const [consent, setConsent] = useState(false)
  const [text, setText] = useState('')
  const [advice, setAdvice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const guard = useRef(false)
  const locked = !paired || busy || changing
  const unsafe = attempt?.status === 'unknown' || attempt?.status === 'sending'
  const target = { conversation_id: opened?.snapshot.conversation_id, anchor: opened?.snapshot.anchor, review_token: opened?.review_token }
  const eligible = !!opened && !!opened.snapshot.company && !!opened.snapshot.job_title && opened.snapshot.messages.every(m => m.direction !== 'unknown')

  useEffect(() => {
    if (!paired) return
    const controller = new AbortController()
    request<Item[]>('/inbox', undefined, controller.signal).then(data => { if (!controller.signal.aborted) setItems(data) })
      .catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [paired])

  async function run(fn: () => Promise<void>) {
    if (guard.current) return
    guard.current = true; setBusy(true); setError('')
    try { await fn() } catch (e) { setError(e instanceof Error ? e.message : '请求失败') }
    finally { guard.current = false; setBusy(false) }
  }
  function reset() { setOpened(undefined); setAttempt(undefined); setText(''); setAdvice('') }
  function applyDraft(draft: Draft) {
    setText(draft.reply); setAdvice(`依据：${draft.basis}；待确认：${draft.needs_confirmation}`)
    setAttempt(prior => prior?.status === 'preview' ? undefined : prior)
  }
  return <section>
    <h1>消息</h1>
    <p>独立于岗位库。先在 BOSS 打开唯一的聊天标签页，再同步当前可见列表；同步不打开会话、不发消息。读取会选择指定会话，BOSS 可能因此标记已读。</p>
    {paired && <button type="button" disabled={busy} onClick={() => setChanging(!changing)}>更换工作台密钥</button>}
    {(!paired || changing) && <form onSubmit={e => {
      e.preventDefault()
      void run(async () => {
        saveWorkspaceKey(key); setKey(''); setChanging(false); reset(); setPrepared([]); setItems([])
        if (paired) setItems(await request<Item[]>('/inbox')); else setPaired(true)
      })
    }}>
      <label>本机工作台密钥（workspace.key） <input type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} /></label>
      <button type="submit" disabled={busy}>配对本机工作台</button>
    </form>}
    <button type="button" disabled={locked} onClick={() => void run(async () => {
      reset(); setPrepared([]); setItems(await request<Item[]>('/inbox/sync', {}))
    })}>同步 BOSS 可见会话</button>
    <p>未读来自 BOSS 明确标记；待回复仅表示最新可核实消息来自对方，两者互不等同。缺少证据显示未知。此处不是实时通知。</p>
    {items.length === 0 && <p>本地暂无可见会话。已连接时请手动同步；无需先收集岗位。</p>}
    <ul>{items.map(item => <li key={item.conversation_id}>
      <button type="button" disabled={locked || !item.in_latest_sync} aria-pressed={item.conversation_id === target.conversation_id} onClick={() => void run(async () => {
        reset()
        const found = await request<Opened>('/inbox/open', { conversation_id: item.conversation_id })
        setOpened(found); setAttempt(found.last_attempt ?? undefined)
        setItems(prior => prior.map(row => row.conversation_id === item.conversation_id ? found.summary : row))
      })}>读取 {item.recruiter} {item.company}</button>
      {!item.in_latest_sync && '（历史记录，需重新同步）'}{' · '}未读：{label(item.unread, '未读', '已读')} · 待回复：{label(item.pending_reply, '是', '否')}
      <p>{item.sender || '发送者未知'} · {item.time || '时间未知'} · {item.preview || '暂无预览'}</p>
    </li>)}</ul>
    <p>生成草稿会将当前简历、求职偏好及有限聊天内容发给已配置的 AI，不会发送 BOSS 消息。</p>
    <label><input type="checkbox" checked={consent} disabled={locked} onChange={e => setConsent(e.target.checked)} /> 同意本次自动准备最多 3 个已读取且核实待回复的草稿</label>{' '}
    <button type="button" disabled={locked || !consent} onClick={() => void run(async () => {
      setConsent(false); setPrepared(await request<Prepared[]>('/inbox/prepare-drafts', { consent: true, limit: 3 }))
    })}>准备草稿</button>
    {prepared.length > 0 && <ul>{prepared.map(row => <li key={row.conversation_id}>{items.find(i => i.conversation_id === row.conversation_id)?.recruiter}: {row.error || '已准备，可在对应会话生成／加载草稿。'}</li>)}</ul>}
    {opened && <section>
      <h2>{opened.summary.recruiter} · {opened.summary.company}</h2>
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
      <button type="button" disabled={locked || unsafe || !eligible || !text.trim()} onClick={() => void run(async () => {
        if (attempt?.status === 'preview') setAttempt(undefined)
        setAttempt(await request<Attempt>('/inbox/send-preview', { ...target, text }))
      })}>预览发送</button>
    </section>}
    {attempt?.status === 'preview' && <section>
      <p>收件人：{attempt.recruiter}（{attempt.recruiter_id}） · {attempt.company} · {attempt.job_title}</p>
      <p>有效至 {new Date(attempt.expires_at * 1000).toLocaleTimeString()} · 最新消息 {attempt.anchor}</p>
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{attempt.text}</p>
      <button type="button" disabled={locked || attempt.text !== text} onClick={() => void run(async () => {
        if (Date.now() >= attempt.expires_at * 1000) { setAttempt({ ...attempt, status: 'expired' }); return }
        setAttempt({ ...attempt, status: 'sending', detail: '' })
        let result: Attempt
        try { result = await request<Attempt>(`/message-attempts/${attempt.id}/confirm`, {}) }
        catch (e) { setAttempt({ ...attempt, status: 'unknown', detail: '' }); throw e }
        setAttempt(result)
        if (result.status === 'sent' || result.status === 'unknown') {
          setOpened(undefined); setText(''); setAdvice(''); setPrepared([])
          setItems(await request<Item[]>('/inbox'))
        }
      })}>确认发送一次</button>
    </section>}
    {attempt && attempt.status !== 'preview' && <p role="status">{status[attempt.status] ?? attempt.status} {attempt.detail}{unsafe && <button type="button" disabled={locked} onClick={() => void run(async () => {
      const found = await request<Attempt>(`/message-attempts/${attempt.id}`)
      setAttempt(found.status === 'preview' ? { ...found, status: 'unknown', detail: '未查到确认结果；请到 BOSS 核对。' } : found)
    })}>查询结果</button>}</p>}
    {busy && <p role="status">处理中…</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
