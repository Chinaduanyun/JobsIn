import json
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from app.local_auth import workspace_access
from sqlmodel import select, func
from app.database import get_session
from app.models import Job, JobAnalysis, Resume, SystemConfig, now_shanghai
from app.workspace_models import JobProgress, WorkTask
from app.services.extension_bridge import extension_bridge
from app.services import work_queue, keyword_suggestions
from app.services.job_screening import enrich

router=APIRouter()

async def analysis_freshness(session,job_id,analysis):
    if not analysis:return 'unknown'
    tasks=(await session.execute(select(WorkTask).where(WorkTask.job_id==job_id,WorkTask.kind=='analyze',WorkTask.status=='completed').order_by(WorkTask.created_at.desc()))).scalars().all()
    bound=next((t for t in tasks if json.loads(t.result_json).get('id')==analysis.id),None)
    if not bound:return 'unknown'
    try:return 'current' if bound.fingerprint==await work_queue.fingerprint(session,'analyze',job_id) else 'stale'
    except ValueError:return 'stale'


class Preferences(BaseModel):
    city: str=''
    salary_min: int=Field(default=0,ge=0)
    keywords: str=''
    exclude_keywords: str=''
    remote_only: bool=False

class ProfileUpdate(BaseModel):
    name: str=Field(default='我的简历',max_length=200)
    content: str=Field(max_length=100000)
    preferences: Preferences=Field(default_factory=Preferences)

class ProgressUpdate(BaseModel):
    stage: Literal['new','saved','contacted','interview','closed'] | None = None
    note: str|None=Field(default=None,max_length=10000)

class AIRequest(BaseModel):
    job_id: int
    force: bool=False

class SuggestionRequest(BaseModel):
    fingerprint: str = Field(min_length=64,max_length=64)

@router.get('/profile/suggestions')
async def suggestions(session:AsyncSession=Depends(get_session)):
    try:return await keyword_suggestions.get_cached(session)
    except ValueError as e:raise HTTPException(400,str(e))

@router.post('/profile/suggestions')
async def generate_suggestions(data:SuggestionRequest):
    try:return await keyword_suggestions.generate(data.fingerprint)
    except ValueError as e:raise HTTPException(400,str(e))
    except Exception:raise HTTPException(502,'建议生成失败，请检查模型配置后重试；简历已经保存')

@router.get('/profile')
async def profile(session:AsyncSession=Depends(get_session)):
    resume=(await session.execute(select(Resume).where(Resume.is_active==True))).scalar_one_or_none()
    prefs=await session.get(SystemConfig,'workspace_preferences')
    return {'resume':resume,'preferences':json.loads(prefs.value) if prefs else Preferences().model_dump()}

@router.put('/profile')
async def update_profile(data:ProfileUpdate,session:AsyncSession=Depends(get_session)):
    resume=(await session.execute(select(Resume).where(Resume.is_active==True))).scalar_one_or_none()
    if not resume: resume=Resume();session.add(resume)
    resume.name=data.name;resume.content=data.content;resume.updated_at=now_shanghai()
    prefs=await session.get(SystemConfig,'workspace_preferences')
    if not prefs: prefs=SystemConfig(key='workspace_preferences');session.add(prefs)
    prefs.value=data.preferences.model_dump_json()
    await session.commit();await session.refresh(resume)
    return {'resume':resume,'preferences':data.preferences}

@router.get('/status')
async def status(session:AsyncSession=Depends(get_session)):
    resume=(await profile(session))['resume']
    key=await session.get(SystemConfig,'ai_api_key')
    counts={
      'jobs':(await session.execute(select(func.count()).select_from(Job))).scalar(),
      'analyzed':(await session.execute(select(func.count(func.distinct(JobAnalysis.job_id))))).scalar(),
      'saved':(await session.execute(select(func.count()).select_from(JobProgress).where(JobProgress.stage=='saved'))).scalar(),
    }
    tasks=(await session.execute(select(WorkTask).order_by(WorkTask.created_at.desc()).limit(20))).scalars().all()
    return {'extension':extension_bridge.get_status(),'resume_ready':bool(resume and resume.content.strip()),'ai_configured':bool(key and key.value),'counts':counts,'tasks':[work_queue.serialize(t) for t in tasks],'agent':{'cli':True,'mcp':True}}

class ManualJob(BaseModel):
    title: str = Field(max_length=180)
    company: str = Field(default='', max_length=180)
    description: str = Field(max_length=50000)


