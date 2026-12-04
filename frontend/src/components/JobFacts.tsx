import type {Opportunity} from '@/lib/discovery'
export default function JobFacts({job}:{job:Opportunity}){
 const fields=[['地点',job.city],['经验',job.experience],['学历',job.education],['公司规模',job.company_size],['所属行业',job.company_industry],['招聘者', [job.hr_name,job.hr_title].filter(Boolean).join(' · ')],['招聘者活跃度',job.hr_active],['薪资原文',job.salary],['薪资发放月数',job.structured?.months?`${job.structured.months} 薪`:'']]
 const labels:Record<string,string>={salary:'薪资',city:'地点',experience:'经验',education:'学历',description:'岗位描述',company:'公司',title:'标题',url:'来源链接',source_url:'来源链接',salary_min:'最低月薪',salary_max:'最高月薪',months:'薪资发放月数',tags:'技能标签'}
 return <><dl className="job-fact-grid">{fields.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value||'未提供'}</dd></div>)}</dl>{job.tags&&<div className="job-tags">{job.tags.split(/[,，]/).filter(Boolean).map((tag,i)=><span key={i}>{tag}</span>)}</div>}{job.screening&&<section className={`job-screening ${job.screening.status}`}><strong>{job.screening.status==='excluded'?'不符合已设条件':job.screening.status==='review'?'部分条件需要确认':'未发现明确不符的条件'}</strong><ul>{job.screening.reasons.map((r,i)=><li key={'r'+i}>{r}</li>)}{job.screening.unknowns.map((r,i)=><li key={'u'+i}>待确认：{r}</li>)}</ul></section>}{!!job.structured?.missing_fields.length&&<p className="muted">尚缺信息：{job.structured.missing_fields.map(k=>labels[k]||k).join('、')}</p>}</>
}

export function ScoreBreakdown({json}:{json:string}){
 let scores:Record<string,unknown>={};try{scores=JSON.parse(json)}catch{/* legacy malformed score */}
 const labels:Record<string,string>={skill:'技能匹配',experience:'经验匹配',education:'学历匹配',salary:'薪资匹配'}
 return <div className="score-breakdown">{Object.entries(labels).map(([key,label])=>{const n=scores[key];return typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1?<div key={key}><span>{label}</span><progress aria-label={label} value={n} max={1}/><span>{Math.round(n*100)}</span></div>:null})}</div>
}
