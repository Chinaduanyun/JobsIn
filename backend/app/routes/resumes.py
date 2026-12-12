import asyncio

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from app.local_auth import workspace_access
from app.services import resume_import
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

from app.models import now_shanghai
from pydantic import BaseModel

from app.database import get_session
from app.models import Resume

router = APIRouter()


class ResumeUpdate(BaseModel):
    name: str = "默认简历"
    content: str


_import_slots = asyncio.Semaphore(2)


@router.post('/import', dependencies=[Depends(workspace_access)])
async def import_resume(request: Request, format: str):
    if format not in resume_import.FORMATS:
        raise HTTPException(415, '仅支持 PDF、DOCX、UTF-8 TXT 或 Markdown，请转换格式。')
    if _import_slots.locked():
        raise HTTPException(429, '正在导入其他文件，请稍后重试。')
    async with _import_slots:
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > resume_import.MAX_BYTES:
                raise HTTPException(413, '文件超过 5 MB，请精简后重试。')
            data.extend(chunk)
        if not data:
            raise HTTPException(400, '文件为空，请选择有正文的文件。')
        try:
            content = await run_in_threadpool(resume_import.preview, format, bytes(data))
        except resume_import.ImportFailure as exc:
            raise HTTPException(422, str(exc)) from exc
        return JSONResponse({'content': content}, headers={'Cache-Control': 'no-store'})


@router.get("")
async def list_resumes(session: AsyncSession = Depends(get_session)):
    result = await session.execute(select(Resume).order_by(Resume.updated_at.desc()))
    return result.scalars().all()


@router.get("/active")
async def get_active_resume(session: AsyncSession = Depends(get_session)):
    stmt = select(Resume).where(Resume.is_active == True)
    result = await session.execute(stmt)
    return result.scalar_one_or_none()


@router.post("")
async def create_resume(data: ResumeUpdate, session: AsyncSession = Depends(get_session)):
    # 新简历默认激活，其余设为非激活
    existing = await session.execute(select(Resume))
    for r in existing.scalars().all():
        r.is_active = False
    resume = Resume(name=data.name, content=data.content, is_active=True)
    session.add(resume)
    await session.commit()
    await session.refresh(resume)
    return resume


@router.put("/{resume_id}")
async def update_resume(resume_id: int, data: ResumeUpdate, session: AsyncSession = Depends(get_session)):
    resume = await session.get(Resume, resume_id)
    if not resume:
        return {"error": "not found"}
    resume.name = data.name
    resume.content = data.content
    resume.updated_at = now_shanghai()
    await session.commit()
    return resume


@router.delete("/{resume_id}")
async def delete_resume(resume_id: int, session: AsyncSession = Depends(get_session)):
    resume = await session.get(Resume, resume_id)
    if resume:
        await session.delete(resume)
        await session.commit()
    return {"ok": True}


@router.post("/{resume_id}/activate")
async def activate_resume(resume_id: int, session: AsyncSession = Depends(get_session)):
    resume = await session.get(Resume, resume_id)
    if not resume:
        return {"error": "not found"}
    # 取消所有其他简历的激活状态
    all_resumes = await session.execute(select(Resume))
    for r in all_resumes.scalars().all():
        r.is_active = (r.id == resume_id)
    await session.commit()
    return {"ok": True}
