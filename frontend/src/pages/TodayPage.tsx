import {useEffect,useState} from 'react'
import {JobGuidance} from '@/components/JobFacts'
import {Link} from 'react-router-dom'
import {ManualEntry, SetupSteps, setupSteps} from '@/components/StartHere'
import {ArrowRight, Search, RefreshCw, Pause, SlidersHorizontal} from 'lucide-react'
import {workspaceRequest,type Status,type Profile} from '@/lib/workspace'
import {discoveryRequest,discoveryActive,runLabels,type DiscoveryRun,type Opportunity} from '@/lib/discovery'

export default function TodayPage(){
 const [status,setStatus]=useState<Status|null>(null)
 const [profile,setProfile]=useState<Profile|null>(null)
 const [runs,setRuns]=useState<DiscoveryRun[]>([])
 const [items,setItems]=useState<Opportunity[]>([])
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 const [revision,refresh]=useState(0)
 const [advanced,setAdvanced]=useState(false)
 const [keywords,setKeywords]=useState('')
 const [city,setCity]=useState('')
 const [candidates,setCandidates]=useState<string[]>([])
 const [keywordDraft,setKeywordDraft]=useState('')
 const split=(value:string)=>[...new Set(value.split(/[,，、;；\n]+/).map(s=>s.trim()).filter(Boolean))]
 useEffect(()=>{const c=new AbortController();workspaceRequest<{items:{keyword:string}[]}>('/profile/suggestions',{signal:c.signal}).then(s=>setCandidates(s.items.map(i=>i.keyword))).catch(()=>{});return()=>c.abort()},[])
 useEffect(()=>{
  const controller=new AbortController();let timer:ReturnType<typeof setTimeout>
  async function load(){
   try{
    const [s,p,r,o]=await Promise.all([
     workspaceRequest<Status>('/status',{signal:controller.signal}),
     workspaceRequest<Profile>('/profile',{signal:controller.signal}),
     discoveryRequest<{items:DiscoveryRun[]}>('/runs',{signal:controller.signal}),
     discoveryRequest<{items:Opportunity[]}>('/opportunities?limit=12',{signal:controller.signal}),
    ])
    if(!controller.signal.aborted){setStatus(s);setProfile(p);setRuns(r.items);setItems(o.items);setError('')}
   }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'无法读取机会')}
   if(!controller.signal.aborted)timer=setTimeout(load,4000)
  }
  void load();return()=>{controller.abort();clearTimeout(timer)}
 },[revision])
 const active=runs.find(discoveryActive)
 const steps=status ? setupSteps(status) : []
 const ready=!!status && steps.slice(0,2).every(s=>s.done)
 const collectionReady=!!status && steps.every(s=>s.done)
 const empty=status?.counts.jobs===0
 const searchCity=(city||profile?.preferences.city||'').trim()
 const firstSearch=empty && collectionReady && !active
 const showSearch=advanced || firstSearch
 const selected=split(keywords)
 const choices=[...new Set([...split(profile?.preferences.keywords||''),...candidates,...selected])]
 const toggle=(word:string)=>{if(selected.includes(word))setKeywords(selected.filter(w=>w!==word).join('，'));else if(selected.length<3)setKeywords([...selected,word].join('，'))}
 function addKeyword(){const next=[...new Set([...selected,...split(keywordDraft)])];if(next.length>3){setError('每次采集最多选择三个关键词');return}setKeywords(next.join('，'));setKeywordDraft('')}

 async function start(mode:'existing'|'collect'){
  setBusy(true);setError('')
  try{
   if(mode==='collect'&&!selected.length)throw new Error('请先选择本次采集的关键词')
   const run=await discoveryRequest<DiscoveryRun>('/runs',{method:'POST',body:JSON.stringify(mode==='existing'?{mode}:{mode,keywords:selected,city:searchCity,max_pages:2,target_new_jobs:20,analyze_existing:false})})
   setRuns(prev=>[run,...prev]);refresh(x=>x+1)
  }catch(e){setError(e instanceof Error?e.message:'启动失败')}finally{setBusy(false)}
 }
 return <>
  <header className="page-head"><div><h1>今日机会</h1></div><button aria-label="刷新机会" onClick={()=>refresh(x=>x+1)}><RefreshCw size={16}/></button></header>
  {error&&<p className="feedback error" role="alert">{error}</p>}
  {!status && !error && <p role="status">正在检查工作台…</p>}
  {status && empty && !collectionReady && !active && <section className="surface start-here">
   <SetupSteps status={status} collect/>
   <aside><h2>从你的简历开始</h2><p>保存后，可以根据经历提取搜索方向。配置完成后再选岗位，不用手填整份招聘信息。</p><p>简历只保存在本机。使用云端 AI 时，所需内容会发送给你选择的服务商。</p></aside>
  </section>}
  {status && (!empty || firstSearch) && <section className="surface discovery-launch">
   <div className="discovery-goal"><div><span className="opportunity-kicker">求职目标</span><h2>{empty?'准备好了，选一个想找的方向' :`从 ${status?.counts.jobs ?? '…'} 个已有岗位中推荐`}</h2><p>{profile?.preferences.city||'城市未设置'}{profile?.preferences.salary_min?` · 月薪 ${profile.preferences.salary_min.toLocaleString()} 元起`:''}{profile?.preferences.remote_only?' · 排除明确要求到岗的岗位':''}</p></div><Link to="/profile">编辑目标 <ArrowRight size={14}/></Link></div>
   {!empty && !ready && status && !advanced && <SetupSteps status={status} collect={false}/>}
   {!empty && <p className="muted">只分析已保存的岗位，不会去 BOSS 搜索；已有的有效分析会直接复用。</p>}
   {!empty && <div className="discovery-actions"><button className="primary-button" disabled={empty||!ready||busy||!!active} onClick={()=>void start('existing')}><Search size={17}/>{busy?'正在启动…':active?'任务进行中':'分析已有岗位并推荐'}</button><button aria-expanded={advanced} onClick={()=>setAdvanced(v=>!v)}><SlidersHorizontal size={16}/>采集新岗位</button></div>}
   {firstSearch && choices.length===0 && <p className="muted">还没有意向关键词。<Link className="text-link" to="/profile#suggestions">根据简历获取建议</Link>，也可以直接输入岗位名称。</p>}
   {showSearch&&<section className="collection-options"><h3>去 BOSS 采集新岗位</h3><p className="muted">选择本次搜索的方向（{selected.length}/3），不会改动求职档案。</p><div className="keyword-choices">{choices.map(word=><button type="button" key={word} aria-pressed={selected.includes(word)} disabled={!selected.includes(word)&&selected.length>=3} onClick={()=>toggle(word)}>{word}{selected.includes(word)?' ✓':' ＋'}</button>)}</div><div className="action-row"><input aria-label="本次采集关键词" placeholder="手动补充关键词，回车添加" value={keywordDraft} onChange={e=>setKeywordDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();addKeyword()}}}/><button disabled={!keywordDraft.trim()} onClick={addKeyword}>添加</button></div><label>采集城市<input value={city} onChange={e=>setCity(e.target.value)} placeholder={profile?.preferences.city||'输入本次搜索城市'}/></label><p className="muted">每个方向最多扫描 2 页，本次总计最多收集 20 个新岗位，并分析本次采集结果。</p>{!empty&&!collectionReady&&status&&<SetupSteps status={status} collect/>}{(!selected.length||!searchCity)&&<p className="muted">{!selected.length?'先添加至少一个搜索关键词。':''}{!searchCity?'请填写采集城市。':''}</p>}<button className="primary-button" disabled={!collectionReady||busy||!!active||!selected.length||!searchCity} onClick={()=>void start('collect')}>开始采集并评分</button><Link className="text-link" to="/tasks">查看采集任务</Link></section>}
  </section>}
  {status && <div className="manual-shortcut"><ManualEntry/></div>}
  {runs[0]&&<section className="surface discovery-run" aria-label="本次发现进度"><div className="discovery-run-title"><strong>{runs[0].mode==='existing'&&runs[0].status==='collecting'?'正在筛选已有岗位':runLabels[runs[0].status]||runs[0].status}</strong><span>{runs[0].mode==='existing'?'已有岗位推荐':runs[0].keywords.join(' / ')}</span>{discoveryActive(runs[0])&&<button disabled={busy} onClick={async()=>{setBusy(true);try{await discoveryRequest('/runs/'+runs[0].id+'/cancel',{method:'POST'});refresh(x=>x+1)}catch(e){setError(String(e))}finally{setBusy(false)}}}><Pause size={14}/>停止本次任务</button>}</div><div className="discovery-counters">{runs[0].mode!=='existing'&&<span><b>{runs[0].collected}</b>新岗位</span>}<span><b>{runs[0].queued}</b>进入评分</span><span><b>{runs[0].completed}</b>已评分</span><span><b>{runs[0].excluded}</b>条件不符</span><span><b>{runs[0].failed}</b>需处理</span></div>{runs[0].error&&<p role="alert" className="feedback error">{runs[0].error}</p>}</section>}
  {status&&(!empty||active)&&<section className="opportunity-section"><div className="opportunity-section-head"><h2>值得进一步了解</h2><Link to="/jobs">全部岗位 <ArrowRight size={14}/></Link></div><p className="muted">能确认重复的岗位只展示一次，全部记录仍可在「全部岗位」查看。模型匹配分用于排序，不代表录用概率。</p>{items.length===0?<div className="surface opportunity-empty"><Search size={28}/><h3>{active?'正在分析机会':'还没有当前目标下的推荐'}</h3><p>{active?'通过条件筛选、完成评分的岗位会自动出现在这里。':'点击“分析已有岗位并推荐”，从已采集的岗位中筛选。没有合适岗位时，再展开“采集新岗位”。'}</p></div>:<div className="opportunity-grid">{items.map(job=><article className="surface opportunity-card" key={job.id}><div className="opportunity-card-top"><span className="recommendation-label">{job.recommendation?.label||'值得了解'}</span><strong className="opportunity-score">{Math.round((job.analysis?.overall_score||0)*100)}<small>匹配分</small></strong></div><Link className="opportunity-title" to={'/jobs?job='+job.id}>{job.title.trim()||'岗位名称待确认'}</Link><p className="opportunity-company">{job.company.trim()||'公司待确认'}</p><p className="opportunity-pay">{job.salary.trim()||'薪资待确认'}</p><div className="opportunity-facts"><span>{job.city.trim()||'地点待确认'}</span><span>{job.experience.trim()||'经验待确认'}</span><span>{job.education.trim()||'学历待确认'}</span></div><strong>为什么推荐</strong><ul className="opportunity-reasons">{(job.recommendation?.reasons||[]).slice(0,3).map((r,i)=><li key={i}>{r}</li>)}</ul><JobGuidance job={job} compact/><Link className="opportunity-open" to={'/jobs?job='+job.id}>查看岗位与匹配依据 <ArrowRight size={15}/></Link></article>)}</div>}</section>}
 </>
}
