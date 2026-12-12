import type {WorkspaceJob} from './workspace'
export interface DiscoveryRun {mode?:'existing'|'collect';id:string;status:string;error:string;keywords:string[];collected:number;queued:number;completed:number;failed:number;excluded:number;created_at:string}
export interface Opportunity extends WorkspaceJob {structured?:{salary_min:number|null;salary_max:number|null;months:number|null;missing_fields:string[];tags:string[]};screening?:{status:string;reasons:string[];unknowns:string[];matches?:string[]};recommendation?:{label:string;reasons:string[]}}
export const discoveryActive=(r:DiscoveryRun)=>['pending','collecting','analyzing'].includes(r.status)
export const runLabels:Record<string,string>={pending:'等待开始',collecting:'正在寻找岗位',analyzing:'正在评分',completed:'已完成',failed:'需要处理',cancelled:'已停止',interrupted:'执行中断'}
export async function discoveryRequest<T>(path:string,options?:RequestInit):Promise<T>{
 const response=await fetch('/api/discovery'+path,{...options,headers:{'Content-Type':'application/json'}})
 if(!response.ok){let message='请求失败';try{const body=await response.json();message=typeof body.detail==='string'?body.detail:JSON.stringify(body.detail)}catch{/* retain generic error */}throw new Error(message)}
 return response.json()
}
