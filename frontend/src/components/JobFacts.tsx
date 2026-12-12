import type {Opportunity} from '@/lib/discovery'
const labels:Record<string,string>={salary:'薪资',city:'地点',experience:'经验',education:'学历',description:'岗位描述',company:'公司',title:'标题',source_url:'来源链接',salary_min:'可识别的月薪范围',months:'薪资发放月数',tags:'技能标签'}

export function JobGuidance({job,compact=false}:{job:Opportunity;compact?:boolean}){
 const manual=job.platform==='manual'
 const missing=job.structured?.missing_fields||[]
 const fields=missing.filter(k=>labels[k] && !(k==='salary_min'&&missing.includes('salary')) && !(manual&&k==='source_url'))
 const gaps=fields.filter(k=>!compact||!['tags','months','source_url'].includes(k)).map(k=>labels[k])
 const unknowns=(job.screening?.unknowns||[]).filter(reason=>
  !(reason==='城市未知'&&missing.includes('city')) &&
  !(reason==='月薪范围未知'&&missing.includes('salary_min')) &&
  !(reason==='岗位详情不完整'&&missing.includes('description')))
 const check=manual?'对照手动保存的岗位原文':/^https?:\/\//i.test(job.url)?'打开原始岗位核对要求':'向招聘方核实岗位要求'
 const next=job.screening?.status==='excluded'?'核对不符条件，再决定是否继续。':
  missing.includes('description')?'先找到完整岗位描述，再评估是否合适。':
  gaps.length||unknowns.length?`${check}，向招聘方确认不清楚的条件。`:
  job.analysis_freshness!=='current'?'点击「分析岗位」，用当前档案评估匹配度。':'核对岗位要求和匹配分析，再决定是否准备沟通。'
 return <>
  <p className="muted">来源：{manual?'手动录入':job.platform==='boss'?'BOSS 直聘':job.platform||'未注明'}</p>
  {!!gaps.length&&<p className="opportunity-unknown">信息不足：{gaps.join('、')}</p>}
  {!!unknowns.length&&<p className="opportunity-unknown">待确认：{unknowns.join('；')}</p>}
  <p>下一步：{next}</p>
 </>
}

export default function JobFacts({job}:{job:Opportunity}){
 const fields=[['地点',job.city],['经验',job.experience],['学历',job.education],['公司规模',job.company_size],['所属行业',job.company_industry],['招聘者', [job.hr_name,job.hr_title].filter(Boolean).join(' · ')],['招聘者活跃度',job.hr_active],['薪资原文',job.salary],['薪资发放月数',job.structured?.months?`${job.structured.months} 薪`:'']]
 return <><dl className="job-fact-grid">{fields.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value?.trim()||'未提供'}</dd></div>)}</dl>{job.tags&&<div className="job-tags">{job.tags.split(/[,，]/).filter(Boolean).map((tag,i)=><span key={i}>{tag}</span>)}</div>}{job.screening&&<section className={`job-screening ${job.screening.status}`}><strong>{job.screening.status==='excluded'?'不符合已设条件':job.screening.status==='review'?'部分条件需要确认':'未发现明确不符的条件'}</strong><ul>{job.screening.reasons.map((r,i)=><li key={'r'+i}>{r}</li>)}{job.screening.matches?.map((r,i)=><li key={'m'+i}>{r}</li>)}</ul></section>}<JobGuidance job={job}/></>
}

export function ScoreBreakdown({json}:{json:string}){
 let scores:Record<string,unknown>={};try{scores=JSON.parse(json)}catch{/* legacy malformed score */}
 const labels:Record<string,string>={skill:'技能匹配',experience:'经验匹配',education:'学历匹配',salary:'薪资匹配'}
 return <div className="score-breakdown">{Object.entries(labels).map(([key,label])=>{const n=scores[key];return typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1?<div key={key}><span>{label}</span><progress aria-label={label} value={n} max={1}/><span>{Math.round(n*100)}</span></div>:null})}</div>
}
