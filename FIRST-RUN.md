# 第一次使用 JobsIn

## 1. 下载并解压

1. **Apple Silicon Mac（M 系列）**：在 [Releases](https://github.com/Chinaduanyun/JobsIn/releases) 选择 `macOS-arm64-offline.zip` 结尾的文件，解压后双击 **`start_jobsin_offline.command`**。这个包自带 Python、依赖和界面，首次启动工作台也不需要联网。不要在 ZIP 预览窗口里启动。Intel Mac 和 Windows 不能使用这个包。
2. 没有启动包时，在 [仓库首页](https://github.com/Chinaduanyun/JobsIn) 点 **Code → Download ZIP**，解压到你常用的文件夹。也可以用 Git 克隆。这是**源码包**，和包含预构建界面的启动包不同。
3. **源码包**需要 **Python 3.10+** 和 **Node.js 20.19+（20.x）或 22.12+**；装完重新打开终端。源码启动时会安装 Python 依赖，若有适配本机的 `wheelhouse/` 则从包内安装。使用 BOSS 功能还需 **Google Chrome** 和网络，不论是否用离线启动包。

## 2. 启动本机工作台

| 系统 | 操作 |
| --- | --- |
| Windows | 双击解压后文件夹里的 **`start.bat`**。出现错误，窗口会保留提示。若找不到 Python，从 [Python 官网](https://www.python.org/downloads/) 安装，勾选添加到 PATH。 |
| macOS | 离线包双击 **`start_jobsin_offline.command`**；源码包双击 **`start_jobsin.command`**。若 macOS 提示来源未验证，先核对发布页 SHA-256，再检查「系统设置 → 隐私与安全性」是否可对该文件单独点「仍要打开」。不要关闭系统安全检查。 |
| Linux | 在解压目录运行 `./start.sh` 或 `python3 start.py`。 |

看到「工作台已就绪」后，启动器会尝试打开默认浏览器。若默认浏览器不是 Chrome，请在 Chrome 手动打开 **`http://127.0.0.1:27788`**。运行时保留终端窗口，退出按 `Ctrl+C`。工作台本身无需账户、密码或手动配对。如果地址已被占用，先确认是否已有一份 JobsIn 正在运行；不要更改端口，扩展固定连接这个端口。

## 3. 在同一个 Chrome 用户配置中安装扩展与登录

1. 打开 JobsIn 的 **设置与连接**。在用于登录 BOSS 的那个 Chrome 用户配置中，另开标签页并在地址栏输入 `chrome://extensions/`。
2. 打开「开发者模式」→「加载已解压的扩展程序」→ 选择解压目录里的 **`chrome_extension`** 文件夹（里面应有 `manifest.json`）。不要选 ZIP，也不要选外层项目目录；之后不要移动或删除该文件夹。
3. 回到 JobsIn 等待显示「已连接」。在「浏览器 & 登录」点「打开登录页面」，在同一个 Chrome 完成 BOSS 登录，再点「我已登录」。如果扩展已更新，刷新已经打开的 BOSS 标签页，让新脚本进入页面。
4. 如果出现安全验证或登录过期，用 Chrome 正常完成验证/重新登录后再继续。不要禁用 JavaScript。

## 4. 配置模型，做第一次操作

1. 在 **设置与连接 → AI 配置** 填你自己的 OpenAI 兼容服务地址、API Key 和准确模型 ID，点击「保存设置」。这里的 **AI API Key** 只用于模型服务，不是 JobsIn 登录密码。不要为本地部署而共享个人密钥。
2. 在 **求职档案** 保存简历和偏好。若本地已有岗位，从首页「分析已有岗位并推荐」开始，不会触发 BOSS 搜索；若岗位库为空，明确选择「采集新岗位」或在任务页创建并启动采集。
3. 确认任务结果能在岗位工作台打开。消息同步、首次建聊和发送回执是独立的 BOSS 兼容性检查：**扩展显示已连接或已登录并不代表消息发送已验证。**

## 不能启动时

- 出现 `pip` 下载超时：启动器尚未完成依赖安装，检查 PyPI 网络，或使用带正确离线 Python 依赖的启动包。出现 `npm` 错误则先检查 Node.js 版本和包下载网络。
- 开启好了却打不开：复制终端显示的本地地址到 Chrome，确认没有关闭启动窗口。
- 找不到扩展目录：找到同级的 `start.py`，从那里选 `chrome_extension`。选对仍不连接时，确认工作台正在运行、扩展已启用，且查看的是使用该扩展的 Chrome 用户配置。