@router.post('/jobs/manual', dependencies=[Depends(workspace_access)])
async def save_manual_job(data: ManualJob, session: AsyncSession = Depends(get_session)):
    fields = {name: value.strip() for name, value in data.model_dump().items()}
    if not fields['title'] or not fields['description']:
        raise HTTPException(422, '请填写岗位名称和岗位描述。')
    # Serialize the lookup + insert, including double clicks across different tabs.
    await session.execute(text('BEGIN IMMEDIATE'))
    existing = (await session.execute(select(Job.id).filter_by(platform='manual', **fields))).scalars().first()
    if existing is not None:
        return {'id': existing, 'created': False}
    job = Job(platform='manual', **fields)
    session.add(job)
    await session.flush()
    job_id = job.id
    await session.commit()
    return {'id': job_id, 'created': True}


@router.get('/jobs')
async def jobs(keyword:str='',stage:str='',page:int=Query(1,ge=1),size:int=Query(30,ge=1,le=100),session:AsyncSession=Depends(get_session)):
    stmt=select(Job).outerjoin(JobProgress,JobProgress.job_id==Job.id)
    if keyword: stmt=stmt.where(Job.title.contains(keyword)|Job.company.contains(keyword))
    if stage=='new':stmt=stmt.where((JobProgress.stage=='new')|(JobProgress.job_id==None))
    elif stage:stmt=stmt.where(JobProgress.stage==stage)
    total=(await session.execute(select(func.count()).select_from(stmt.subquery()))).scalar()
    rows=(await session.execute(stmt.order_by(Job.collected_at.desc(),Job.id.desc()).offset((page-1)*size).limit(size))).scalars().all()
    ids=[j.id for j in rows]; analyses={};progress={}
    if ids:
        for a in (await session.execute(select(JobAnalysis).where(JobAnalysis.job_id.in_(ids)).order_by(JobAnalysis.id.desc()))).scalars():
            analyses.setdefault(a.job_id,a)
        progress={p.job_id:p for p in (await session.execute(select(JobProgress).where(JobProgress.job_id.in_(ids)))).scalars()}
    profile_data=await profile(session)
    resume=profile_data['resume']
    prefs=profile_data['preferences']
    items=[]
    for job in rows:
        a=analyses.get(job.id);p=progress.get(job.id)
        items.append({**job.model_dump(mode='json'),**enrich(job,prefs),'stage':p.stage if p else 'new','note':p.note if p else '', 'analysis':a.model_dump(mode='json') if a else None,'analysis_stale':bool(a and resume and resume.updated_at>a.created_at),'detail_complete':bool(job.description.strip()),'analysis_freshness':await analysis_freshness(session,job.id,a)})
    return {'items':items,'total':total,'page':page,'size':size}

@router.get('/jobs/{job_id}')
async def job_detail(job_id:int,session:AsyncSession=Depends(get_session)):
    job=await session.get(Job,job_id)
    if not job:raise HTTPException(404,'岗位不存在')
    p=await session.get(JobProgress,job_id)
    a=(await session.execute(select(JobAnalysis).where(JobAnalysis.job_id==job_id).order_by(JobAnalysis.id.desc()).limit(1))).scalar_one_or_none()
    profile_data=await profile(session)
    resume=profile_data['resume']
    return {**job.model_dump(mode='json'),**enrich(job,profile_data['preferences']),'stage':p.stage if p else 'new','note':p.note if p else '', 'analysis':a.model_dump(mode='json') if a else None,'analysis_stale':bool(a and resume and resume.updated_at>a.created_at),'detail_complete':bool(job.description.strip()),'analysis_freshness':await analysis_freshness(session,job.id,a)}

@router.patch('/jobs/{job_id}')
async def progress(job_id:int,data:ProgressUpdate,session:AsyncSession=Depends(get_session)):
    if not await session.get(Job,job_id):raise HTTPException(404,'岗位不存在')
    item=await session.get(JobProgress,job_id)
    if not item:item=JobProgress(job_id=job_id);session.add(item)
    if data.stage is not None:item.stage=data.stage;item.updated_at=now_shanghai()
    if data.note is not None:item.note=data.note
    await session.commit();return {'ok':True}

async def enqueue(kind,data):
    try: task=await work_queue.enqueue(kind,data.job_id,data.force)
    except ValueError as e:raise HTTPException(400,str(e))
    return {'task_id':task.id}

@router.post('/analyze')
async def analyze(data:AIRequest):return await enqueue('analyze',data)

@router.post('/greeting')
async def greeting(data:AIRequest):return await enqueue('greeting',data)

@router.get('/tasks/{task_id}')
async def task(task_id:str,session:AsyncSession=Depends(get_session)):
    item=await session.get(WorkTask,task_id)
    if not item:raise HTTPException(404,'任务不存在')
    return work_queue.serialize(item)

@router.post('/tasks/{task_id}/cancel')
async def cancel(task_id:str):
    try:return work_queue.serialize(await work_queue.cancel(task_id))
    except ValueError as e:raise HTTPException(404,str(e))
