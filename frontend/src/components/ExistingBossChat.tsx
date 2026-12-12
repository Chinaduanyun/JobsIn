import { useEffect, useRef, useState } from 'react'

import { ChatFallback, ChatReview } from './ChatReview'
import { matchesReview, resolveAttempt, type Attempt } from './chatAttempt'
type Snapshot = { review_token: string; conversation_id: string; anchor: string; recruiter: string; recruiter_id: string; company: string; job_title: string; complete: boolean; messages: { id: string; direction: string; text: string; truncated: boolean }[]; last_attempt: Attempt | null }


async function request<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api' + path, {redirect: 'error', headers: {'Content-Type':'application/json'}, signal,
    ...(body === undefined ? {} : {method: 'POST', body: JSON.stringify(body)}),
  })
  const data = await response.json()
  if (!response.ok || (!data && !(data === null && path.endsWith('/attempt') && body === undefined))) throw new Error(typeof data?.detail === 'string' ? data.detail : '请求未完成，请检查本地服务。')
  return data
}

export function ExistingBossChat({ jobId, disabled }: { jobId: number; disabled: boolean }) {
  const [snap, setSnap] = useState<Snapshot>()
  const [text, setText] = useState('')
  const [advice, setAdvice] = useState('')
  const [attempt, setAttempt] = useState<Attempt>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const guard = useRef(false)
  const base = `/jobs/${jobId}/chat/`
  useEffect(() => {
    const controller = new AbortController()
    request<Attempt | null>(base + 'attempt', undefined, controller.signal).then(result => {
      if (!controller.signal.aborted && result) setAttempt(previous => previous ?? result)
    }).catch(e => { if (!controller.signal.aborted) setError(String(e.message)) })
    return () => controller.abort()
  }, [base])
  const target = { review_token: snap?.review_token, conversation_id: snap?.conversation_id, anchor: snap?.anchor }
  const locked = disabled || busy
  const unsafe = attempt?.status === 'unknown' || attempt?.status === 'sending'
  async function run(fn: () => Promise<void>) {
    if (guard.current || disabled) return
    guard.current = true
    setBusy(true); setError('')
    try { await fn() } catch (e) { setError(e instanceof Error ? e.message : '请求失败') }
    finally { guard.current = false; setBusy(false) }
  }
  return <section>
    <h3>已有 BOSS 会话</h3>

    <p>先在 BOSS 手动打开与所选岗位对应的会话，只保留一个聊天标签页。同步不会打开聊天或发送消息。</p>
    <button type="button" disabled={locked} onClick={() => void run(async () => {
      setAttempt(previous => previous?.status === 'preview' ? undefined : previous)
      const current = await request<Snapshot>(base + 'sync', {})
      setSnap(current); setText(''); setAdvice(''); setAttempt(current.last_attempt ?? undefined)
    })}>同步并绑定所选岗位</button>
    {snap && <>
      <p>{snap.company} · {snap.job_title} · {snap.recruiter}（{snap.recruiter_id}）</p>
      <details><summary>最近消息（{snap.complete ? '完整' : '不完整，仅同步最近可核实消息'}）</summary>
        {snap.messages.map(m => <p key={m.id} style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>{m.direction === 'outgoing' ? '我：' : '对方：'}{m.text}{m.truncated ? '…（截断）' : ''}</p>)}
      </details>
      <button type="button" disabled={locked || unsafe} onClick={() => void run(async () => {
        if (attempt?.status === 'preview') setAttempt(undefined)
        const result = await request<{ reply: string; basis: string; needs_confirmation: string }>(base + 'reply-draft', target)
        setText(result.reply); setAdvice(`依据：${result.basis}；待确认：${result.needs_confirmation}`)
      })}>生成 AI 回复草稿</button>
      <p className="muted">生成草稿会将当前简历、岗位、偏好及上述有限对话发给已配置的 AI；不会发送聊天消息。回复前请核对事实及承诺。</p>
      {advice && <p>{advice}</p>}
      <label>回复正文<textarea maxLength={1500} rows={4} value={text} disabled={locked || unsafe} onChange={e => {
        setText(e.target.value); if (attempt?.status === 'preview') setAttempt(undefined)
      }} /></label>
      <button type="button" disabled={locked || unsafe || !text.trim()} onClick={() => void run(async () => {
        if (attempt?.status === 'preview') setAttempt(undefined)
        const review = await request<Attempt>(base + 'send-preview', { ...target, text })
        if (review.status !== 'preview' || !matchesReview(review, snap, text)) throw new Error('预览与当前会话或正文不一致，请重新同步。')
        setAttempt(review)
      })}>预览发送</button>
    </>}
    {attempt && <ChatReview attempt={attempt} disabled={locked} onResolve={() => void run(async () => {
      const confirm = attempt.status === 'preview'
      if (confirm) setAttempt({ ...attempt, status: 'sending' })
      const result = await resolveAttempt(attempt, confirm)
      setAttempt(result)
      if (result.status === 'sent') { setSnap(undefined); setText(''); setAdvice('') }
    })} />}
    {!busy && <ChatFallback key={text} text={unsafe ? '' : text} />}
    {busy && <p role="status">处理中…</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
