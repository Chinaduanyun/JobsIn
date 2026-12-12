import { useEffect, useState, type ChangeEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Badge } from '@/components/ui/badge'
import { config as configApi, extension as extensionApi } from '@/lib/api'
import type { SystemConfig } from '@/types'
import { Save, Info, Puzzle, CheckCircle, XCircle } from 'lucide-react'
import BrowserPanel from '@/components/BrowserPanel'
import { Alert, AlertDescription } from '@/components/ui/alert'

const configFields = [
  { key: 'ai_base_url', label: '接口基础地址 (Base URL)', type: 'text', placeholder: 'https://example.com/v1', hint: '自动追加 /chat/completions，请仅使用可信地址，建议使用 HTTPS。' },
  { key: 'ai_model', label: 'AI 模型', type: 'text', placeholder: '服务商提供的模型 ID' },
  { key: 'ai_api_key', label: 'AI API Key', type: 'password', placeholder: 'sk-...' },
  { key: 'ai_timeout', label: '请求超时（秒）', type: 'number', placeholder: '60', hint: '1–300 秒' },
  { key: 'ai_max_tokens', label: '最大输出 Token 数', type: 'number', placeholder: '4096', hint: '1–131072，不超过模型限制' },
  { key: 'ai_temperature', label: '温度', type: 'text', placeholder: '留空不发送', hint: 'auto 按任务自动调整，也可输入 0–2。不支持温度的模型请留空。' },
  { key: 'ai_concurrency', label: 'AI 并发数', type: 'number', placeholder: '1', hint: '批量分析/文案生成时的并发请求数，1-20' },
  { key: 'daily_apply_limit', label: '每日投递上限', type: 'number', placeholder: '50' },
]

const speedFields = [
  { key: 'scrape_page_delay', label: '翻页间隔 (秒)', placeholder: '3-8', hint: '格式: 最小-最大，如 3-8' },
  { key: 'scrape_detail_delay', label: '详情请求间隔 (秒)', placeholder: '1-3', hint: '格式: 最小-最大，如 1-3' },
  { key: 'apply_delay', label: '投递间隔 (秒)', placeholder: '5-15', hint: '格式: 最小-最大，如 5-15' },
]

