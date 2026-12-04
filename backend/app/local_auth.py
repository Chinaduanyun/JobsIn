"""Passwordless loopback workspace. Bridge session IDs route replies, not logins."""
import ipaddress
import re
from uuid import UUID
from fastapi import HTTPException, Request

WORKSPACE_ORIGINS = {
    'http://localhost:27788', 'http://127.0.0.1:27788',
    'http://localhost:5173', 'http://127.0.0.1:5173',
}


def local_peer(request: Request):
    try:
        if request.client and ipaddress.ip_address(request.client.host).is_loopback:
            return
    except ValueError:
        pass
    raise HTTPException(403, '此操作仅限本机。')


def workspace_access(request: Request):
    local_peer(request)
    origin = request.headers.get('origin')
    if origin and origin not in WORKSPACE_ORIGINS:
        raise HTTPException(403, '仅允许本机工作台访问。')


def extension_access(request: Request):
    local_peer(request)
    session = request.headers.get('x-jobsin-extension-session', '')
    identity = request.headers.get('x-jobsin-extension-id', '')
    origin = request.headers.get('origin', '')
    try:
        valid_session = str(UUID(session)) == session
    except ValueError:
        valid_session = False
    if (not valid_session or not re.fullmatch(r'[a-p]{32}', identity)
            or (origin and origin != 'chrome-extension://' + identity)):
        raise HTTPException(401, '请重新加载 JobsIn 扩展以连接本机。')
    return (identity, session)
