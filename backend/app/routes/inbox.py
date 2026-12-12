"""Local BOSS inbox; only UI actions read or select a browser conversation."""
import json
import time
from typing import Literal
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StrictBool, ValidationError
from sqlalchemy import case
from sqlmodel import select

from app.chat_models import ChatAttempt, InboxConversation
from app.routes import chat

router = APIRouter()


class Summary(BaseModel):
    conversation_id: str = Field(min_length=1, max_length=200)
    recruiter_id: str = Field(min_length=1, max_length=200)
    recruiter: str = Field(min_length=1, max_length=200)
    company: str = Field(max_length=200)
    sender: str = Field(max_length=200)
    time: str = Field(max_length=100)
    preview: str = Field(max_length=500)
    anchor: str = Field(max_length=200)
    direction: Literal['incoming', 'outgoing', 'unknown']
    unread: StrictBool | None


class Source(BaseModel):
    tab_id: int = Field(ge=0)
    document_id: str = Field(min_length=1, max_length=200)
    url: str = Field(max_length=4096)


class Listing(Source):
    items: list[Summary] = Field(max_length=100)


class Conversation(BaseModel):
    conversation_id: str = Field(min_length=1, max_length=200)


class DraftRequest(chat.Target):
    job_id: int | None = Field(default=None, gt=0)


class Batch(BaseModel):
    consent: StrictBool
    limit: int = Field(default=3, ge=1, le=3)


def summary(row):
    item = Summary.model_validate_json(row.summary)
    return {**item.model_dump(), 'synced_at': row.synced_at, 'has_messages': bool(row.snapshot), 'in_latest_sync': bool(row.source),
            'pending_reply': None if not item.anchor.strip() or item.direction == 'unknown' else item.direction == 'incoming'}


@router.get('/inbox')
async def list_inbox():
    async with chat.async_session() as db:
        rows = (await db.execute(select(InboxConversation).order_by(InboxConversation.synced_at.desc(), InboxConversation.position).limit(100))).scalars()
        return [summary(row) for row in rows if row.source or not row.conversation_id.startswith('panel:')]


class ChatPageRequest(BaseModel):
    focus: StrictBool = False


@router.post('/inbox/chat-page')
async def chat_page(data: ChatPageRequest):
    # Opening a tab must not select a conversation or initiate a send.
    async with chat._lock:
        bridge = chat.extension_bridge
        if not bridge.connected:
            raise HTTPException(409, '请先连接 Chrome 扩展。')
        if bridge.extension_version not in chat.CHAT_PAGE_VERSIONS:
            raise HTTPException(409, '请在 Chrome 中重新加载最新版 JobsIn 助手。')
        if not bridge.logged_in or bridge.security_check:
            raise HTTPException(409, '请先在 Chrome 登录 BOSS 或完成验证。')
        result = await chat.browser_command('bound_chat_ensure', bridge.extension_session, focus=data.focus)
        if result.get('state') not in ('opened', 'reused'):
            raise HTTPException(409, '未能确认聊天页状态，请检查 Chrome。')
        return {'state': result['state']}


@router.post('/inbox/visible')
async def visible_snippets():
    # Unverified text is transient and never enters the recipient or draft tables.
    async with chat._lock:
        bridge = chat.extension_bridge
        if bridge.extension_version not in chat.CHAT_PAGE_VERSIONS or not bridge.logged_in or bridge.security_check:
            raise HTTPException(409, '请检查登录和扩展版本。')
        data = await chat.browser_command('bound_chat_visible', bridge.extension_session)
        snippets = data.get('snippets')
        if not isinstance(snippets, list) or not 1 <= len(snippets) <= 100 or not all(
                isinstance(s, str) and 0 < len(s) <= 500 for s in snippets):
            raise HTTPException(409, '未能读取列表预览。')
        return {'snippets': snippets}


@router.post('/inbox/inspect-structure')
async def inspect_structure():
    async with chat._lock:
        return await chat.browser_command('bound_chat_structure')


