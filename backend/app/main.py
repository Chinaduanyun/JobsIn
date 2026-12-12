import logging
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse
from urllib.parse import urlsplit

from app.database import DB_PATH, init_db
from app.storage import prepare_upgrade
from app.local_auth import WORKSPACE_ORIGINS, workspace_access
from app.routes import jobs, tasks, resumes, ai, browser, config, applications, extension, workspace, chat, inbox
from app.services import work_queue, discovery
from app.routes import discovery as discovery_routes

# 配置日志级别 — app 模块用 DEBUG
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-5s [%(name)s] %(message)s",
    datefmt="%H:%M:%S",
)
logging.getLogger("app").setLevel(logging.DEBUG)


@asynccontextmanager
async def lifespan(app: FastAPI):
    marker = prepare_upgrade(DB_PATH, APP_VERSION)
    await init_db()
    if marker is not None:
        marker.write_text(APP_VERSION, encoding='utf8')
    await chat.recover()
    # Interrupt discovery-owned pending work before the shared queue can claim it.
    await discovery.start()
    await work_queue.start()
    try:
        yield
    finally:
        await discovery.stop()
        await work_queue.stop()


APP_VERSION = '1.8.0-dev'
app = FastAPI(title='JobsIn', version=APP_VERSION, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(WORKSPACE_ORIGINS),
    allow_origin_regex=r"chrome-extension://[a-p]{32}",
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.middleware('http')
async def local_origin_guard(request: Request, call_next):
    host = request.headers.get('host', '').split(':', 1)[0].lower()
    if host not in {'localhost', '127.0.0.1', 'test'}:
        return JSONResponse({'detail': '不允许此主机名访问本地工作台'}, status_code=403)
    origin = request.headers.get('origin')
    if request.url.path.startswith('/api/') and origin:
        parsed = urlsplit(origin)
        local_ui = origin in WORKSPACE_ORIGINS
        extension_origin = parsed.scheme == 'chrome-extension' and len(parsed.netloc) == 32 and all(c in 'abcdefghijklmnop' for c in parsed.netloc)
        companion_origin = origin == 'https://www.zhipin.com' and request.url.path in {'/api/extension/companion-save', '/api/extension/generate-greeting'}
        if not (local_ui or extension_origin or companion_origin):
            return JSONResponse({'detail': '不允许此网页访问本地工作台'}, status_code=403)
    return await call_next(request)


# API 路由
app.include_router(chat.router, prefix='/api', tags=['chat'], dependencies=[Depends(workspace_access)])
app.include_router(inbox.router, prefix='/api', tags=['inbox'], dependencies=[Depends(workspace_access)])
app.include_router(discovery_routes.router, prefix='/api/discovery', tags=['discovery'])
app.include_router(workspace.router, prefix='/api/workspace', tags=['workspace'])
app.include_router(jobs.router, prefix="/api/jobs", tags=["jobs"])
app.include_router(tasks.router, prefix="/api/tasks", tags=["tasks"])
app.include_router(resumes.router, prefix="/api/resumes", tags=["resumes"])
app.include_router(ai.router, prefix="/api/ai", tags=["ai"])
app.include_router(browser.router, prefix="/api/browser", tags=["browser"])
app.include_router(config.router, prefix="/api/config", tags=["config"])
app.include_router(applications.router, prefix="/api/applications", tags=["applications"])
app.include_router(extension.router, prefix="/api/extension", tags=["extension"])

@app.get("/api/health")
async def health():
    return {"status": "ok"}

@app.get("/api/version")
async def version():
    return {"version": APP_VERSION}

# 前端静态文件（生产模式）— SPA 路由支持
resource_root = Path(sys._MEIPASS) if getattr(sys, 'frozen', False) else Path(__file__).resolve().parents[2]
frontend_dist = resource_root / 'frontend' / 'dist'


@app.get('/api/local/folders', dependencies=[Depends(workspace_access)])
async def local_folders():
    directory = Path(os.environ.get('JOBSIN_EXTENSION_DIR') or resource_root / 'chrome_extension')
    return {'extension': str(directory) if (directory / 'manifest.json').is_file() else '',
            'storage': str(DB_PATH.parent), 'desktop': os.environ.get('JOBSIN_DESKTOP') == '1'}

if frontend_dist.exists():
    # 静态资源 (JS/CSS/images)
    app.mount("/assets", StaticFiles(directory=str(frontend_dist / "assets")), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(request: Request, full_path: str):
        """SPA catch-all: 非 API 请求都返回 index.html"""
        file_path = (frontend_dist / full_path).resolve()
        if not file_path.is_relative_to(frontend_dist.resolve()):
            return JSONResponse({'detail':'Not found'}, status_code=404)
        if file_path.is_file():
            return FileResponse(file_path)
        return FileResponse(frontend_dist / "index.html")
