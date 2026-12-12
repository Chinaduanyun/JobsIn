"""Windowed entry point. Only the owning window can stop its in-process server."""
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import socket
import sys
import threading
import webbrowser

from start import is_jobsin

HOST, PORT = '127.0.0.1', 27788
URL = f'http://{HOST}:{PORT}'


def log_path():
    if sys.platform == 'win32':
        return Path(os.environ['LOCALAPPDATA']) / 'JobsIn/Logs/launcher.log'
    return Path.home() / 'Library/Logs/JobsIn/launcher.log'


def extension_dir(executable):
    # macOS: JobsIn.app/Contents/MacOS/JobsIn; Windows: JobsIn.exe
    parent = executable.parents[3] if sys.platform == 'darwin' else executable.parent
    return parent / 'chrome_extension'


def make_server():
    # Import only after environment setup and port reservation: importing app
    # initializes the database engine and must not run for duplicate launches.
    import uvicorn
    from app.main import app
    return uvicorn.Server(uvicorn.Config(
        app, host=HOST, port=PORT, log_config=None, access_log=False,
        loop='asyncio', http='h11', ws='none', timeout_graceful_shutdown=10,
    ))


class Service(threading.Thread):
    server = None
    duplicate = False
    error = '启动失败，请查看日志，确认已完整解压后重试。'

    def __init__(self):
        super().__init__(daemon=True)
        self.stopping = threading.Event()

    def stop(self):
        self.stopping.set()
        if self.server:
            self.server.should_exit = True

    def run(self):
        try:
            with socket.socket() as sock:
                if os.name != 'nt':
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                try:
                    sock.bind((HOST, PORT))
                    sock.listen()
                except OSError:
                    self.duplicate = is_jobsin(PORT)
                    if not self.duplicate:
                        self.error = '端口 27788 不可用。请等待原工作台启动完成或检查端口占用。'
                        logging.exception(self.error)
                    return
                extension = extension_dir(Path(sys.executable))
                dist = Path(sys._MEIPASS) / 'frontend/dist'
                if not (extension / 'manifest.json').is_file() or not (dist / 'index.html').is_file() or not (dist / 'assets').is_dir():
                    self.error = '请完整解压并移动整个 JobsIn 文件夹，保留旁边的 chrome_extension，再重试。'
                    raise FileNotFoundError(self.error)
                os.environ.update(JOBSIN_DESKTOP='1', JOBSIN_EXTENSION_DIR=str(extension))
                self.server = make_server()
                if not self.stopping.is_set():
                    self.server.run(sockets=[sock])
        except (Exception, SystemExit):
            logging.exception('JobsIn 启动或运行失败')


