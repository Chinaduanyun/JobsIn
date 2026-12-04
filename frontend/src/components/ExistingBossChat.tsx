import { useEffect, useRef, useState } from 'react'
import { saveWorkspaceKey, workspaceHeaders, workspaceKey } from '@/lib/localAuth'

type Attempt = { id: string; status: string; text: string; detail: string; recruiter: string; recruiter_id: string; company: string; job_title: string; anchor: string; expires_at: number }
type Snapshot = { review_token: string; conversation_id: string; anchor: string; recruiter: string; recruiter_id: string; company: string; job_title: string; complete: boolean; messages: { id: string; direction: string; text: string; truncated: boolean }[]; last_attempt: Attempt | null }
const outcomes: Record<string, string> = { preview: '待确认', sending: '正在核实发送结果', sent: '页面显示已发送（不代表已读）', failed: '未发送', unknown: '结果未知，请到 BOSS 核对，勿重发', expired: '预览已过期' }

async function request<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api' + path, {redirect: 'error', headers: workspaceHeaders(), signal,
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
  const [keyInput, setKeyInput] = useState('')
  const [showPairing, setShowPairing] = useState(false)
  const [paired, setPaired] = useState(() => Boolean(workspaceKey()))
  useEffect(() => {
    if (!paired) return
    const controller = new AbortController()
    request<Attempt | null>(base + 'attempt', undefined, controller.signal).then(result => {
      if (!controller.signal.aborted && result) setAttempt(previous => previous ?? result)
    }).catch(e => { if (!controller.signal.aborted) setError(String(e.message)) })
    return () => controller.abort()
  }, [base, paired])
  const target = { review_token: snap?.review_token, conversation_id: snap?.conversation_id, anchor: snap?.anchor }
  const locked = disabled || busy || !paired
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
    {paired && <button type="button" disabled={disabled || busy} onClick={() => setShowPairing(!showPairing)}>更换工作台密钥</button>}
    {(!paired || showPairing) && <div>
    <label>本机工作台密钥（workspace.key） <input type="password" autoComplete="off" value={keyInput} onChange={e => setKeyInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} /></label>
    <button type="button" disabled={disabled || busy} onClick={() => {
      try {
        saveWorkspaceKey(keyInput)
        setKeyInput(''); setShowPairing(false); setError(''); setPaired(true)
        void run(async () => {
          const prior = await request<Attempt | null>(base + 'attempt')
          if (prior) setAttempt(prior)
        })
      } catch (e) { setError(e instanceof Error ? e.message : '配对失败') }
    }}>配对本机工作台</button>
    </div>}
    <p>先在 BOSS 手动打开与所选岗位对应的会话，只保留一个聊天标签页。同步不会打开聊天或发送消息。</p>
    <button type="button" disabled={locked} onClick={() => void run(async () => {
      setSnap(undefined); setAttempt(previous => previous?.status === 'preview' ? undefined : previous); setText(''); setAdvice('')
      const current = await request<Snapshot>(base + 'sync', {})
      setSnap(current); if (current.last_attempt) setAttempt(current.last_attempt)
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
        setAttempt(await request<Attempt>(base + 'send-preview', { ...target, text }))
      })}>预览发送</button>
    </>}
    {attempt?.status === 'preview' && <div>
      <p>收件人：{attempt.recruiter}（{attempt.recruiter_id}） · {attempt.company} · {attempt.job_title}</p>
      <p>有效至 {new Date(attempt.expires_at * 1000).toLocaleTimeString()} · 最新消息 {attempt.anchor}</p>
      <p style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>{attempt.text}</p>
      <button type="button" disabled={locked || attempt.text !== text} onClick={() => void run(async () => {
        if (Date.now() >= attempt.expires_at * 1000) { setAttempt({ ...attempt, status: 'expired' }); return }
        setAttempt({ ...attempt, status: 'sending', detail: '' })
        try { setAttempt(await request<Attempt>(`/message-attempts/${attempt.id}/confirm`, {})) }
        catch (e) { setAttempt({ ...attempt, status: 'unknown', detail: '' }); throw e }
      })}>确认发送一次</button>
    </div>}
    {attempt && attempt.status !== 'preview' && <p role="status">{outcomes[attempt.status] ?? attempt.status} {attempt.detail}
      {unsafe && <button type="button" disabled={locked} onClick={() => void run(async () => {
        const found = await request<Attempt>(`/message-attempts/${attempt.id}`)
        if (found.status === 'preview') setAttempt({ ...found, status: 'unknown', detail: '未查到确认结果；请到 BOSS 核对。' })
        else setAttempt(found)
      })}>查询结果</button>}
    </p>}
    {busy && <p role="status">处理中…</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
