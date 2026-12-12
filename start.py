#!/usr/bin/env python3
"""
JobsIn 跨平台一键启动脚本

使用方法:
  python start.py          # 正常启动
  python start.py --skip-build  # 跳过前端构建（已构建过）
  python start.py --port 8080   # 使用自定义端口

启动流程:
  1. 检查 Python，创建虚拟环境并安装后端依赖
  2. 仅在没有预构建前端或显式重建时检查 Node.js 并构建
  3. 启动本地服务，健康检查通过后打开工作台

支持平台: macOS / Linux / Windows
"""

import argparse
import json
import os
import platform
import shutil
import socket
import subprocess
import sys
import time
import webbrowser
from urllib.request import build_opener, ProxyHandler
from pathlib import Path

DIR = Path(__file__).resolve().parent
VENV_DIR = DIR / ".venv"
BACKEND_DIR = DIR / "backend"
FRONTEND_DIR = DIR / "frontend"

# Windows 下 venv 的 python/pip 路径不同
if platform.system() == "Windows":
    VENV_PYTHON = VENV_DIR / "Scripts" / "python.exe"
else:
    VENV_PYTHON = VENV_DIR / "bin" / "python3"


def check_python():
    """检查 Python 版本 >= 3.10"""
    v = sys.version_info
    if v.major < 3 or (v.major == 3 and v.minor < 10):
        print(f"❌ 需要 Python >= 3.10，当前: {v.major}.{v.minor}.{v.micro}")
        print("   请安装新版 Python: https://www.python.org/downloads/")
        sys.exit(1)
    print(f"✅ Python {v.major}.{v.minor}.{v.micro}")


def check_node():
    """检查 Node.js 是否可用"""
    if not shutil.which('npm.cmd' if os.name == 'nt' else 'npm') or not shutil.which('node'):
        print("❌ 未找到 Node.js，请安装: https://nodejs.org/")
        sys.exit(1)
    result = subprocess.run(["node", "--version"], capture_output=True, text=True)
    version = tuple(int(part) for part in result.stdout.strip().lstrip('v').split('.')[:3])
    if not ((version[0] == 20 and version >= (20, 19, 0)) or version >= (22, 12, 0)):
        print('需要 Node.js 20.19+（20.x）或 22.12+，建议安装当前 LTS')
        sys.exit(1)
    print(f"✅ Node.js {result.stdout.strip()}")


def setup_venv():
    """创建虚拟环境"""
    if not VENV_PYTHON.is_file():
        print("📦 创建虚拟环境...")
        subprocess.run([sys.executable, "-m", "venv", str(VENV_DIR)], check=True)
    print(f"✅ 虚拟环境: {VENV_DIR}")


def pip_install(packages_or_file, quiet=True):
    """在 venv 中安装包"""
    cmd = [str(VENV_PYTHON), '-m', 'pip', 'install']
    if quiet:
        cmd.append("-q")
    if isinstance(packages_or_file, Path) and packages_or_file.exists():
        cmd.extend(["-r", str(packages_or_file)])
    elif isinstance(packages_or_file, list):
        cmd.extend(packages_or_file)
    else:
        cmd.append(str(packages_or_file))
    wheelhouse = DIR / 'wheelhouse'
    if wheelhouse.is_dir():
        cmd.extend(['--no-index', '--find-links', str(wheelhouse)])
    subprocess.run(cmd, check=True)


def install_backend_deps():
    """安装后端依赖"""
    req_file = BACKEND_DIR / "requirements.txt"
    print("📦 检查并安装后端依赖...")
    try:
        pip_install(req_file)
    except subprocess.CalledProcessError as exc:
        raise SystemExit('后端依赖安装失败。请检查终端里的 pip 报错、网络，或使用与系统和 Python 版本相符的离线依赖包。') from exc


def install_frontend_deps():
    """安装前端依赖"""
    node_modules = FRONTEND_DIR / "node_modules"
    if not node_modules.exists():
        print("📦 安装前端依赖...")
        npm = "npm.cmd" if platform.system() == "Windows" else "npm"
        subprocess.run([npm, "install", "--silent"], cwd=str(FRONTEND_DIR), check=True)
    else:
        print("✅ 前端依赖已安装")


def build_frontend(force=False):
    """构建前端"""
    if not frontend_ready() or force:
        print("🔨 构建前端...")
        npm = "npm.cmd" if platform.system() == "Windows" else "npm"
        subprocess.run([npm, "run", "build"], cwd=str(FRONTEND_DIR), check=True)
    else:
        print("✅ 前端已构建")


def frontend_ready():
    dist = FRONTEND_DIR / 'dist'
    return (dist / 'index.html').is_file() and (dist / 'assets').is_dir()


