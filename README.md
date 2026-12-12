# JobsIn

**把翻岗位、对简历、改开场白这些重复活交给 JobsIn。联系谁、发什么，由你决定。**

找工作时，真正磨人的往往不是面试，而是每天机械地翻页、读一堆废话连篇的 JD、再把同一段自我介绍改来改去。

JobsIn 是一个跑在你自己电脑上的求职工作台。它通过 Chrome 扩展连上你正在用的浏览器，帮你把 BOSS 直聘的岗位收进来、对照简历排好优先级、写好针对性的开场白。简历和岗位数据默认存在本机。最后联系谁、发什么，留给你亲手确认。

> 第一次用？看[安装与首次配置指南](./FIRST-RUN.md)。
>
> 想接 CLI 或 MCP？看[本地 Agent 说明](./LOCAL-AGENT.md)。

## 它是怎么工作的

JobsIn 按「先看已有，不够再搜」的节奏运转，不用每次打开都重新采集。

1. **先看库里有什么。** 直接分析已有岗位，对照你的 Markdown 简历，从技能、经验、学历和薪资等方面找出值得先看的机会。这一步不会打开 BOSS，也不会新建采集任务。
2. **不够再去搜。** 库里没有合适的岗位，再由你选关键词和城市，去 BOSS 直聘采集。求职偏好用来筛选结果，不确定的条件不会当成已经满足。
3. **写好开场白。** 挑中岗位后，结合岗位描述和简历生成草稿。不满意可以直接改，不必从头再写。
4. **回 BOSS 自己发。** 复制文案，打开原岗位，核对招聘者，再亲手发送。

## 做到哪一步，停在哪一步

- **发送：** 目前最可靠的路径是**生成 → 编辑 → 复制 → 回 BOSS 核对并手动发送**。消息同步与工作台内确认发送尚未完整验收，不作为稳定能力推荐；在 BOSS 手动发送也不会自动计入 JobsIn 的投递统计。
- **平台与登录：** 目前只接入 BOSS 直聘。扩展复用你安装它的那个 Chrome 用户配置；不需要导出 Cookie，确认登录也不会关闭浏览器。
- **数据去向：** 简历、岗位和配置默认保存在本机的 `backend/data/`。如果使用云端模型，分析或拟稿所需的内容会发给你配置的服务商；如果希望模型处理也留在本机，可以配置本地的 OpenAI 兼容接口。工作台默认只监听 `127.0.0.1:27788`，不要求本地登录，**请勿暴露到局域网或公网**。
- **发布状态：** Apple Silicon 离线启动包已经构建，尚未发布；Windows 首次部署尚未完成验收。

## 快速开始

从源码运行需要 Python 3.10+、Node.js 20.19+（20.x）或 22.12+。使用 BOSS 功能还需要 Google Chrome。首次安装和排障详见 [FIRST-RUN.md](./FIRST-RUN.md)。

1. **启动工作台。**

   ```bash
   git clone https://github.com/Chinaduanyun/JobsIn.git
   cd JobsIn
   python3 start.py
   ```

   Mac 也可双击 `start_jobsin.command`，Windows 可双击 `start.bat`。看到「工作台已就绪」后，用 Chrome 打开 **`http://127.0.0.1:27788`**。

2. **先试一次，不用配账号。** 在首页填岗位名称，粘贴一段岗位描述，点「保存并查看岗位」。不用登录、不用填简历或模型密钥，就可以做备注、收藏和跟进。
3. **需要从 BOSS 采集时，再安装 Chrome 扩展。** 在用于登录 BOSS 的同一个 Chrome 用户配置里，打开 `chrome://extensions/`，开启「开发者模式」，点「加载已解压的扩展程序」，选择 `chrome_extension/` 文件夹。回到「设置与连接」确认扩展显示「已连接」。
4. **需要 AI 时再配置。** 保存简历和求职偏好，填写 OpenAI 兼容模型的地址、密钥和模型名。分析已有岗位不需要登录 BOSS；采集新岗位并评分时，再按提示连接扩展并登录。

<details>
<summary>开发与本地回归</summary>

后端是 FastAPI、SQLModel 和 SQLite；前端是 React、TypeScript 和 Vite；Chrome 扩展使用 Manifest V3。

```bash
# 从项目根目录创建环境
python3 -m venv .venv
./.venv/bin/python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
```

```bash
# 终端 1：后端（从项目根目录开始）
cd backend
../.venv/bin/python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 27788

# 终端 2：前端（从项目根目录开始）
npm --prefix frontend run dev
```

```bash
# 从项目根目录执行；使用模拟模型的回归不等于真实模型验收
./.venv/bin/python -m unittest discover -s backend/tests -v
node --test chrome_extension/*.test.cjs
npm --prefix frontend run build
```

Windows 虚拟环境的解释器路径是 `.venv\Scripts\python.exe`。

</details>

请合理控制采集频率，遵守目标平台规则。
