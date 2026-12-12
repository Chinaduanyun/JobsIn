import { useState } from 'react'
import type { Attempt } from './chatAttempt'
import ReceiptFollowUp from './ReceiptFollowUp'

const labels: Record<string, string> = {
  preview: '请核对收件人和完整正文，确认后才会发送。',
  sending: '正在核实发送结果，请勿重复发送。',
  sent: 'BOSS 页面显示已发送，不代表已读。',
  failed: '未发送。', expired: '预览已过期，请重新核对。',
  unknown: '发送结果未知。请到 BOSS 核对，不要重发。',
}

export function ChatReview({ attempt, disabled, onResolve }: {
  attempt: Attempt; disabled: boolean; onResolve: () => void
}) {
  const preview = attempt.status === 'preview'
  return <section style={{ overflowWrap: 'anywhere' }}>
    <h3>{preview ? '发送预览' : '发送记录'}</h3>
    <p>收件人：<bdi>{attempt.recruiter}</bdi>（{attempt.recruiter_id}） · {attempt.company} · {attempt.job_title}</p>
    <p>正文：</p><blockquote style={{ whiteSpace: 'break-spaces', userSelect: 'text' }}>{attempt.text}</blockquote>
    <p role="status">{labels[attempt.status] ?? labels.unknown} {attempt.status === 'failed' && attempt.detail}</p>
    {attempt.status==='sent' && attempt.receipt_id && <ReceiptFollowUp key={attempt.id} id={attempt.id}/>}
    {preview && <>
      <p>有效至 {new Date(attempt.expires_at * 1000).toLocaleTimeString()} · 最新消息 {attempt.anchor}</p>
      <button className="primary-button" type="button" disabled={disabled} onClick={onResolve}>确认发送一次</button>
    </>}
    {['unknown', 'sending'].includes(attempt.status) && <button type="button" disabled={disabled} onClick={onResolve}>仅查询结果（不重发）</button>}
  </section>
}

export function ChatFallback({ text, url = '' }: { text: string; url?: string }) {
  const [notice, setNotice] = useState('')
  const job = /^https:\/\/www\.zhipin\.com\/job_detail\//.test(url)
  return <div>
    {text.trim() && <button type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(text); setNotice('已复制，没有发送消息。') }
      catch { setNotice('请选中正文手动复制。') }
    }}>复制草稿</button>}{' '}
    <a className="text-link" href={job ? url : 'https://www.zhipin.com/web/geek/chat'} target="_blank" rel="noreferrer">{job ? '打开 BOSS 原岗位' : '打开 BOSS 聊天页'} ↗</a>
    {notice && <p role="status">{notice}</p>}
  </div>
}
