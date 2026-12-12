import {useState, type FormEvent} from 'react'
import {Link, useNavigate} from 'react-router-dom'
import {ArrowRight, Check, ClipboardPaste} from 'lucide-react'
import {workspaceRequest, type Status} from '@/lib/workspace'
import './start-here.css'

export function setupSteps(status: Status) {
  const {extension} = status
  return [
    {done: status.resume_ready, label: '保存简历', to: '/profile', hint: '直接粘贴文字即可'},
    {done: status.ai_configured, label: '配置 AI', to: '/settings#model', hint: '提供模型服务的密钥'},
    {done: extension.connected, label: '连接 Chrome', to: '/settings#browser', hint: '安装 JobsIn 助手'},
    {done: extension.connected && extension.logged_in && !extension.security_check,
      label: extension.security_check ? '完成 BOSS 验证' : '登录 BOSS', to: '/settings#login', hint: '在同一浏览器中完成'},
  ]
}

export function SetupSteps({status, collect}: {status: Status; collect: boolean}) {
  const steps = setupSteps(status).slice(0, collect ? 4 : 2)
  const next = steps.find(step => !step.done)
  return <section className="setup-path" aria-label="准备进度">
    <h3>{collect ? '从 BOSS 采集并评分' : '用 AI 分析已有岗位'}<small>{steps.filter(step => step.done).length} / {steps.length}</small></h3>
    <ol>{steps.map(step => <li key={step.to}>
      <Link to={step.to} aria-current={step === next ? 'step' : undefined}>
        <span>{step.done && <Check size={16}/>} {step.label}</span>
        <small>{step.done ? '已完成' : step.hint} <ArrowRight size={14}/></small>
      </Link>
    </li>)}</ol>
    {!next && <p>准备好了。选择关键词和城市后，由你决定何时开始采集。</p>}
  </section>
}

export function ManualEntry({empty}: {empty: boolean}) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(empty)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const title = String(data.get('title') || '').trim()
    const description = String(data.get('description') || '').trim()
    if (!title || !description) return setError('请填写岗位名称，并粘贴岗位描述。')
    setBusy(true)
    setError('')
    try {
      const result = await workspaceRequest<{id: number}>('/jobs/manual', {
        method: 'POST', body: JSON.stringify({title, company: data.get('company'), description}),
      })
      navigate('/jobs?job=' + result.id)
    } catch {
      setError('保存未确认，请检查 JobsIn 启动窗口是否还在运行。可以直接重试，相同内容不会重复保存。')
      setBusy(false)
    }
  }
  return <section className="manual-entry">
    {!empty && <button aria-expanded={open} onClick={() => setOpen(v => !v)}><ClipboardPaste size={16}/>手动添加岗位</button>}
    <form hidden={!open} onSubmit={save}>
      <h2>{empty ? '先存下一个感兴趣的岗位' : '添加岗位'}</h2>
      <p>从招聘网页复制岗位描述，保存后就能写备注、收藏和跟进。无需登录，不调用 AI。</p>
      <fieldset disabled={busy}>
        <label>岗位名称<input name="title" required maxLength={180} placeholder="例如：客户经理"/></label>
        <label>公司（选填）<input name="company" maxLength={180}/></label>
        <label>岗位描述<textarea name="description" required rows={6} maxLength={50000} placeholder="粘贴工作内容和任职要求，不用整理格式"/></label>
      </fieldset>
      {error && <p role="alert" className="feedback error">{error}</p>}
      <button className="primary-button" disabled={busy}>{busy ? '正在保存…' : '保存并查看岗位'}</button>
    </form>
  </section>
}
