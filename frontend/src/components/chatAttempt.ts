export type Recipient = { conversation_id: string; recruiter: string; recruiter_id: string; company: string; job_title: string; anchor: string }
export type Attempt = Recipient & { id: string; status: string; text: string; detail: string; expires_at: number; receipt_id: string }

export function matchesReview(attempt: Attempt, target: Recipient, text: string) {
  return !!attempt.id && attempt.text === text && attempt.conversation_id === target.conversation_id &&
    attempt.anchor === target.anchor && attempt.recruiter === target.recruiter && attempt.recruiter_id === target.recruiter_id &&
    attempt.company === target.company && attempt.job_title === target.job_title
}

// Only a bound receipt may turn a confirmation into a success. A lookup never confirms.
export async function resolveAttempt(attempt: Attempt, confirm: boolean): Promise<Attempt> {
  if (confirm && (attempt.status !== 'preview' || !(Date.now() < attempt.expires_at * 1000))) {
    return attempt.status === 'preview' ? { ...attempt, status: 'expired' } : attempt
  }
  try {
    const response = await fetch(`/api/message-attempts/${encodeURIComponent(attempt.id)}${confirm ? '/confirm' : ''}`, {
      method: confirm ? 'POST' : 'GET', redirect: 'error', cache: 'no-store',
    })
    if (response.ok) {
      const result: Attempt = await response.json()
      if (result.id === attempt.id && matchesReview(result, attempt, attempt.text) &&
          (['sending', 'failed', 'expired', 'unknown'].includes(result.status) ||
           (result.status === 'sent' && result.receipt_id?.trim() && result.receipt_id !== attempt.anchor))) return result
    }
  } catch { /* No automatic retries, including after a lost response. */ }
  return { ...attempt, status: 'unknown', detail: '' }
}
