import { useEffect, useState } from 'react'
import { ArrowUpRight, BriefcaseBusiness, Check, ChevronRight, Command, FileText, LayoutDashboard, ListFilter, Plug, Search, Settings2, Sparkles, Workflow } from 'lucide-react'
import './workspace-preview.css'

type Readiness = { extension: boolean; login: boolean; resume: boolean }
const sections = ['今日机会', '岗位工作台', '求职进展', '求职档案'] as const
const icons = [LayoutDashboard, BriefcaseBusiness, Workflow, FileText]

export default function WorkspacePreview() {
  const [section, setSection] = useState<(typeof sections)[number]>('今日机会')
  const [status, setStatus] = useState<Readiness | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('全部机会')
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const responses = await Promise.all(['/api/extension/status', '/api/resumes'].map(url => fetch(url, { signal: controller.signal })))
        if (responses.some(r => !r.ok)) throw new Error('无法读取本机状态')
        const [extension, resumes] = await Promise.all(responses.map(r => r.json()))
        setStatus({ extension: extension.connected === true, login: extension.logged_in === true, resume: resumes.some((r: { is_active: boolean; content: string }) => r.is_active && r.content.trim()) })
      } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '状态读取失败') }
    }
    void load()
    return () => controller.abort()
  }, [])
  const steps = [
    { name: '连接浏览器', detail: '让 JobsIn 读取你正在浏览的岗位', ready: status?.extension, href: '/', action: '查看连接' },
    { name: '登录 BOSS直聘', detail: '使用安装扩展的同一个 Chrome', ready: status?.login, href: '/', action: '前往登录' },
    { name: '完善求职档案', detail: '让推荐基于你的真实经历与目标', ready: status?.resume, href: '/resumes', action: '填写简历' },
  ]
  return <div className="ji-preview">
    <a className="ji-skip" href="#preview-main">跳到主要内容</a>
    <aside className="ji-nav">
      <a href="/preview" className="ji-brand">JobsIn<span>个人求职工作台</span></a>
      <div className="ji-local"><span /> 本机工作空间</div>
      <nav aria-label="新版导航">{sections.map((name, i) => { const Icon = icons[i]; return <button key={name} aria-current={section === name ? 'page' : undefined} onClick={() => setSection(name)}><Icon size={18} aria-hidden="true" />{name}</button> })}</nav>
      <div className="ji-nav-bottom"><div><Command size={17} aria-hidden="true" /><strong>为你，也为你的 Agent</strong></div><p>CLI 与 MCP 将共用同一个工作空间。<br />接口开发中。</p><a href="/"><Settings2 size={16} />当前版本与设置<ArrowUpRight size={14} /></a></div>
    </aside>
    <main id="preview-main" className="ji-main">
      <header className="ji-top"><span>工作空间 <ChevronRight size={14} /> {section}</span><a href="/">返回当前版本 <ArrowUpRight size={14} /></a></header>
      <div className="ji-content">
        <div className="ji-version"><span>DESIGN PREVIEW · V0</span>界面草稿 · 不修改你的业务数据</div>
        <div className="ji-heading"><div><p className="ji-eyebrow">YOUR NEXT CHAPTER</p><h1>{section === '今日机会' ? '把时间留给值得的机会。' : section}</h1><p>{section === '今日机会' ? '从你的经历出发，找到合适的岗位，再决定下一步。' : '减少页面跳转，把信息、判断与行动放在一起。'}</p></div><span className="ji-private">本地部署 · 自己掌握数据</span></div>
        {error && <p className="ji-error" role="alert">{error}。请检查本地服务后刷新。</p>}
        {section === '今日机会' && <>
          <section className="ji-onboarding" aria-labelledby="setup-title"><div className="ji-section-head"><div><h2 id="setup-title">准备好你的求职工作空间</h2><p>完成这几步，让下一次搜索更有方向。</p></div><span>{status ? `${steps.filter(s => s.ready).length} / 3 已完成` : '读取状态中…'}</span></div><div className="ji-steps">{steps.map((step, i) => <div className="ji-step" key={step.name}><span className={step.ready ? 'ji-step-number done' : 'ji-step-number'}>{step.ready ? <Check size={17} /> : `0${i + 1}`}</span><h3>{step.name}</h3><p>{step.detail}</p><a href={step.href}>{step.ready ? '查看' : step.action}<ArrowUpRight size={14} /></a></div>)}</div></section>
          <div className="ji-bottom-grid"><section className="ji-empty"><Sparkles size={24} strokeWidth={1.5} /><h2>你的下一份机会，从这里开始</h2><p>新版机会推荐正在接入。这里将展示真实岗位、匹配依据和待确认信息，而不是一个孤立的分数。</p><button className="ji-primary" onClick={() => setSection('岗位工作台')}>看看岗位工作台 <ChevronRight size={16} /></button></section><section className="ji-notes"><p className="ji-eyebrow">HOW IT WORKS</p><h2>不是更多岗位，<br />是更清楚的选择。</h2><ol><li><strong>先筛条件</strong><span>城市、薪资与明确不接受的条件</span></li><li><strong>再看证据</strong><span>岗位要求与你的真实经历逐项对应</span></li><li><strong>由你决定</strong><span>收藏、准备沟通，或直接排除</span></li></ol></section></div>
        </>}
        {section === '岗位工作台' && <section className="ji-workspace"><div className="ji-workspace-toolbar"><label><Search size={17} /><input aria-label="搜索岗位（草稿，尚未接入数据）" placeholder="搜索岗位、公司或关键词" disabled /></label><button onClick={() => setFilter(filter === '全部机会' ? '已收藏' : '全部机会')}><ListFilter size={16} />{filter}</button></div><div className="ji-split"><div className="ji-list-placeholder"><span>岗位列表</span><p>新版数据接入中</p><a href="/jobs">查看当前岗位列表 <ArrowUpRight size={14} /></a></div><div className="ji-detail-placeholder"><BriefcaseBusiness size={32} strokeWidth={1.3} /><h2>选一个岗位，把它看清楚</h2><p>岗位描述、匹配证据和沟通文案将在这里展开。<br />草稿不使用虚构岗位或匹配分。</p><div className="ji-preview-tabs"><span>岗位详情</span><span>匹配依据</span><span>沟通文案</span></div></div></div></section>}
        {section === '求职进展' && <section className="ji-empty"><Workflow size={28} /><h2>每一次联系，都有下一步</h2><p>新版将区分待联系、已联系、面试中和已结束。<br />手工记录不会被当作已核验发送回执。</p><a className="ji-primary" href="/applications">查看现有记录 <ArrowUpRight size={16} /></a></section>}
        {section === '求职档案' && <section className="ji-empty"><FileText size={28} /><h2>让推荐建立在真实的你之上</h2><p>经历、目标方向、城市薪资与不接受的条件。<br />档案变更后，相关分析会明确标记需要更新。</p><a className="ji-primary" href="/resumes">编辑当前简历 <ArrowUpRight size={16} /></a></section>}
        <footer className="ji-footer"><span><Plug size={14} />{error ? '本地服务状态未知' : status ? `扩展${status.extension ? '已连接' : '未连接'} · ${status.login ? '检测到登录凭据' : '等待登录'}` : '正在读取本机状态'}</span><span>JobsIn · 让求职回到你自己手中</span></footer>
      </div>
    </main>
  </div>
}
