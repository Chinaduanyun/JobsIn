"""Owner-provisioned local credentials; no HTTP bootstrap endpoint."""
import hmac
import os
from pathlib import Path
import re
import secrets
from uuid import UUID
import stat

from fastapi import HTTPException, Request

from app.database import DB_PATH

_credential = re.compile(r'[0-9a-f]{64}')


def owner_secret(path: Path) -> str:
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    except FileExistsError:
        pass
    else:
        with os.fdopen(fd, 'w') as handle:
            handle.write(secrets.token_hex(32) + '\n')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)) as handle:
        info = os.fstat(handle.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise RuntimeError(f'Unsafe JobsIn credential file: {path}')
        secret = handle.read(66).strip()
    if not _credential.fullmatch(secret):
        raise RuntimeError(f'Invalid JobsIn credential file: {path}')
    return secret


def initialize(app):
    folder = DB_PATH.parent
    app.state.workspace_secret = owner_secret(folder / 'workspace.key')
    app.state.extension_secret = owner_secret(folder / 'extension.key')


def require_secret(request: Request, role: str):
    expected = getattr(request.app.state, role + '_secret', None)
    supplied = request.headers.get('x-jobsin-' + role, '')
    if not expected or not _credential.fullmatch(supplied) or not hmac.compare_digest(expected, supplied):
        raise HTTPException(401, '请使用本机所有者配对凭据。')


WORKSPACE_ORIGINS = {
    'http://localhost:27788', 'http://127.0.0.1:27788',
    'http://localhost:5173', 'http://127.0.0.1:5173',
}


def workspace_access(request: Request):
    origin = request.headers.get('origin')
    if origin and origin not in WORKSPACE_ORIGINS:
        raise HTTPException(403, '仅允许本机工作台访问。')
    require_secret(request, 'workspace')


def extension_access(request: Request):
    require_secret(request, 'extension')
    session = request.headers.get('x-jobsin-extension-session', '')
    identity = request.headers.get('x-jobsin-extension-id', '')
    origin = request.headers.get('origin', '')
    try:
        valid_session = str(UUID(session)) == session
    except ValueError:
        valid_session = False
    if (not valid_session or not re.fullmatch(r'[a-p]{32}', identity)
            or (origin and origin != 'chrome-extension://' + identity)):
        raise HTTPException(401, '扩展配对会话无效。')
    return (identity, session)
