// Per-tab owner credential. Never persisted in localStorage or sent outside same-origin API calls.
export const workspaceKey = () => sessionStorage.getItem('jobsin.workspace.key') ?? ''
export function saveWorkspaceKey(value: string) {
  if (!/^[0-9a-f]{64}$/.test(value.trim())) throw new Error('请输入本机 workspace.key 的完整内容。')
  sessionStorage.setItem('jobsin.workspace.key', value.trim())
}
export const workspaceHeaders = () => ({ 'Content-Type': 'application/json', 'X-JobsIn-Workspace': workspaceKey() })