export default function SettingsPage() {
  const {hash} = useLocation()
  useEffect(() => {
    if (hash === '#browser' || hash === '#model' || hash === '#login') document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [hash])

  const [cfg, setCfg] = useState<SystemConfig>({})
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [version, setVersion] = useState('')
  const [extConnected, setExtConnected] = useState(false)
  const [copyHint, setCopyHint] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState('')
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    configApi.get().then(data => {
      setCfg({...data, ai_api_key: ''})
      setLoaded(true)
    }).catch(() => setError('设置未能读取。请确认启动窗口仍在运行，然后刷新本页。'))
    fetch('/api/version').then(r => r.json()).then(d => setVersion(d.version)).catch(() => {})
    const checkExt = () => {
      extensionApi.status().then(s => setExtConnected(s.connected)).catch(() => setExtConnected(false))
    }
    checkExt()
    const timer = setInterval(checkExt, 3000)
    return () => clearInterval(timer)
  }, [])

  const handleTest = async () => {
    setTesting(true)
    setError('')
    setTestResult('')
    try {
      await configApi.test(cfg)
      setTestResult('连接成功。本次测试不会保存配置。')
    } catch (e) {
      setError(e instanceof Error && !(e instanceof TypeError) ? e.message : '无法连接本机服务，请检查启动窗口')
    } finally {
      setTesting(false)
    }
  }

  const handleSave = async () => {
    if (saving || !loaded) return
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      const values = {...cfg}
      delete values.ai_key_configured
      const result = await configApi.update(values)
      setCfg({...result, ai_api_key: ''})
      setSaved(true)

    } catch (e: unknown) {
      setError(e instanceof Error && !(e instanceof TypeError) ? e.message : '保存失败，请检查本机服务后重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">系统设置</h2>
        {version && (
          <Badge variant="outline" className="text-sm">
            <Info className="h-3 w-3 mr-1" />
            v{version}
          </Badge>
        )}
      </div>

      {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
      {/* Extension panel */}
      <Card id="browser">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Puzzle className="h-4 w-4" />
            Chrome 扩展
            {extConnected
              ? <Badge variant="default" className="bg-green-500"><CheckCircle className="h-3 w-3 mr-1" />已连接</Badge>
              : <Badge variant="destructive"><XCircle className="h-3 w-3 mr-1" />未连接</Badge>
            }
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            JobsIn 通过 Chrome 扩展读取实际岗位页面；请在同一个浏览器中安装扩展并登录 Boss直聘。
          </p>
          <div className="bg-muted p-3 rounded-md space-y-2">
            <p className="font-medium">第一步：在登录 BOSS 的同一个 Chrome 中安装扩展</p>
            <ol className="list-decimal list-inside space-y-1 text-muted-foreground">
              <li>打开 Chrome，访问 <code className="bg-background px-1 rounded">chrome://extensions/</code></li>
              <li>右上角开启「开发者模式」</li>
              <li>点击「加载已解压的扩展程序」</li>
              <li>选择项目根目录下的 <code className="bg-background px-1 rounded">chrome_extension</code> 文件夹</li>
              <li>回到此页确认「已连接」；如果更新了扩展，请刷新已打开的 BOSS 页面</li>
            </ol>
          </div>
          {!extConnected && <>
            <Button variant="outline" onClick={async () => {
              try {
                await navigator.clipboard.writeText('chrome://extensions/')
                setCopyHint('已复制。新建 Chrome 标签页，粘贴到地址栏后按回车。')
              } catch { setCopyHint('复制失败，请在地址栏手动输入 chrome://extensions/') }
            }}>复制扩展管理页地址</Button>
            <p role="status">{copyHint}</p>
          </>}
          {extConnected && (
            <p className="text-green-600">扩展已连接。第二步：在下方确认 BOSS 登录状态。</p>
          )}
        </CardContent>
      </Card>

      <div id="login">
        {!extConnected && <p className="mb-2 text-sm">登录需要先连接扩展。<a href="#browser" className="underline">查看安装步骤</a></p>}
        <BrowserPanel />
      </div>

      <fieldset disabled={!loaded || saving || testing} className="min-w-0 space-y-6" onChange={() => { setSaved(false); setTestResult(''); setError('') }}>
      {/* AI Config */}
      <Card id="model">
        <CardHeader>
          <CardTitle className="text-base">AI 配置</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">密钥：{cfg.ai_key_configured === 'true' ? '已配置' : '未配置'}。只写不读；同一接口留空保留原密钥，切换服务商或地址须填写新密钥。</p>
          <p className="text-sm text-muted-foreground">这些信息由模型服务商提供，不是 BOSS 密码。使用云模型时，分析所需的简历和岗位内容会发给该服务商，可能产生费用。只想整理岗位？<Link className="underline" to="/">跳过，返回首页</Link></p>
          <Label htmlFor="ai_provider">模型服务商</Label>
          <select id="ai_provider" className="w-full rounded-md border bg-background p-2 text-sm"
            value={cfg.ai_provider || 'deepseek'} onChange={e => {
              const provider = e.target.value
              const preset = provider === 'deepseek'
                ? { ai_base_url: 'https://api.deepseek.com', ai_model: 'deepseek-flash' }
                : provider === 'openai'
                  ? { ai_base_url: 'https://api.openai.com/v1', ai_model: 'gpt-4o-mini' }
                  : { ai_base_url: '', ai_model: '' }
              setCfg({ ...cfg, ...preset, ai_provider: provider, ai_api_key: '' })
            }}>
            <option value="deepseek">DeepSeek 官方（Flash）</option>
            <option value="openai">OpenAI 官方</option>
            <option value="custom">自定义（兼容 OpenAI）</option>
          </select>
          {configFields.map((f) => (
            <div key={f.key}>
              <Label htmlFor={f.key}>{f.label}</Label>
              <Input
                id={f.key}
                type={f.type}
                readOnly={f.key === 'ai_base_url' && cfg.ai_provider !== 'custom'}
                autoComplete={f.type === 'password' ? 'new-password' : undefined}
                placeholder={f.placeholder}
                value={cfg[f.key] || ''}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setCfg({ ...cfg, [f.key]: e.target.value,
                  ...(f.key === 'ai_base_url' ? { ai_api_key: '' } : {}) })}
              />
              {'hint' in f && f.hint && (
                <p className="text-xs text-muted-foreground mt-1">{f.hint}</p>
              )}
            </div>
          ))}
          <p className="text-xs text-muted-foreground">测试使用当前表单，仅发送“Reply OK”，不发送简历或岗位，可能产生少量费用。</p>
          <Button variant="outline" onClick={handleTest}>{testing ? '测试中…' : '测试连接'}</Button>
          {testResult && <p role="status">{testResult}</p>}
          {error && <p className="text-sm text-destructive">{error}</p>}
        </CardContent>
      </Card>

      {/* Speed Config */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">采集 & 投递速度</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {speedFields.map((f) => (
            <div key={f.key}>
              <Label htmlFor={f.key}>{f.label}</Label>
              <Input
                id={f.key}
                placeholder={f.placeholder}
                value={cfg[f.key] || ''}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setCfg({ ...cfg, [f.key]: e.target.value })}
              />
              <p className="text-xs text-muted-foreground mt-1">{f.hint}</p>
            </div>
          ))}

          <Separator />

          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button onClick={handleSave}>
            <Save className="h-4 w-4 mr-1" />
            {saving ? '正在保存…' : saved ? '已保存 ✓' : '保存 AI 与采集设置'}
          </Button>
        </CardContent>
      </Card>
      </fieldset>
      {saved && <p role="status">设置已保存。<Link to="/" className="underline">回首页继续</Link></p>}
    </div>
  )
}
