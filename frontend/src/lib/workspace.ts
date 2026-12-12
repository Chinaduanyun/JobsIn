import type { Job, JobAnalysis, Resume } from '@/types'
export type Stage = 'new' | 'saved' | 'contacted' | 'interview' | 'closed'
export const stages: Record<Stage, string> = {new:'待评估',saved:'已收藏',contacted:'已沟通（手动）',interview:'面试中',closed:'已结束'}
export type WorkspaceJob = Job & {stage: Stage; note?:string; analysis: JobAnalysis | null; analysis_freshness?: 'current'|'stale'|'unknown'}
export interface WorkspaceTask {id:string;kind:string;status:string;progress:number;total:number;error?:string;created_at:string;result?:Record<string, unknown>}
export interface Status {extension:{connected:boolean;logged_in:boolean;security_check?:boolean};resume_ready:boolean;ai_configured:boolean;counts:{jobs:number;analyzed:number;saved:number};tasks:WorkspaceTask[];agent:{cli:boolean;mcp:boolean}}
export interface Profile {resume:Resume|null;preferences:{city:string;salary_min:number;keywords:string;exclude_keywords:string;remote_only:boolean}}
export async function workspaceRequest<T>(path:string, options?:RequestInit):Promise<T> {
 const response = await fetch('/api/workspace'+path,{...options,headers:{'Content-Type':'application/json'}})
 if(!response.ok) {const text=await response.text();throw new Error(text || `请求失败 (${response.status})`)}
 return response.json()
}
export const activeTask = (task:WorkspaceTask) => ['pending','queued','running'].includes(task.status)
