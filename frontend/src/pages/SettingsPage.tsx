import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowUpRight, Check, CircleAlert, CircuitBoard, Eye, EyeOff, KeyRound, LoaderCircle, MessagesSquare, PlugZap, Puzzle, Server, ShieldCheck, SlidersHorizontal, Sparkles } from 'lucide-react'
import { config as configApi, extension as extensionApi } from '@/lib/api'
import type { SystemConfig } from '@/types'
import BrowserPanel from '@/components/BrowserPanel'
import './settings.css'

const providers = [
  {id:'deepseek', title:'DeepSeek', caption:'官方接口', icon:Sparkles, url:'https://api.deepseek.com', model:'deepseek-flash', keys:'https://platform.deepseek.com/api_keys'},
  {id:'openai', title:'OpenAI', caption:'官方接口', icon:CircuitBoard, url:'https://api.openai.com/v1', model:'gpt-4o-mini', keys:'https://platform.openai.com/api-keys'},
  {id:'custom', title:'自定义', caption:'兼容 OpenAI 的服务', icon:Server, url:'', model:'', keys:''},
]
const tabs = [
  {id:'model', label:'AI 模型', icon:MessagesSquare},
  {id:'browser', label:'浏览器与登录', icon:Puzzle},
  {id:'collection', label:'采集与投递', icon:SlidersHorizontal},
]
const collectionFields = [
  ['daily_apply_limit','每日投递上限','次'], ['scrape_page_delay','翻页间隔','秒'],
  ['scrape_detail_delay','打开详情的间隔','秒'], ['apply_delay','投递间隔','秒'],
]
const modelFields = ['ai_provider','ai_base_url','ai_model','ai_api_key','ai_concurrency']

type Feedback = {kind:'error'|'tested'|'saved'; text:string}
function message(e:unknown) {
  return e instanceof Error && !(e instanceof TypeError) ? e.message : '无法连接本机工作台，请检查 JobsIn 是否正在运行。'
}

function BrowserSettings({login}:{login:boolean}) {
  const [connected,setConnected] = useState<boolean>()
  const [hint,setHint] = useState('')
  useEffect(()=>{
    let live=true
    const check=()=>extensionApi.status().then(s=>{if(live)setConnected(s.connected)}).catch(()=>{if(live)setConnected(undefined)})
    void check()
    const timer=setInterval(check,3000)
    return ()=>{live=false;clearInterval(timer)}
  },[])
  useEffect(()=>{if(login)document.getElementById('login')?.scrollIntoView()},[login])
  return <div className="settings-browser">
    <section id="browser" className="settings-box">
      <h2>连接 Chrome 扩展</h2>
      <p>{connected === undefined ? '正在检查连接…' : connected ? '已连接。更新扩展后，请刷新已打开的 BOSS 页面。' : '请在平时登录 BOSS 的 Chrome 中安装 JobsIn 助手。'}</p>
      <ol><li>在地址栏输入 <code>chrome://extensions/</code>，按回车。</li><li>开启「开发者模式」，点击「加载已解压的扩展程序」。</li><li>选择下方显示的扩展文件夹，再回到本页。</li></ol>
      <button type="button" onClick={async()=>{
        try {await navigator.clipboard.writeText('chrome://extensions/');setHint('已复制，请粘贴到 Chrome 地址栏。')}
        catch {setHint('请手动复制上方地址。')}
      }}>复制扩展管理页地址</button><p role="status">{hint}</p>
    </section>
    <div id="login"><BrowserPanel/></div>
  </div>
}

