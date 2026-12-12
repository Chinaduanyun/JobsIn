import test from 'node:test'
import assert from 'node:assert/strict'
import { matchesReview, resolveAttempt } from '../src/components/chatAttempt.ts'

const preview = { id: 'a', status: 'preview', expires_at: Date.now()/1000 + 90, anchor: 'm1',
  conversation_id: 'c', recruiter_id: 'r', recruiter: 'HR', company: 'Company', job_title: 'Dev', text: ' hello\n  there ' }

test('review requires exact recipient, anchor and whitespace', () => {
  assert.ok(matchesReview(preview, preview, preview.text))
  assert.ok(!matchesReview(preview, preview, preview.text.trim()))
  for (const key of ['recruiter_id', 'anchor', 'company', 'conversation_id']) {
    assert.ok(!matchesReview(preview, { ...preview, [key]: 'other' }, preview.text))
  }
})

test('lost response locks confirmation; lookup is GET only and cannot restore preview', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, { method }) => {
    requests.push([url, method])
    if (method === 'POST') throw Error('lost')
    return Response.json(preview)
  })
  const lost = await resolveAttempt(preview, true)
  assert.equal(lost.status, 'unknown')
  assert.equal((await resolveAttempt(lost, true)).status, 'unknown')
  assert.equal((await resolveAttempt(lost, false)).status, 'unknown')
  assert.equal((await resolveAttempt({ ...preview, expires_at: 0 }, true)).status, 'expired')
  assert.deepEqual(requests, [['/api/message-attempts/a/confirm', 'POST'], ['/api/message-attempts/a', 'GET']])
})

test('only a matching returned receipt shows success', async t => {
  let result = { ...preview, status: 'sent' }
  t.mock.method(globalThis, 'fetch', async () => Response.json(result))
  assert.equal((await resolveAttempt(preview, true)).status, 'unknown')
  result = { ...result, receipt_id: 'm2', recruiter_id: 'other' }
  assert.equal((await resolveAttempt(preview, true)).status, 'unknown')
  result.recruiter_id = preview.recruiter_id
  assert.equal((await resolveAttempt(preview, true)).status, 'sent')
})
