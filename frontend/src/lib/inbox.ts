import type { Attempt, Recipient } from '@/components/chatAttempt'

export type Item = {
  in_latest_sync: boolean; conversation_id: string; recruiter: string; company: string
  sender: string; time: string; preview: string; unread: boolean | null; pending_reply: boolean | null
  synced_at: number; has_messages: boolean
}
export type Draft = {reply:string; basis:string; needs_confirmation:string}
export type Opened = {
  review_token:string; summary:Item; last_attempt:Attempt|null; can_send?:boolean
  snapshot: Recipient & {complete:boolean; messages:{id:string; direction:string; text:string; truncated:boolean}[]}
}
export type Prepared = {conversation_id:string; anchor:string; draft?:Draft; error?:string}
export type Bridge = {connected:boolean; version:string; logged_in:boolean; security_check:boolean}
export const chatURL = 'https://www.zhipin.com/web/geek/chat'
export const pageSupported = (bridge?:Bridge) => !!bridge?.connected && ['1.6.17','1.6.18','1.6.19','1.6.20'].includes(bridge.version)
export function connection(bridge?:Bridge) {
  if (!bridge) return '正在检查连接'
  if (!bridge.connected) return '扩展未连接'
  if (bridge.security_check) return '等待安全验证'
  if (!bridge.logged_in) return 'BOSS 未登录'
  if (!pageSupported(bridge)) return '扩展待更新'
  return 'BOSS 已连接'
}
export async function request<T>(path:string, body?:object, signal?:AbortSignal):Promise<T> {
  const response = await fetch('/api'+path,{redirect:'error',cache:'no-store',signal,
    ...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})})
  const data=await response.json().catch(()=>null)
  if (!response.ok || data===null) {
    const detail=typeof data?.detail==='string'?data.detail:'请求未完成，请检查本机工作台。'
    if (/Receiving end does not exist|message port closed/i.test(detail)) throw new Error('请刷新 BOSS 聊天页，加载新的扩展后再同步。')
    throw new Error(detail)
  }
  return data
}