export default function SettingsPage() {
  const {hash}=useLocation()
  const tab=hash==='#browser'||hash==='#login'?'browser':hash==='#collection'?'collection':'model'
  const model=tab==='model'
  const [saved,setSaved]=useState<SystemConfig>()
  const [cfg,setCfg]=useState<SystemConfig>({})
  const [loadingError,setLoadingError]=useState('')
  const [reload,setReload]=useState(0)
  const [busy,setBusy]=useState<'test'|'save'|null>(null)
  const [feedback,setFeedback]=useState<Record<string,Feedback|undefined>>({})
  const [visible,setVisible]=useState(false)
  const [version,setVersion]=useState('')
  useEffect(()=>{
    let live=true
    configApi.get().then(result=>{
      if(!live)return
      const data={...result,ai_api_key:''}
      setCfg(data);setSaved(data);setLoadingError('')
    }).catch(()=>{if(live)setLoadingError('无法读取设置。请确认 JobsIn 正在运行。')})
    fetch('/api/version').then(r=>r.json()).then(d=>{if(live)setVersion(d.version)}).catch(()=>{})
    return ()=>{live=false}
  },[reload])
  useEffect(()=>{if(hash!=='#login')window.scrollTo(0,0)},[hash])
  const provider=providers.find(p=>p.id===cfg.ai_provider) ?? providers[2]
  const sameEndpoint=saved?.ai_provider===cfg.ai_provider && saved?.ai_base_url===cfg.ai_base_url?.trim().replace(/\/+$/,'')
  const hasKey=sameEndpoint && saved?.ai_key_configured==='true'
  const fields=model?modelFields:collectionFields.map(([key])=>key)
  const dirty=fields.some(key=>cfg[key]!==saved?.[key])
  const note=feedback[tab]
  const report=(value?:Feedback)=>setFeedback(prev=>({...prev,[tab]:value}))
  function change(values:SystemConfig) {
    setCfg(prev=>({...prev,...values}));report()
  }
  function choose(id:string) {
    const next=providers.find(p=>p.id===id)
    if(!next||id===cfg.ai_provider)return
    const prior=saved?.ai_provider===id?saved:undefined
    change({ai_provider:id,ai_base_url:prior?.ai_base_url??next.url,ai_model:prior?.ai_model??next.model,ai_api_key:''})
    setVisible(false)
  }
  async function submit(action:'test'|'save') {
    if(!saved||busy)return
    const values=Object.fromEntries(fields.map(key=>[key,cfg[key]??'']))
    if(model){
      if(!values.ai_base_url.trim()||!values.ai_model.trim())return report({kind:'error',text:'请填写接口地址和模型名称。'})
      if(!hasKey&&!values.ai_api_key.trim())return report({kind:'error',text:'请先填写当前服务商的 API 密钥。'})
      if(!Number.isInteger(+values.ai_concurrency)||+values.ai_concurrency<1||+values.ai_concurrency>20)return report({kind:'error',text:'同时分析的岗位数应为 1 到 20 的整数。'})
    }
    setBusy(action);report();setVisible(false)
    try {
      if(action==='test'){
        await configApi.test(values)
        report({kind:'tested',text:dirty?'连接成功。点击「保存设置」后生效。':'连接成功，当前模型可以使用。'})
      } else {
        const result=await configApi.update(values)
        const merged=Object.fromEntries(fields.map(key=>[key,key==='ai_api_key'?'':result[key]]))
        if(model)merged.ai_key_configured=result.ai_key_configured
        setSaved(prev=>({...prev,...merged}));setCfg(prev=>({...prev,...merged}))
        report({kind:'saved',text:'设置已保存。'})
      }
    } catch(e){report({kind:'error',text:message(e)})}
    finally{setBusy(null)}
  }
  return <div className="settings-page">
    <header className="page-head"><h1>设置与连接</h1>{version&&<small>v{version}</small>}</header>
    <nav className="settings-tabs" aria-label="设置分类">{tabs.map(({id,label,icon:Icon})=>
      <Link key={id} to={'#'+id} aria-current={tab===id?'page':undefined} onClick={()=>setVisible(false)}><Icon size={16}/>{label}</Link>)}</nav>
    {tab==='browser'?<BrowserSettings login={hash==='#login'}/>:loadingError?<div role="alert">{loadingError} <button onClick={()=>setReload(n=>n+1)}>重新读取</button></div>:!saved?<p role="status">正在读取设置…</p>:
    <section id={tab} className="settings-box">
      <fieldset disabled={!!busy}>
      {model?<>
        <div className="settings-intro"><div><h2>模型服务</h2><p>用于分析岗位、推荐搜索方向和起草回复。</p></div>
          <span className={'key-state'+(hasKey?' stored':'')}>{dirty?'尚未保存':hasKey?'密钥已保存':'待配置'}</span></div>
        <div className="model-choices" role="group" aria-label="选择模型服务商">{providers.map(({id,title,caption,icon:Icon})=>
          <button key={id} type="button" aria-pressed={cfg.ai_provider===id} onClick={()=>choose(id)}>
            <span className={'provider-symbol '+id}><Icon size={20}/></span><span><strong>{title}</strong><small>{caption}</small></span>
            <i>{cfg.ai_provider===id&&<Check size={13} strokeWidth={3}/>}</i>
          </button>)}</div>
        {provider.id==='custom' && <div className="settings-field">
          <label htmlFor="ai_base_url">接口地址（Base URL）</label>
          <input id="ai_base_url" type="url" autoComplete="off" placeholder="https://example.com/v1" value={cfg.ai_base_url} onChange={e=>{change({ai_base_url:e.target.value,ai_api_key:''});setVisible(false)}}/>
          <small>仅使用可信地址。系统会自动附加 /chat/completions。</small>
        </div>}
        <div className="settings-field">
          <div className="settings-line"><label htmlFor="ai_api_key">API 密钥</label>{provider.keys&&<a href={provider.keys} target="_blank" rel="noreferrer">获取 {provider.title} 密钥 <ArrowUpRight size={14}/></a>}</div>
          <div className="secret-input"><KeyRound size={17}/><input id="ai_api_key" autoComplete="new-password" spellCheck={false} type={visible?'text':'password'} value={cfg.ai_api_key} placeholder={hasKey?'留空使用已保存的密钥':'粘贴服务商提供的 API Key'} onChange={e=>change({ai_api_key:e.target.value})}/>
          <button type="button" disabled={!cfg.ai_api_key} aria-label={visible?'隐藏新密钥':'显示新密钥'} onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff size={17}/>:<Eye size={17}/>}</button></div>
          {!sameEndpoint && saved.ai_key_configured==='true'&&<small>地址已更改，请填写新密钥。原密钥不会发送给其他服务。</small>}
        </div>
        <div className="model-fields"><div className="settings-field"><label htmlFor="ai_model">模型名称</label>
          <input id="ai_model" spellCheck={false} value={cfg.ai_model} placeholder="服务商提供的模型 ID" onChange={e=>change({ai_model:e.target.value})}/></div>
          <div className="settings-field"><label htmlFor="ai_concurrency">同时分析的岗位数</label><input id="ai_concurrency" type="number" min={1} max={20} value={cfg.ai_concurrency} onChange={e=>change({ai_concurrency:e.target.value})}/></div>
        </div>
        <p className="model-privacy"><ShieldCheck size={17}/><span>密钥保存在本机。使用云模型时，相关简历、岗位或对话内容会发给所选服务商。测试只发送简短问候，可能计费。</span></p>
      </>:<>
        <h2>采集与投递</h2><p>间隔可以填范围，例如 3-8 表示 3 到 8 秒。保存不会启动任何任务。</p>
        <div className="model-fields">{collectionFields.map(([key,label,unit])=><div key={key} className="settings-field"><label htmlFor={key}>{label}（{unit}）</label><input id={key} value={cfg[key]??''} onChange={e=>change({[key]:e.target.value})}/></div>)}</div>
      </>}
      {note&&<div role={note.kind==='error'?'alert':'status'} className={'settings-feedback '+note.kind}>{note.kind==='error'?<CircleAlert size={17}/>:<Check size={17}/>}{note.text}{note.kind==='saved'&&<Link to="/">回首页继续 →</Link>}</div>}
      <footer className="settings-actions">
        <Link to="/">返回首页</Link>
        {model&&<button type="button" onClick={()=>void submit('test')}>{busy==='test'?<LoaderCircle className="animate-spin" size={16}/>:<PlugZap size={16}/>}{busy==='test'?'正在测试…':'测试连接'}</button>}
        <button type="button" className="primary-button" onClick={()=>void submit('save')}>{busy==='save'?'正在保存…':'保存设置'}</button>
      </footer>
      </fieldset>
    </section>}
  </div>
}