def main():
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk
    window = tk.Tk()
    window.title('JobsIn')
    try:
        log = log_path()
        log.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        handler = RotatingFileHandler(log, maxBytes=512_000, backupCount=1, encoding='utf-8')
        # Exclude application payloads, HTTP logs and access traces.
        handler.addFilter(lambda record: record.name in ('root', 'uvicorn.error'))
        handler.setLevel(logging.WARNING)
        logging.basicConfig(handlers=[handler], level=logging.WARNING,
                            format='%(asctime)s %(levelname)s %(message)s', force=True)
    except (OSError, KeyError) as exc:
        messagebox.showerror('JobsIn', f'无法写入启动日志，请检查文件夹权限。\n{exc}')
        window.destroy()
        return

    os.environ['JOBSIN_DESKTOP'] = '1'
    from app.storage import data_home, snapshot
    database = data_home() / 'findjobs.db'
    if not database.exists() and not is_jobsin(PORT):
        migrate = messagebox.askyesnocancel('第一次打开桌面版',
            '要从旧版 JobsIn 复制岗位、简历和设置吗？\n\n是：选择旧版 backend/data/findjobs.db。\n否：使用全新工作台。\n取消：暂不启动。\n\n只选择自己的数据库，原文件不会修改。')
        if migrate is None:
            window.destroy()
            return
        if migrate:
            source = filedialog.askopenfilename(title='选择旧版 findjobs.db', filetypes=[('JobsIn', '*.db')])
            if not source:
                window.destroy()
                return
            try:
                snapshot(Path(source), database)
            except Exception:
                messagebox.showerror('未导入', '请退出旧版，确认选择了自己的 findjobs.db 且目标目录没有已有数据，然后重试。原文件未修改。')
                window.destroy()
                return

    def reopen():
        try:
            if webbrowser.open(URL):
                return
        except Exception:
            logging.exception('无法打开浏览器')
        status.set(f'请在浏览器中打开 {URL}')

    def close():
        service.stop()
        if service.is_alive():
            status.set('正在停止工作台…')
            primary.configure(state='disabled')
            window.after(150, close)
        else:
            window.destroy()

    def watch():
        if service.stopping.is_set():
            return
        if not service.is_alive():
            if service.duplicate:
                reopen()
                messagebox.showinfo('JobsIn', f'工作台已在运行：{URL}\n如需停止，请使用原启动窗口。')
                window.destroy()
                return
            status.set(service.error)
            primary.configure(text='重试', command=start, state='normal')
            return
        if service.server and service.server.started and primary.instate(['disabled']):
            status.set(f'工作台已就绪：{URL}\n请保留本窗口，关闭将停止服务。')
            primary.configure(text='重新打开工作台', command=reopen, state='normal')
            reopen()
        window.after(250, watch)

    def start():
        nonlocal service
        status.set('正在启动 JobsIn…')
        primary.configure(state='disabled')
        service = Service()
        service.start()
        watch()

    service = None
    status = tk.StringVar()
    ttk.Label(window, textvariable=status, wraplength=420, padding=20).pack()
    primary = ttk.Button(window, text='打开工作台')
    primary.pack()
    ttk.Button(window, text='停止并退出', command=close).pack(pady=8)
    ttk.Label(window, text=f'启动日志：{log}', wraplength=420, padding=10).pack()
    window.protocol('WM_DELETE_WINDOW', close)
    if sys.platform == 'darwin':
        def reactivate():
            window.deiconify()
            if service and service.is_alive() and service.server and service.server.started:
                reopen()

        window.createcommand('tk::mac::Quit', close)
        window.createcommand('tk::mac::ReopenApplication', reactivate)
    start()
    try:
        window.mainloop()
    finally:
        service.stop()
        service.join(timeout=15)


def offline_check():
    """Exercise the shipped runtime without touching user data or launching a browser."""
    import tempfile
    import time
    import http.client
    import json
    import tkinter as tk
    tk.Tcl()
    with tempfile.TemporaryDirectory() as folder:
        os.environ.update(HOME=folder, LOCALAPPDATA=folder, USERPROFILE=folder)
        with socket.socket() as sock:
            sock.bind((HOST, 0))
            global PORT
            PORT = sock.getsockname()[1]
        service = Service()
        service.start()
        try:
            for _ in range(200):
                if service.server and service.server.started:
                    break
                if not service.is_alive():
                    return 1
                time.sleep(.1)
            else:
                return 1
            for path in ['/', '/settings', '/api/health', '/api/local/folders', '/api/config', '/api/resumes/import?format=txt']:
                conn = http.client.HTTPConnection(HOST, PORT, timeout=10)
                try:
                    if path.startswith('/api/resumes'):
                        conn.request('POST', path, b'Example resume', {'Content-Type':'application/octet-stream'})
                    else:
                        conn.request('GET', path)
                    response = conn.getresponse()
                    body = response.read()
                    if response.status != 200 or not body:
                        return 2
                    if path == '/api/local/folders' and not Path(json.loads(body)['storage']).resolve().is_relative_to(Path(folder).resolve()):
                        return 3
                    if path.startswith('/api/resumes') and b'Example resume' not in body:
                        return 4
                finally:
                    conn.close()
            return 0
        finally:
            service.stop()
            service.join(timeout=15)


if __name__ == '__main__':
    import multiprocessing
    multiprocessing.freeze_support()
    if sys.argv[1:] == ['--offline-check']:
        sys.exit(offline_check())
    main()
