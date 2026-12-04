# JobsIn 本地工作台与 Agent

## 启动

Python 3.10+，Node 20.19+（20.x）或 22.12+，系统 Chrome。

```sh
python3 start.py
# Linux/macOS 同样可 ./start.sh；Windows 可 start.bat
```

打开 http://127.0.0.1:27788 。在同一 Chrome 安装 `chrome_extension/`，自行登录 BOSS，在设置填写自己的模型接口，在求职档案填写真实资料。

当前默认仅监听本机。没有中央账号或平台数据库。简历和岗位落在 `backend/data/findjobs.db`。AI 调用会把相关资料发给用户配置的模型；本地部署不意味着模型处理也在本地。密钥写入本地数据库，界面/API 不回显。保护系统账号和数据备份权限。

## CLI

仓库根目录直接运行（不需要全局安装）：

```sh
./jobsin doctor --json
./jobsin status --json
./jobsin jobs list --keyword Python --json
./jobsin collect create --keyword Python --city 杭州
./jobsin collect start --task-id 1
./jobsin analyze --job-id 1
./jobsin greeting generate --job-id 1
./jobsin tasks inspect --task-id <返回的任务ID>
./jobsin tasks cancel --task-id <返回的任务ID>
```

Windows 使用 `python jobsin ...`。CLI 不直接修改数据库，调用与界面相同的本地 API。输出 JSON；失败非零退出码。`JOBSIN_URL` 可指定自己的可信实例地址。

## MCP stdio

把以下配置加入支持 MCP 的客户端（路径换成自己电脑的实际绝对路径）：

```json
{
  "mcpServers": {
    "jobsin": {
      "command": "python3",
      "args": ["/absolute/path/JobsIn/jobsin", "mcp", "serve"]
    }
  }
}
```

先启动本地服务，再运行 MCP。支持状态、岗位查询、分析、草稿生成、任务查询/取消、人工进展记录、采集计划创建/启动。无自动发送工具，不输出密钥。stdio 不新增网络监听。支持的 MCP 协议版本为 2024-11-05，客户端适配仍需按实际客户端验证。

## 任务与恢复

AI 任务状态持久化：pending → running → completed/failed/stale/cancelled。服务中断时 running 标记 interrupted，不盲目自动重放可能已计费请求；pending 继续处理。并发当前为1，同一输入活动任务复用，成功结果可复用；CLI `--force` 明确重新计算。

取消模型调用后远端可能继续计费，但已取消/输入变化的结果在保存前检查。岗位/简历变化不能把旧文案误认作新结果。人工阶段是用户记录，不是招聘平台的发送回执。

## 当前边界

- 自动发送仍关闭；复制草稿，在招聘网站核对后手动发送。
- 只支持 BOSS；登录仍需人扫码/验证码，安全验证不自动绕过。
- 求职偏好当前保存供用户查看，自动硬筛/语义证据排序尚待完整接入，不能宣称已经按偏好过滤。
- 当前连接状态由扩展心跳与登录凭据提示组成，不等价于服务端已验证会话；真实采集仍需验证。
- 多 Chrome profile 同时连接的身份绑定尚需加强，当前请只在一个用于求职的 profile 启用扩展。
- Windows/macOS 启动器已统一，但本轮只在 Linux 做过实际运行验证。

## 验证

```sh
.venv/bin/python -m unittest discover -s backend/tests -v
cd frontend && npm run build
```

测试使用隔离数据库和模拟 AI，不将测试内容写进用户数据。真实模型连通性与已登录 BOSS 端到端验收应分别记录，不用模拟结果替代。
