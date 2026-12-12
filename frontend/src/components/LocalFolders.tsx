import {useEffect, useState} from 'react'
import {Button} from '@/components/ui/button'

type Folders = {extension:string; storage:string; desktop:boolean}

export default function LocalFolders() {
  const [folders, setFolders] = useState<Folders>()
  const [hint,setHint] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/local/folders', {signal:controller.signal, redirect:'error'})
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(setFolders)
      .catch(() => {if (!controller.signal.aborted) setHint('无法读取文件夹位置。请确认已重启更新后的工作台。')})
    return () => controller.abort()
  }, [])
  async function copy(path:string) {
    try {
      await navigator.clipboard.writeText(path)
      setHint('已复制。Mac 在选择窗口按 ⌘⇧G，Windows 点击地址栏，然后粘贴并回车。')
    } catch {
      setHint('浏览器未允许自动复制。选中上面这行完整路径，手动复制。')
    }
  }
  return <div className="space-y-2 text-sm">
    {folders && <>
      {folders.extension ? <>
        <p>在 Chrome 点「加载已解压的扩展程序」后，选择这个文件夹：</p>
        <code className="block break-all select-all rounded bg-muted p-2">{folders.extension}</code>
        <Button type="button" variant="outline" onClick={() => copy(folders.extension)}>复制扩展文件夹路径</Button>
      </> : <p role="alert">未找到扩展文件夹。请完整解压安装包，不要单独移动启动文件。</p>}
      <details><summary className="cursor-pointer">我的数据存在哪里？</summary>
        <code className="block break-all select-all py-2">{folders.storage}</code>
        <p>{folders.desktop ? '同一系统账户升级桌面版时沿用此目录，版本变化前会先备份已有数据库。' : '当前数据保存在项目目录内。换目录前请退出工作台，保留整个 data 文件夹。'}</p>
        <p>这里可能含简历和模型密钥，请不要分享或上传。</p>
      </details>
    </>}
    <p role="status">{hint}</p>
  </div>
}
