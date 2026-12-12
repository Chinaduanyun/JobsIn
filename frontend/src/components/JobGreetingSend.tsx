import { useEffect, useRef, useState } from 'react'
import { ChatFallback, ChatReview } from './ChatReview'
import { matchesReview, resolveAttempt, type Attempt, type Recipient } from './chatAttempt'

type Props = { id: number; text: string; url: string; disabled: boolean; onSending: (busy: boolean) => void; recruiter: string }
type Snapshot = Recipient & { review_token: string; last_attempt: Attempt | null }

async function post<T>(path: string, body: object): Promise<T> {
  const response = await fetch(path, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body), redirect: 'error' })
  const data = await response.json()
  if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : '无法核实对应会话。')
  return data
}

export default function JobGreetingSend({ id, text, url, disabled, onSending, recruiter }: Props) {
  const [attempt, setAttempt] = useState<Attempt>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const guard = useRef(false)
  const base = `/api/jobs/${id}/chat/`
  const preview = attempt?.status === 'preview'
  const unsafe = attempt?.status === 'sending' || attempt?.status === 'unknown'
  if (preview && (attempt.text !== text || attempt.recruiter.trim() !== recruiter?.trim())) setAttempt(undefined)

  useEffect(() => {
    const controller = new AbortController()
    fetch(base + 'attempt', { signal: controller.signal, redirect: 'error', cache: 'no-store' })
      .then(r => r.ok ? r.json() : null).then((last: Attempt | null) => {
        if (!controller.signal.aborted && last && ['unknown', 'sending'].includes(last.status)) setAttempt(prior => prior ?? last)
      }).catch(() => { /* Sync also checks the conversation's history before preview. */ })
    return () => controller.abort()
  }, [base])

  async function run(action: () => Promise<void>) {
    if (guard.current || disabled) return
    guard.current = true; setBusy(true); onSending(true); setError('')
    try { await action() }
    finally { guard.current = false; setBusy(false); onSending(false) }
  }

  async function prepare() {
    if (unsafe || !text.trim()) return
    try {
      const snap = await post<Snapshot>(base + 'sync', {})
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
    {!unsafe && attempt?.status !== 'sent' && <p>请先在 BOSS 手动选中这个岗位的已有会话，只保留一个聊天标签页。无法核实时，可复制草稿，到原岗位核对。</p>}
    {!preview && !unsafe && attempt?.status !== 'sent' && <button type="button" className="primary-button" disabled={disabled || busy || !text.trim()} onClick={() => void run(prepare)}>核对收件人并预览（不发送）</button>}
    {attempt && <ChatReview attempt={attempt} disabled={disabled || busy} onResolve={() => void run(async () => {
      if (preview) setAttempt({ ...attempt, status: 'sending' })
      setAttempt(await resolveAttempt(attempt, preview))
    })} />}
    {error && <p role="alert">{error}</p>}
    {!busy && <ChatFallback key={text} text={unsafe || attempt?.status === 'sent' ? '' : text} url={url} />}
  </div>
}