def show_workspace(url, open_browser):
    print(f'工作台已就绪：{url}（请保留原启动窗口，Ctrl+C 停止）', flush=True)
    if open_browser:
        try:
            if webbrowser.open(url):
                return
        except (webbrowser.Error, OSError):
            pass
        print(f'请复制这个地址到 Chrome 地址栏：{url}')


def already_running(port, open_browser):
    url = f'http://127.0.0.1:{port}'
    with socket.socket() as probe:
        try:
            probe.bind(('127.0.0.1', port))
            return False
        except OSError:
            pass
    # A second double-click must not start another installer or interrupt a running job.
    if is_jobsin(port):
        print('JobsIn 已在运行，将打开已有工作台。若刚更新版本，请先在原启动窗口按 Ctrl+C，再启动新版。')
        show_workspace(url, open_browser)
        return True
    raise SystemExit(f'无法使用端口 {port}。请检查是否有其他程序占用，或等原工作台启动完成后重试。')


def is_jobsin(port):
    import http.client
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=2)
    try:
        conn.request('GET', '/openapi.json')
        response = conn.getresponse()
        schema = json.loads(response.read(2_000_000))
        if (response.status == 200 and isinstance(schema, dict) and
                isinstance(schema.get('info'), dict) and schema['info'].get('title') == 'JobsIn' and
                isinstance(schema.get('paths'), dict) and '/api/workspace/status' in schema['paths']):
            return True
    except (OSError, ValueError, http.client.HTTPException):
        pass
    finally:
        conn.close()
    return False


def start_server(port=27788, open_browser=True, python=VENV_PYTHON):
    """启动后端服务"""
    url = f'http://127.0.0.1:{port}'
    with socket.socket() as probe:
        try:
            probe.bind(('127.0.0.1', port))
        except OSError as exc:
            raise SystemExit(f'端口 {port} 无法使用。如果 JobsIn 已在运行，请打开 {url}。') from exc
    cmd = [str(python), '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', str(port)]
    opener = build_opener(ProxyHandler({}))
    server = subprocess.Popen(cmd, cwd=BACKEND_DIR)
    try:
        for _ in range(60):
            if server.poll() is not None:
                raise SystemExit(server.returncode or 1)
            try:
                with opener.open(url + '/api/health', timeout=.5) as response:
                    if response.headers.get_content_type() == 'application/json' and response.read(100) == b'{"status":"ok"}':
                        break
            except OSError:
                pass
            time.sleep(.25)
        else:
            raise SystemExit('工作台启动超时，请查看上方错误信息。')
        # Uvicorn can finish application startup before reporting a binding error.
        if server.poll() is not None:
            raise SystemExit(server.returncode or 1)
        show_workspace(url, open_browser)
        raise SystemExit(server.wait())
    except KeyboardInterrupt:
        print('\n已停止')
    finally:
        if server.poll() is None:
            try:
                server.wait(timeout=3)
            except subprocess.TimeoutExpired:
                server.terminate()
                server.wait()


def main():
    parser = argparse.ArgumentParser(description="JobsIn 一键启动")
    parser.add_argument("--port", type=int, default=27788, help="服务端口 (默认: 27788)")
    parser.add_argument("--skip-build", action="store_true", help="跳过前端构建")
    parser.add_argument("--rebuild", action="store_true", help="强制重新构建前端")
    parser.add_argument('--no-browser', action='store_true', help='不打开浏览器')
    parser.add_argument('--bundled-runtime', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.rebuild and args.skip_build:
        parser.error('--rebuild 与 --skip-build 不能同时使用')
    if args.skip_build and not frontend_ready():
        parser.error('没有已构建的前端，不能跳过构建')
    if args.port != 27788:
        parser.error('当前扩展连接固定使用 27788，请勿更改服务端口')

    print("=== JobsIn 启动 ===")
    print(f"系统: {platform.system()} {platform.machine()}")
    print()

    check_python()
    if not args.rebuild and already_running(args.port, not args.no_browser):
        return
    if args.bundled_runtime:
        if args.rebuild or not frontend_ready():
            parser.error('离线启动包不支持重建，请重新解压完整的启动包')
        os.environ['JOBSIN_DESKTOP'] = '1'
        os.environ['JOBSIN_EXTENSION_DIR'] = str(DIR / 'chrome_extension')
        start_server(port=args.port, open_browser=not args.no_browser, python=sys.executable)
        return
    needs_build = args.rebuild or not frontend_ready()
    if needs_build:
        check_node()
    setup_venv()
    install_backend_deps()
    if needs_build:
        install_frontend_deps()
        build_frontend(force=args.rebuild)
    start_server(port=args.port, open_browser=not args.no_browser)


if __name__ == "__main__":
    main()