@router.post('/inbox/sync')
async def sync():
    async with chat._lock:
        session = chat.extension_bridge.extension_session
        raw = await chat.browser_command('bound_chat_inbox_list', session)
        try:
            data = Listing.model_validate(raw)
            url = urlsplit(data.url)
            ids = {item.conversation_id for item in data.items}
            if (url.scheme, url.netloc, url.path) != ('https', 'www.zhipin.com', '/web/geek/chat') or \
                    len(ids) != len(data.items) or not all(x.strip() for i in data.items for x in (i.conversation_id, i.recruiter_id, i.recruiter)):
                raise ValueError('invalid list identity')
        except (ValidationError, ValueError):
            raise HTTPException(409, '无法核实 BOSS 会话列表。') from None
        # Older adapters cannot distinguish an empty inbox from missing row markers.
        if not data.items:
            raise HTTPException(409, '未找到能核实身份的可见会话，无法判断列表是否为空。请在 BOSS 查看。')
        source = json.dumps([Source.model_validate(raw).model_dump(), session], sort_keys=True)
        now = time.time()
        async with chat.async_session() as db:
            # Sessions/rows no longer visible cannot be used for selection or preparation.
            old = (await db.execute(select(InboxConversation).where(InboxConversation.source != ''))).scalars()
            for row in old:
                if row.conversation_id not in ids:
                    item = Summary.model_validate_json(row.summary)
                    item.direction, item.unread = 'unknown', None
                    row.summary = item.model_dump_json()
                    row.source = ''
                    row.review_token = ''
            for position, item in enumerate(data.items):
                row = await db.get(InboxConversation, item.conversation_id)
                if row and row.recruiter_id != item.recruiter_id:
                    raise chat.stale()
                if not row:
                    row = InboxConversation(conversation_id=item.conversation_id, recruiter_id=item.recruiter_id,
                                            summary=item.model_dump_json(), synced_at=now)
                    db.add(row)
                if row.snapshot:
                    snap = chat.Snapshot.model_validate_json(row.snapshot)
                    if not item.anchor or item.anchor != snap.anchor or item.direction != snap.messages[-1].direction:
                        row.snapshot = ''
                    if not row.snapshot or source != row.source:
                        row.review_token = ''
                row.summary, row.synced_at, row.source, row.position = item.model_dump_json(), now, source, position
            await db.commit()
        return await list_inbox()


@router.get('/inbox/conversation')
async def read(conversation_id: str):
    async with chat.async_session() as db:
        row = await db.get(InboxConversation, conversation_id)
        if not row:
            raise HTTPException(404, '未同步此会话。')
        snap = chat.Snapshot.model_validate_json(row.snapshot) if row.snapshot else None
        return {'summary': summary(row), 'snapshot': snap, 'review_token': row.review_token}


@router.post('/inbox/open')
async def open_conversation(data: Conversation):
    async with chat._lock:
        async with chat.async_session() as db:
            row = await db.get(InboxConversation, data.conversation_id)
            if not row or not row.source:
                raise chat.stale()
            source, session = json.loads(row.source)
            session = tuple(session)
            if session != chat.extension_bridge.extension_session:
                raise chat.stale()
            expected = {**source, 'conversation_id': row.conversation_id, 'recruiter_id': row.recruiter_id}
            raw = await chat.browser_command('bound_chat_inbox_open', session, expected=expected)
            snap = chat.parse_snapshot(raw, readonly=True)
            can_send = raw.get('can_send', True) is True and not snap.conversation_id.startswith('panel:')
            if any(getattr(snap, name) != expected[name] for name in expected):
                raise chat.stale()
            last = snap.messages[-1]
            item = Summary.model_validate_json(row.summary)
            if last.id != item.anchor:
                item.sender = item.time = ''
            item.recruiter, item.company = snap.recruiter, snap.company
            item.sender = snap.recruiter if last.direction == 'incoming' else '我' if last.direction == 'outgoing' else item.sender
            # Opening can affect BOSS's own read marker; only a subsequent list read can verify it.
            item.unread = None
            item.direction, item.anchor, item.preview = last.direction, last.id, last.text[:500]
            row.snapshot, row.summary, row.review_token = snap.model_dump_json(), item.model_dump_json(), chat.digest(uuid4().hex)
            await db.commit()
        async with chat.async_session() as db:
            attempt = (await db.execute(select(ChatAttempt).where(ChatAttempt.conversation_id == data.conversation_id,
                ChatAttempt.status.in_(['sending', 'unknown', 'sent', 'failed'])).order_by(
                    case((ChatAttempt.status.in_(['sending', 'unknown']), 0), else_=1),
                    ChatAttempt.expires_at.desc()).limit(1))).scalars().first()
        return {**await read(data.conversation_id), 'can_send': can_send,
                'last_attempt': chat.public(attempt) if attempt else None}


