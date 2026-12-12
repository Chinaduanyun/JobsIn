# JobsIn 桌面离线包（本地构建，未签名发行）

完整解压 ZIP，**先把整个 JobsIn 文件夹移到长期保留的位置**（如用户主目录），再双击其中的 `JobsIn.app`（Apple Silicon）或 `JobsIn.exe`（Windows x64）。不要单独移动程序、删除 `_internal` 或从 ZIP 预览运行。Chrome 的「加载已解压的扩展程序」选择同级 `JobsIn/chrome_extension`；升级后保留相同路径并重新加载扩展。不要关闭系统安全检查；来源或签名不可信时不要运行。

启动器会打开 `http://127.0.0.1:27788`；关闭浏览器不停止服务，可点「重新打开工作台」。关闭原启动器或点「停止并退出」会停止本实例，之后可再次双击。若端口冲突，请先退出占用程序，再点「重试」。启动日志：Mac `~/Library/Logs/JobsIn/launcher.log`，Windows `%LOCALAPPDATA%\JobsIn\Logs\launcher.log`；对外提供前检查是否含私人信息。工作台启动不需要联网、系统 Python、pip、Node 或 npm；访问招聘网站、模型接口仍需网络、Chrome 和相应配置。

## 原生构建（仅构建机需要联网）

在目标平台使用同一提交的干净 Git 检出、Git、python.org CPython 3.12（含 Tcl/Tk；不要用 Rosetta 或 32 位 Python）、Node 22.14.0/npm 10。以下从仓库根目录运行，输出文件必须不存在。使用新虚拟环境，不要设置 `PYTHONPATH`、`VITE_*` 或私有构建参数。PyInstaller 仅在构建时使用。后端依赖以 `backend/requirements.lock.txt` 为准；当前网页自动化经 Chrome 扩展，不需要 Playwright 浏览器。构建脚本从 **HEAD** 提取指定源码，执行 `npm ci`、构建前端并冻结 Python 和应用，最后输出 ZIP 和 SHA-256；不会复制工作目录的数据库、`.env`、已有 dist 或测试资料。不要把私人文件提交到源码树。

macOS arm64：

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.lock.txt PyInstaller==6.16.0
.venv/bin/python -m pip check
.venv/bin/python -m unittest desktop.test_launcher
.venv/bin/python scripts/package-desktop.py JobsIn-macOS-arm64-desktop.zip
```

Windows x64 PowerShell（建议在短路径下构建）：

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r backend/requirements.lock.txt PyInstaller==6.16.0
.venv\Scripts\python.exe -m pip check
.venv\Scripts\python.exe -m unittest desktop.test_launcher
.venv\Scripts\python.exe scripts/package-desktop.py JobsIn-Windows-x64-desktop.zip
```

每步成功后再继续。以上是可重复的构建流程，不保证 ZIP 字节相同。旧 Mac 终端离线包仍单独使用 `scripts/package-macos-arm64.sh` 和 `start_jobsin_offline.command`，不与桌面包混装。

验收时在两种目标机上分别检查 ZIP 内容、文件权限和架构；用无开发工具的干净用户断网双击，确认无终端、界面和静态资源可用、`/api/health` 为 `{"status":"ok"}`，只有回环地址在监听。测试关闭网页后重开、重复启动、停止后端口释放、再次启动后数据保留，以及端口被其他程序占用时的错误日志与重试。联网后单独验证扩展加载。构建不执行发布、开发者签名或公证，未通过实机检查前不要视为发行版。
