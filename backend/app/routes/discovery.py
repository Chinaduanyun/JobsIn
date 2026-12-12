from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from typing import Literal
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select
from app.database import get_session
from app.models import Job, JobAnalysis
from app.workspace_models import DiscoveryRun, JobProgress
from app.services import discovery
from app.services.job_screening import enrich, posting_key, preferences
from app.routes.workspace import analysis_freshness

router = APIRouter()
RECOMMENDATION_CUTOFF = 0.6


class RunCreate(BaseModel):
    mode: Literal['existing', 'collect'] = 'existing'
    keywords: list[str] | None = Field(default=None, max_length=3)
    city: str | None = Field(default=None, max_length=100)
    max_pages: int = Field(default=2, ge=1, le=2)
    target_new_jobs: int = Field(default=20, ge=1, le=20)
    analyze_existing: bool = False


@router.post('/runs')
async def create_run(data: RunCreate):
    if data.keywords and any(not k.strip() or len(k)>100 for k in data.keywords):
        raise HTTPException(422, '关键词不能为空或超过100字符')
    try: return discovery.serialize(await discovery.create(data))
    except ValueError as exc: raise HTTPException(409 if '运行中' in str(exc) or '现有采集' in str(exc) else 400, str(exc))


@router.get('/runs')
async def runs(session: AsyncSession=Depends(get_session)):
    rows=(await session.execute(select(DiscoveryRun).order_by(DiscoveryRun.created_at.desc()).limit(50))).scalars().all()
    return {'items':[discovery.serialize(await discovery.refresh(r.id)) for r in rows]}


@router.post('/runs/{run_id}/cancel')
async def cancel(run_id: str):
    try:return discovery.serialize(await discovery.cancel(run_id))
    except ValueError as exc:raise HTTPException(404,str(exc))


@router.get('/opportunities')
async def opportunities(limit:int=Query(20,ge=1,le=100),session:AsyncSession=Depends(get_session)):
    # Rank only exact task-associated, currently valid analyses; no historical score fallback.
    rows=(await session.execute(select(JobAnalysis).order_by(JobAnalysis.overall_score.desc(),JobAnalysis.id.desc()))).scalars().all()
    prefs=await preferences(session)
    items=[];seen=set()
    latest={}
    for a in rows:latest[a.job_id]=max(a.id,latest.get(a.job_id,0))
    for a in rows:
        if a.id!=latest[a.job_id] or a.overall_score<RECOMMENDATION_CUTOFF:continue
        job=await session.get(Job,a.job_id)
        if not job:continue
        p=await session.get(JobProgress,job.id)
        if p and p.stage in ('closed','contacted','interview'):continue
        info=enrich(job,prefs)
        if info['screening']['status']=='excluded':continue
        if await analysis_freshness(session,job.id,a)!='current':continue
        key = posting_key(job)
        if key in seen:continue
        seen.add(key)
        reasons = info['screening']['matches'] or [f'按当前档案评分，达到推荐门槛（{RECOMMENDATION_CUTOFF * 100:g} 分）；未发现明确不符的条件']
        items.append({**job.model_dump(mode='json'),**info,'stage':p.stage if p else 'new','note':p.note if p else '',
                      'analysis':a.model_dump(mode='json'),'analysis_freshness':'current','analysis_stale':False,
                      'detail_complete':bool(job.description.strip()),
                      'recommendation':{'label':'优先了解' if a.overall_score>=0.8 else '值得确认','reasons':reasons}})
    return {'items':items[:limit],'total':len(items),'recommendation_cutoff':RECOMMENDATION_CUTOFF,'score_note':'模型匹配分用于排序，不是客观录用概率；未知条件需自行核实'}
