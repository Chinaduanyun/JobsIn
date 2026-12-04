"""Content-addressed suggestions; no automatic collection and no secret in cache."""
import asyncio
import hashlib
import json
from sqlmodel import select
from app.database import async_session
from app.models import Resume, SystemConfig
from app.services import ai_service

_lock = asyncio.Lock()

def digest(content):
    return hashlib.sha256(('keywords-v1\n'+content.strip()).encode()).hexdigest()

async def current(session):
    resume=(await session.execute(select(Resume).where(Resume.is_active==True))).scalar_one_or_none()
    if not resume or not resume.content.strip():raise ValueError('请先保存简历')
    return resume,digest(resume.content)

async def get_cached(session):
    resume,key=await current(session)
    row=await session.get(SystemConfig,'keyword_suggestions:'+key)
    return {'fingerprint':key,'status':'ready' if row else 'missing','items':json.loads(row.value) if row else []}

async def generate(expected):
    async with _lock:
        async with async_session() as session:
            resume,key=await current(session)
            if expected!=key:raise ValueError('简历已经更新，请重新读取建议')
            cached=await session.get(SystemConfig,'keyword_suggestions:'+key)
            if cached:return {'fingerprint':key,'status':'ready','items':json.loads(cached.value)}
            resume_id=resume.id
        items=await ai_service.suggest_keywords(resume_id)
        async with async_session() as session:
            _,latest=await current(session)
            # A changed resume must never receive the previous resume's candidates.
            if latest!=key:raise ValueError('生成期间简历已更新，请为新简历重新生成')
            session.add(SystemConfig(key='keyword_suggestions:'+key,value=json.dumps(items,ensure_ascii=False)))
            await session.commit()
        return {'fingerprint':key,'status':'ready','items':items}
