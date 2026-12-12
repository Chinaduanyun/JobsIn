import {useEffect,useRef,useState} from 'react'
import {Link,useSearchParams} from 'react-router-dom'
import {workspaceRequest,stages,activeTask,type Stage,type WorkspaceJob,type WorkspaceTask} from '@/lib/workspace'
import JobFacts, {ScoreBreakdown} from '@/components/JobFacts'
import type {Opportunity} from '@/lib/discovery'
import {facts,displayTime} from '@/lib/display'
import JobGreetingSend from '@/components/JobGreetingSend'
import './job-actions.css'

export default function WorkspacePage({pipeline=false}:{pipeline?:boolean}){
 const [params,setParams]=useSearchParams(),[keyword,setKeyword]=useState(params.get('keyword')||''),[stage,setStage]=useState(params.get('stage')||''),[page,setPage]=useState(1)
 const [items,setItems]=useState<WorkspaceJob[]>([]),[total,setTotal]=useState(0),[loading,setLoading]=useState(false),[error,setError]=useState(''),[revision,refresh]=useState(0)
 const selected=Number(params.get('job'))||null
 useEffect(()=>{const controller=new AbortController();setLoading(true);setError('');workspaceRequest<{items:WorkspaceJob[];total:number}>(`/jobs?${new URLSearchParams({keyword:params.get('keyword')||'',stage,page:String(page),size:'30'})}`,{signal:controller.signal}).then(d=>{setItems(d.items);setTotal(d.total)}).catch(e=>{if(!controller.signal.aborted)setError(String(e))}).finally(()=>{if(!controller.signal.aborted)setLoading(false)});return()=>controller.abort()},[params.get('keyword'),stage,page,revision])
 const choose=(id:number|null)=>setParams(p=>{const n=new URLSearchParams(p);if(id)n.set('job',String(id));else n.delete('job');return n})
 return <>
  <header className="page-head"><h1>{pipeline?'求职进展':'岗位工作台'}</h1><Link className="primary-link" to="/tasks">采集岗位</Link></header>
  <form className="workspace-filters" onSubmit={e=>{e.preventDefault();setPage(1);setParams(p=>{const n=new URLSearchParams(p);n.set('keyword',keyword);return n})}}>
   <label>搜索岗位 / 公司<input value={keyword} onChange={e=>setKeyword(e.target.value)} placeholder="输入关键词"/></label>
   <label>求职阶段<select value={stage} onChange={e=>{setStage(e.target.value);setPage(1);setParams(p=>{const n=new URLSearchParams(p);n.set('stage',e.target.value);return n})}}><option value="">全部阶段</option>{Object.entries(stages).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
   <button type="submit">搜索</button><button type="button" onClick={()=>refresh(x=>x+1)}>刷新</button>
  </form>
  {error&&<p role="alert" className="feedback error">{error}</p>}
  <div className={`jobs-split ${selected?'has-selection':''}`}>
   <section className="surface job-list" aria-label="岗位列表">
    <p className="muted" role="status">{loading?'正在加载…':`${total} 个本地岗位 / 第 ${page} 页`}</p>
    {!loading&&!items.length&&<p>没有符合条件的岗位。调整筛选，或先创建采集任务。</p>}
    {items.map(job=><button className={`job-card ${selected===job.id?'selected':''}`} key={job.id} onClick={()=>choose(job.id)} aria-pressed={selected===job.id}>
     <span className="job-title">{job.title}</span><strong className="salary">{job.salary||'薪资未提供'}</strong><span>{job.company}</span><small>{facts(job.city,job.experience,job.education)}</small><small>{stages[job.stage]||job.stage}{job.analysis?` / 分析 ${Math.round(job.analysis.overall_score * 100)} 分`:' / 尚未分析'}</small>
    </button>)}
    <div className="pagination"><button disabled={page===1||loading} onClick={()=>setPage(p=>p-1)}>上一页</button><button disabled={page*30>=total||loading} onClick={()=>setPage(p=>p+1)}>下一页</button></div>
   </section>
   {selected?<JobPanel key={selected} id={selected} seed={items.find(j=>j.id===selected)} close={()=>choose(null)} updated={()=>refresh(x=>x+1)}/>:<section className="surface empty-detail"><h2>选择一个岗位</h2><p>查看匹配依据、记录进展，或准备沟通草稿。</p></section>}
  </div>
 </>
}

function openingLine(title:string){return `您好，我对贵公司的${title.trim().slice(0,80)}岗位很感兴趣。想了解一下，这个岗位入职后最先需要解决的问题是什么？`}
type Action='analyze'|'greeting'|'note'|'stage'
const labels:Record<Action,string>={analyze:'分析岗位',greeting:'开始沟通',note:'备注',stage:'求职阶段'}
function JobPanel({id,seed,close,updated}:{id:number;seed?:WorkspaceJob;close:()=>void;updated:()=>void}){
 const [job,setJob]=useState<Opportunity|undefined>(seed),[draft,setDraft]=useState(seed?.analysis_freshness==='current'?seed.analysis?.greeting_text||'':'')
 const [task,setTask]=useState<WorkspaceTask|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[saving,setSaving]=useState(false)
 const [action,setAction]=useState<Action|null>(null),[note,setNote]=useState(''),[nextStage,setNextStage]=useState<Stage>('new')
 const [returning,setReturning]=useState(false)
 const edited=useRef(false), firstContact=useRef(false), chain=useRef(false)
 const alive=useRef(true),dialog=useRef<HTMLDialogElement>(null),draftBox=useRef<HTMLTextAreaElement>(null)
 const busy=saving||!!(task&&activeTask(task)),analysis=job?.analysis
 useEffect(()=>{alive.current=true;const c=new AbortController();workspaceRequest<Opportunity>('/jobs/'+id,{signal:c.signal}).then(found=>{if(!c.signal.aborted){setJob(found);if(!edited.current)setDraft(found.analysis_freshness==='current'&&found.analysis?.greeting_text?found.analysis.greeting_text:firstContact.current?openingLine(found.title):'')}}).catch(e=>{if(!c.signal.aborted)setError(String(e))});return()=>{alive.current=false;c.abort()}},[id])
 useEffect(()=>{if(action)dialog.current?.showModal();else dialog.current?.close()},[action])
 useEffect(()=>{
  if(!task||!activeTask(task))return
  let stopped=false
  const timer=setTimeout(async()=>{
   try{
    const next=await workspaceRequest<WorkspaceTask>('/tasks/'+encodeURIComponent(task.id))
    if(stopped)return
    if(!activeTask(next)){
     if(next.error)setError(next.error)
     else if(next.status==='completed'){
      const found=await workspaceRequest<Opportunity>('/jobs/'+id)
      if(stopped)return
      setJob(found);setNotice(task.kind==='greeting'?'草稿已生成，可在下方编辑和复制。':'分析已更新。')
      if(task.kind==='analyze' && chain.current){
       chain.current=false
       setTask(next)
       if(found.analysis_freshness!=='current'){setError('档案已变化，请确认分析结果后再拟稿。');return}
       setSaving(true)
       try{
        const queued=await workspaceRequest<{task_id:string}>('/greeting',{method:'POST',body:JSON.stringify({job_id:id,force:false})})
        if(alive.current)setTask({id:queued.task_id,kind:'greeting',status:'pending',progress:0,total:1,created_at:''})
       }catch(e){if(alive.current)setError(String(e))}finally{if(alive.current)setSaving(false)}
       return
      }
      if(task.kind==='greeting'){setDraft(String(next.result?.greeting_text||found.analysis?.greeting_text||''));draftBox.current?.scrollIntoView({behavior:'smooth',block:'center'})}
      updated()
     }
    }
    if(!stopped)setTask(next)
   }catch(e){if(!stopped){setError(String(e));setTask({...task})}}
  },1800)
  return()=>{stopped=true;clearTimeout(timer)}
 },[task,id])
 function open(kind:Action){setReturning(false);setNotice('');setError('');setNote(job?.note||'');setNextStage(job?.stage||'new');setAction(kind)}
 async function refreshProgress(){
  try{
   const found=await workspaceRequest<Opportunity>('/jobs/'+id)
   if(alive.current){setJob(found);updated()}
  }catch{if(alive.current)setError('发送结果已保留，刷新后可查看最新进度。')}
 }
 function prepareFirst(){
  firstContact.current=true
  if(job && !edited.current && !draft.trim())setDraft(openingLine(job.title))
 }
 async function confirm(){
  if(!job||!action)return
  setSaving(true);setError('');setNotice('')
  try{
   if(action==='analyze'||action==='greeting'){
    chain.current=action==='greeting' && job.analysis_freshness!=='current'
    const kind=chain.current?'analyze':action
    const t=await workspaceRequest<{task_id:string}>('/'+kind,{method:'POST',body:JSON.stringify({job_id:id,force:!chain.current && (kind==='analyze'?!!analysis:!!draft)})})
    if(alive.current)setTask({id:t.task_id,kind,status:'pending',progress:0,total:1,created_at:''})
   }else{
    const patch=action==='note'?{note}:{stage:nextStage}
    await workspaceRequest('/jobs/'+id,{method:'PATCH',body:JSON.stringify(patch)})
    if(alive.current){setJob({...job,...patch});setNotice('已保存');updated()}
   }
   if(alive.current&&action!=='greeting')setAction(null)
  }catch(e){if(alive.current)setError(String(e))}finally{if(alive.current)setSaving(false)}
 }
 return <section className="surface job-detail" aria-label="岗位详情">
  <div className="job-toolbar">
   <button className="mobile-back-list" onClick={close}>← 列表</button>
   <h2 className="job-toolbar-title" title={job?.title}>{job?.title||'正在读取…'}</h2>
   <div className="job-toolbar-actions">{(Object.keys(labels) as Action[]).map(kind=><button key={kind} disabled={!job||busy} className={kind==='analyze'&&job?.analysis_freshness==='current'?'analyzed-action':undefined} title={kind==='analyze'&&job?.analysis_freshness==='current'?'已有当前分析，点击可重新分析':undefined} onClick={()=>open(kind)}>{kind==='analyze'&&job?.analysis_freshness==='current'?'已分析':kind==='stage'&&job?stages[job.stage]||labels[kind]:labels[kind]}</button>)}</div>
  </div>
  {error&&!action&&<p className="feedback error" role="alert">{error}</p>}
  {notice&&<p className="feedback" role="status">{notice}</p>}
  {task&&activeTask(task)&&<div className="feedback task-inline" role="status"><span>{task.kind==='analyze'?'岗位分析':'沟通草稿'}{task.status==='pending'?'等待评分队列…':'正在生成…'}</span><button onClick={async()=>{try{const t=await workspaceRequest<WorkspaceTask>('/tasks/'+encodeURIComponent(task.id)+'/cancel',{method:'POST'});if(alive.current)setTask(t)}catch(e){if(alive.current)setError(String(e))}}}>取消任务</button></div>}
  {!job?<p>正在读取岗位…</p>:<>
   <div className="job-meta-compact"><strong className="salary">{job.salary}</strong>{facts(job.company,job.city)&&<span>{facts(job.company,job.city)}</span>}<span>{facts(job.experience,job.education)}</span>{job.collected_at&&<small className="muted">{job.platform==='manual'?'手动保存':'采集'}：{displayTime(job.collected_at)}</small>}{/^https?:\/\//i.test(job.url)&&<a className="text-link" href={job.url} target="_blank" rel="noreferrer">原始岗位 ↗</a>}</div>
   {!!job.note&&<p className="job-note">备注：{job.note}</p>}
   <JobFacts job={job}/>
   {analysis&&<section className="job-analysis"><h3>匹配分析 <strong>{Math.round(analysis.overall_score*100)} / 100</strong></h3><p className="muted">{job.analysis_freshness==='current'?'基于当前岗位与档案':'档案或输入已变化，请重新分析'} / {displayTime(analysis.created_at)}</p><p className="job-description">{analysis.suggestion}</p><ScoreBreakdown json={analysis.scores_json}/></section>}
   <hr/><h3>岗位原文</h3><p className="job-description">{job.description.trim()||'尚无岗位描述。'}</p>
   <hr/><section className="draft-section"><h3>沟通草稿</h3><p className="muted">草稿可以直接编辑，准备沟通时会一起带过去。</p><textarea aria-label="沟通草稿" ref={draftBox} rows={7} disabled={busy} value={draft} onChange={e=>{edited.current=true;setDraft(e.target.value)}} placeholder="尚未生成草稿"/><button className="primary-button" disabled={busy} onClick={()=>open('greeting')}>用这份草稿沟通</button>{' '}<button disabled={!draft} onClick={async()=>{try{await navigator.clipboard.writeText(draft);setNotice('草稿已复制')}catch{setError('复制失败，请选择文本手动复制。')}}}>复制草稿</button></section>
  </>}
  <dialog ref={dialog} className="job-action-dialog" onCancel={e=>{if(saving)e.preventDefault();else setAction(null)}} onClose={()=>setAction(null)}>
   <form onSubmit={e=>{e.preventDefault();if(action!=='greeting')void confirm()}}>
    <div className="dialog-heading"><h2>{action?labels[action]:''}</h2><button type="button" aria-label="关闭弹窗" disabled={saving} onClick={()=>setAction(null)}>×</button></div>
    <p className="muted">{job?.title}</p>
    {action==='analyze'&&<p>{analysis?(job?.analysis_freshness==='current'?'已有当前档案的分析结果，再次分析将重新调用模型。':'已有分析已过期，将按最新档案重新分析。'):'将根据已保存的简历与偏好分析这个岗位。'}</p>}
    {action==='greeting'&&job&&<><p>{facts(job.company,job.hr_name)}</p><details open={!returning} className="contact-draft"><summary>{returning?'查看或编辑已保存的开场白':'沟通草稿'}</summary><label>发给招聘者的草稿<textarea rows={6} maxLength={1500} value={draft} onChange={e=>{edited.current=true;setDraft(e.target.value);setNotice('')}} disabled={busy} placeholder="写一句开场白，或根据岗位分析生成草稿"/></label><div className="draft-options"><button type="button" disabled={busy} onClick={()=>void confirm()}>{busy?(task?.kind==='analyze'?'正在分析岗位…':'处理中…'):job.analysis_freshness!=='current'?'分析并生成开场白':draft?'用 AI 改写':'AI 生成草稿'}</button><button type="button" disabled={busy||!draft.trim()} onClick={async()=>{try{await navigator.clipboard.writeText(draft);setError('');setNotice('草稿已复制')}catch{setError('请选中草稿手动复制。')}}}>复制草稿</button>{notice==='草稿已复制'&&<small role="status">已复制</small>}</div>{job.analysis_freshness!=='current'&&<p className="muted">可直接编辑。选择「分析并生成开场白」会依次调用模型分析岗位和拟稿，可能产生费用。</p>}</details>{job.platform==='boss'&&<JobGreetingSend key={id} id={id} url={job.url} text={draft} disabled={busy} onSending={setSaving} recruiter={job.hr_name} onSent={()=>void refreshProgress()} onFirst={prepareFirst} onReturning={()=>setReturning(true)}/>}</>}
    {action==='note'&&<label>备注<textarea autoFocus rows={5} value={note} onChange={e=>setNote(e.target.value)} /></label>}
    {action==='stage'&&<label>求职阶段<select value={nextStage} onChange={e=>setNextStage(e.target.value as Stage)}>{Object.entries(stages).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>}
    {error&&<p className="feedback error" role="alert">{error}</p>}
    <div className="dialog-footer"><button type="button" disabled={saving} onClick={()=>setAction(null)}>取消</button>{action!=='greeting'&&<button className="primary-button" disabled={saving}>{saving?'处理中…':action==='analyze'?'确认分析':'保存'}</button>}</div>
   </form>
  </dialog>
 </section>
}
