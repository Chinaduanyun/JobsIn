import {useEffect,useRef,useState} from 'react'
import {Link, useLocation} from 'react-router-dom'
import {FileUp} from 'lucide-react'
import {workspaceRequest,type Profile} from '@/lib/workspace'
type Suggestion={keyword:string;reason:string;city:string}
type Suggestions={fingerprint:string;status:string;items:Suggestion[]}
const split=(s:string)=>[...new Set(s.split(/[,，、;；\n]+/).map(t=>t.trim()).filter(Boolean))]
export default function ProfilePage(){
 const [profile,setProfile]=useState<Profile|null>(null),[name,setName]=useState(''),[content,setContent]=useState('')
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[revision,refresh]=useState(0)
 const [suggestions,setSuggestions]=useState<Suggestions|null>(null),[suggesting,setSuggesting]=useState(false),[suggestionError,setSuggestionError]=useState(''),[keyword,setKeyword]=useState('')
 const [preview,setPreview]=useState<string|null>(null),[importing,setImporting]=useState(false),[importError,setImportError]=useState('')
 const generation=useRef(0)
 const picker=useRef<HTMLInputElement>(null)
 const [dragging,setDragging]=useState(false)
 const {hash}=useLocation()
 const loaded=!!profile
 useEffect(()=>{if(loaded&&hash==='#suggestions')document.getElementById('suggestions')?.scrollIntoView()},[loaded,hash])
 function editContent(text:string){
  generation.current++;setContent(text);setSuggestions(null);setSuggesting(false);setSuggestionError('');setNotice('')
 }
 async function importFile(file:File){
  setImportError('');setNotice('')
  const format=file.name.match(/\.(pdf|docx|txt|md)$/i)?.[1].toLowerCase()
  if(!format){setImportError('请转换为 PDF、DOCX 或 UTF-8 文本后再导入。');return}
  if(file.size>5*1024*1024){setImportError('文件超过 5 MB，请精简后重试。');return}
  setImporting(true)
  try{
   const response=await fetch('/api/resumes/import?format='+format,{method:'POST',body:file})
   const data=await response.json()
   if(!response.ok||typeof data.content!=='string')setImportError(typeof data.detail==='string'?data.detail:'无法解析，请重新导出或粘贴正文。')
   else setPreview(data.content)
  }catch{setImportError('无法连接本机解析服务，请重试或粘贴正文。')}
  finally{setImporting(false)}
 }
 useEffect(()=>{
  const c=new AbortController();const run=++generation.current
  workspaceRequest<Profile>('/profile',{signal:c.signal}).then(async p=>{
   if(c.signal.aborted)return
   setProfile(p);setName(p.resume?.name||'我的求职档案');setContent(p.resume?.content||'')
   if(p.resume?.content.trim()){
    try{const s=await workspaceRequest<Suggestions>('/profile/suggestions',{signal:c.signal});if(generation.current===run)setSuggestions(s)}catch(e){if(!c.signal.aborted)setSuggestionError(String(e))}
   }
  }).catch(e=>{if(!c.signal.aborted)setError(String(e))})
  return()=>{c.abort();generation.current++}
 },[revision])
 const selected=split(profile?.preferences.keywords||'')
 function setSelected(values:string[]){setNotice('');if(profile)setProfile({...profile,preferences:{...profile.preferences,keywords:values.join('，')}})}
 function add(value:string){setSelected([...new Set([...selected,...split(value)])]);setKeyword('')}
 async function recommend(run:number){
  setSuggesting(true);setSuggestionError('');setSuggestions(null)
  try{
   let s=await workspaceRequest<Suggestions>('/profile/suggestions')
   if(generation.current!==run)return
   if(s.status!=='ready')s=await workspaceRequest<Suggestions>('/profile/suggestions',{method:'POST',body:JSON.stringify({fingerprint:s.fingerprint})})
   if(generation.current===run)setSuggestions(s)
  }catch(e){if(generation.current===run)setSuggestionError(e instanceof Error?e.message:'候选生成失败')}
  finally{if(generation.current===run)setSuggesting(false)}
 }
 async function save(e:React.FormEvent){
  e.preventDefault();if(!profile||importing||preview!==null)return
  if(!content.trim()||!name.trim()){setError('请填写档案名称和简历正文。');return}
  const run=++generation.current
  setBusy(true);setError('');setNotice('');setSuggesting(false)
  try{
   const p=await workspaceRequest<Profile>('/profile',{method:'PUT',body:JSON.stringify({name,content,preferences:profile.preferences})})
   if(generation.current!==run)return
   setProfile(p);setNotice('已保存')

  }catch(e){if(generation.current===run)setError(String(e))}
  finally{if(generation.current===run)setBusy(false)}
 }
 return <>
  <header className="page-head"><h1>求职档案</h1></header>
  {error&&<p role="alert" className="feedback error">{error}<button onClick={()=>{setError('');refresh(x=>x+1)}}>重新读取</button></p>}

  {!profile?<p>正在读取档案…</p>:<form className="surface profile-form" onSubmit={save} onChange={()=>setNotice('')}>
   <h2>简历与经历</h2>
   <label>档案名称<input required disabled={busy} value={name} onChange={e=>setName(e.target.value)}/></label>
   <div className={'resume-drop'+(dragging?' dragging':'')}
    onDragOver={e=>{e.preventDefault();if(!busy&&!importing&&preview===null)setDragging(true)}}
    onDragLeave={()=>setDragging(false)}
    onDrop={e=>{e.preventDefault();setDragging(false);if(busy||importing||preview!==null)return;if(e.dataTransfer.files.length!==1){setImportError('每次请拖入一份简历。');return}void importFile(e.dataTransfer.files[0])}}>
    <FileUp size={30} aria-hidden="true"/>
    <div><strong>把简历拖到这里</strong><p>PDF、Word（.docx）、TXT 或 Markdown · 最大 5 MB</p></div>
    <button className="primary-button" type="button" disabled={busy||importing||preview!==null} onClick={()=>picker.current?.click()}>{importing?'正在读取…':'从本机导入简历'}</button>
    <input ref={picker} aria-label="选择简历文件" hidden type="file" accept=".pdf,.docx,.txt,.md" disabled={busy||importing||preview!==null} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void importFile(file)}}/>
   </div>
   <p className="muted">仅在本机提取文字，不调用模型。请核对排版和内容，应用后仍需手动保存。</p>
   {importing&&<p role="status">正在提取正文…</p>}
   {importError&&<p role="alert" className="feedback error">{importError}</p>}
   {preview!==null&&<section>
    <label>导入预览（可编辑）<textarea rows={12} value={preview} onChange={e=>setPreview(e.target.value)}/></label>
    <div className="action-row">
     <button type="button" disabled={!preview.trim()} onClick={()=>{editContent(preview);setPreview(null);setError('');setImportError('')}}>应用预览并替换下方正文</button>
     <button type="button" onClick={()=>setPreview(null)}>取消导入</button>
    </div>
   </section>}
   <label>简历正文<textarea required disabled={busy} rows={14} value={content} onChange={e=>editContent(e.target.value)} placeholder="技能、经历、项目与可量化成果…"/></label>
   <p className="muted">粘贴工作经历和技能即可，不必写联系方式。保存只写入本机；点击「获取建议」才会使用模型生成关键词，可能产生费用。</p>
   <h2>意向关键词</h2>
   <div className="job-tags" aria-label="已选择的关键词">{selected.map(word=><button type="button" key={word} disabled={busy} onClick={()=>setSelected(selected.filter(w=>w!==word))} aria-label={'移除关键词 '+word}>{word} ×</button>)}</div>
   <div className="action-row"><input aria-label="添加意向关键词" value={keyword} onChange={e=>setKeyword(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();add(keyword)}}} placeholder="输入后按回车，可用中英文逗号分隔"/><button type="button" disabled={busy||!keyword.trim()} onClick={()=>add(keyword)}>添加</button></div>
   <p className="muted">建议选择 1–3 个方向；点击候选即可添加，最后保存生效。</p>
   <section id="suggestions" aria-label="AI 关键词建议">
    <div className="action-row"><h3 style={{margin:0}}>候选建议</h3><button type="button" disabled={busy||suggesting||!profile.resume?.content.trim()||content.trim()!==profile.resume.content.trim()} onClick={()=>void recommend(++generation.current)}>{suggesting?'正在生成…':'获取建议'}</button></div>
    {suggesting&&<p role="status">正在根据已保存的简历生成候选…</p>}
    {suggestionError&&<p className="feedback error" role="alert">{suggestionError}</p>}
    <div className="keyword-suggestions">{suggestions?.items.map((s,i)=><button type="button" key={s.keyword+i} disabled={busy||selected.includes(s.keyword)} onClick={()=>add(s.keyword)}><strong>{s.keyword}{selected.includes(s.keyword)?' ✓':' ＋'}</strong><span>{s.reason}</span></button>)}</div>
   </section>
   <h2>求职偏好</h2>
   {([['city','期望城市'],['salary_min','最低月薪（元）'],['exclude_keywords','排除关键词（逗号分隔）']] as const).map(([key,label])=><label key={key}>{label}<input disabled={busy} type={key==='salary_min'?'number':'text'} min={key==='salary_min'?0:undefined} value={String(profile.preferences[key]??'')} onChange={e=>setProfile({...profile,preferences:{...profile.preferences,[key]:key==='salary_min'?Number(e.target.value):e.target.value}})}/></label>)}
   <label className="checkbox-label"><input type="checkbox" disabled={busy} checked={profile.preferences.remote_only} onChange={e=>setProfile({...profile,preferences:{...profile.preferences,remote_only:e.target.checked}})}/>仅考虑远程岗位</label>
   <button className="primary-button" disabled={busy||importing||preview!==null}>{busy?'正在保存…':'保存档案与偏好'}</button>
   {notice&&<p className="feedback" role="status">{notice}。<Link className="underline" to="/">回首页继续</Link></p>}
   {error&&<p className="feedback error">{error}</p>}
  </form>}
 </>
}