async def revision(data, session=None):
    snap, _ = await chat.inbox_revision(data.conversation_id, data.review_token, session)
    if snap.anchor != data.anchor:
        raise chat.stale()
    return snap


@router.post('/inbox/check-next')
async def check_next(data: chat.Target, draft_only: bool = False):
    """Inspect only the already-selected panel. Never select a tab, compose or send."""
    async with chat._lock:
        session = chat.extension_bridge.extension_session
        if session is None:
            raise chat.stale()
        previous = await revision(data, session)
        if previous.messages[-1].direction != 'outgoing':
            raise chat.stale()
        if draft_only:
            raw = await chat.browser_command('bound_chat_snapshot', session, readonly=True)
            current = chat.parse_snapshot(raw, readonly=True)
        else:
            current = await chat.current(session)
        if previous == current:
            return {'changed': False}
        fields = ('tab_id', 'document_id', 'url', 'conversation_id', 'recruiter_id', 'recruiter', 'company', 'job_title')
        if (any(getattr(previous, k) != getattr(current, k) for k in fields)
                or len(current.messages) < 2 or current.messages[-2] != previous.messages[-1]
                or current.anchor in {m.id for m in previous.messages}
                or current.messages[-1].direction != 'incoming' or current.messages[-1].truncated):
            raise chat.stale()
        can_send = not current.conversation_id.startswith('panel:')
        if draft_only and can_send:
            try:
                can_send = await chat.current(session) == current
            except HTTPException:
                can_send = False
        async with chat.async_session() as db:
            row = await db.get(InboxConversation, data.conversation_id)
            if not row or row.review_token != data.review_token:
                raise chat.stale()
            item = Summary.model_validate_json(row.summary)
            item.direction, item.anchor, item.preview = 'incoming', current.anchor, current.messages[-1].text[:500]
            item.sender, item.time, item.unread = current.recruiter, '', None
            row.snapshot, row.summary, row.review_token = current.model_dump_json(), item.model_dump_json(), chat.digest(uuid4().hex)
            await db.commit()
        return {'changed': True, 'can_send': can_send,
                **await read(data.conversation_id)}


@router.post('/inbox/reply-draft')
async def draft(data: DraftRequest):
    snap = await revision(data)
    return await chat.prepare_draft(snap, data.job_id, lambda: revision(data), 'inbox')


@router.post('/inbox/prepare-drafts')
async def prepare(data: Batch):
    if not data.consent:
        raise HTTPException(422, '请明确同意本次草稿准备。')
    async with chat.async_session() as db:
        rows = (await db.execute(select(InboxConversation).where(InboxConversation.review_token != '')
                                 .order_by(InboxConversation.synced_at.desc(), InboxConversation.position).limit(100))).scalars()
        candidates = []
        for row in rows:
            snap = chat.Snapshot.model_validate_json(row.snapshot)
            if snap.messages[-1].direction == 'incoming' and summary(row)['pending_reply'] is True:
                candidates.append(DraftRequest(conversation_id=row.conversation_id, anchor=snap.anchor, review_token=row.review_token))
            if len(candidates) >= data.limit:
                break
    results = []
    for candidate in candidates:
        try:
            results.append({'conversation_id': candidate.conversation_id, 'anchor': candidate.anchor, 'draft': await draft(candidate)})
        except HTTPException as error:
            results.append({'conversation_id': candidate.conversation_id, 'anchor': candidate.anchor, 'error': error.detail})
    return results


@router.post('/inbox/send-preview')
async def preview(data: chat.Preview):
    async with chat._lock:
        session = chat.extension_bridge.extension_session
        if session is None:
            raise chat.stale()
        snap = await revision(data, session)
        if snap.conversation_id.startswith('panel:'):
            raise HTTPException(409, '只能读取当前聊天记录，请复制草稿后到 BOSS 发送。')
        if await chat.current(session) != snap:
            raise chat.stale()
        return await chat.create_preview(0, data, snap, 'inbox')
