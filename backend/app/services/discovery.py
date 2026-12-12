"""Persistent bounded discovery. No sending, query expansion, or restart replay."""
import asyncio
import json
from uuid import uuid4
from sqlalchemy import text
from sqlmodel import select
from app.database import async_session
from app.models import CollectionTask, Job, Resume, SystemConfig
from app.workspace_models import DiscoveryRun, JobProgress, WorkTask
from app.services import work_queue
from app.services.job_screening import enrich, posting_key, preferences, terms
from app.services.scraper_factory import get_scraper
from app.services.extension_bridge import extension_bridge
from app.services.browser import boss_browser

ACTIVE = ('pending', 'collecting', 'analyzing')
_worker = None
_wakeup = asyncio.Event()


def serialize(run):
    cfg = json.loads(run.config_json)
    return {**run.model_dump(mode='json'), 'mode': cfg.get('mode', 'collect'), 'keywords': cfg['keywords'], **json.loads(run.counters)}


async def active(session):
    return (await session.execute(select(DiscoveryRun).where(DiscoveryRun.status.in_(ACTIVE)))).scalars().first()


async def create(data):
    async with async_session() as session:
        await session.execute(text('BEGIN IMMEDIATE'))
        if await active(session): raise ValueError('已有发现任务运行中')
        if data.mode == 'collect' and (await session.execute(select(CollectionTask).where(CollectionTask.status=='running'))).scalars().first():
            raise ValueError('请先停止现有采集任务')
        prefs = await preferences(session)
        keywords = data.keywords if data.keywords is not None else terms(prefs.get('keywords', ''))[:3]
        keywords = list(dict.fromkeys(k.strip() for k in keywords if k.strip()))
        if data.mode == 'collect' and not keywords: raise ValueError('请先设置搜索关键词')
        resume = (await session.execute(select(Resume).where(Resume.is_active==True))).scalars().first()
        cfg = {r.key:r.value for r in (await session.execute(select(SystemConfig))).scalars()}
        if not resume or not resume.content.strip(): raise ValueError('请先完善求职档案')
        if not cfg.get('ai_api_key', '').strip(): raise ValueError('请先配置模型接口')
        # ai_service has a documented default model if none is saved.
        if 'ai_model' in cfg and not cfg['ai_model'].strip(): raise ValueError('请先配置模型名称')
        if data.mode == 'collect' and (not extension_bridge.connected or not boss_browser.logged_in): raise ValueError('请先连接扩展并登录 Boss')
        config = data.model_dump(); config.update(keywords=keywords, city=data.city if data.city is not None else prefs.get('city') or '全国')
        run = DiscoveryRun(id=uuid4().hex, config_json=json.dumps(config, ensure_ascii=False))
        session.add(run); await session.commit(); await session.refresh(run)
    _wakeup.set()
    return run


async def queue_jobs(run_id, ids, seen=None):
    if seen is None:
        seen = set()
    for job_id in ids:
        async with async_session() as session:
            run = await session.get(DiscoveryRun, run_id)
            if run.status not in ACTIVE: return
            job = await session.get(Job, job_id)
            p = await session.get(JobProgress, job_id)
            if not job or (p and p.stage in ('closed','contacted','interview')): continue
            screening = enrich(job, await preferences(session))['screening']
            if screening['status']=='excluded':
                excluded = set(json.loads(run.excluded_ids)); excluded.add(job_id)
                run.excluded_ids=json.dumps(sorted(excluded)); await session.commit(); continue
            if not job.description.strip(): continue
            key = posting_key(job)
            if key in seen: continue
        # enqueue_auto atomically records ownership in the same transaction as creation.
        try:
            if await work_queue.enqueue_auto(job_id, run_id):
                seen.add(key)
        except ValueError: continue


async def supplement(run_id, ids):
    visits = 0
    for job_id in ids:
        async with async_session() as session:
            run=await session.get(DiscoveryRun,run_id)
            if run.status not in ACTIVE or visits>=10:return
            job=await session.get(Job,job_id)
            p=await session.get(JobProgress,job_id)
            if not job or job.description.strip() or not job.url or (p and p.stage in ('closed','contacted','interview')):continue
            if enrich(job,await preferences(session))['screening']['status']=='excluded':continue
            url=job.url
            visits+=1
            counts=json.loads(run.counters);counts['detail_visits']=visits;run.counters=json.dumps(counts)
            await session.commit()
        try:
            detail=await get_scraper('boss').fetch_detail(url)
            if not detail.get('description','').strip():raise ValueError('详情仍不完整')
        except Exception:
            # Stop rather than repeatedly navigating a possible login/security challenge.
            async with async_session() as session:
                run=await session.get(DiscoveryRun,run_id)
                run.error='存量详情补全停止；请检查登录、安全验证或详情可用性。可在下次明确发起时重试。'
                await session.commit()
            return False
        async with async_session() as session:
            run=await session.get(DiscoveryRun,run_id)
            if run.status not in ACTIVE:return False
            job=await session.get(Job,job_id)
            if job and job.url==url:
                for key in ('description','salary','tags','city','experience','education','hr_name','hr_title','hr_active','company_size','company_industry'):
                    if detail.get(key):setattr(job,key,detail[key])
                await session.commit()
    return True


async def refresh(run_id):
    async with async_session() as session:
        await session.execute(text('BEGIN IMMEDIATE'))
        run = await session.get(DiscoveryRun, run_id)
        ids = json.loads(run.work_ids)
        tasks = (await session.execute(select(WorkTask).where(WorkTask.id.in_(ids)))).scalars().all() if ids else []
        collections = json.loads(run.collection_ids)
        collected = (await session.execute(select(Job.id).where(Job.task_id.in_(collections)))).scalars().all() if collections else []
        counts = dict(collected=len(collected), queued=len(tasks), completed=sum(t.status=='completed' for t in tasks),
                      failed=sum(t.status in ('failed','cancelled','interrupted','stale') for t in tasks), excluded=len(json.loads(run.excluded_ids)), detail_visits=json.loads(run.counters).get('detail_visits',0))
        run.counters=json.dumps(counts)
        if run.status=='analyzing' and all(t.status not in ('pending','running') for t in tasks):
            run.status='failed' if counts['failed'] or run.error else 'completed'
        await session.commit()
        return run


async def execute(run_id):
    async with async_session() as session:
        await session.execute(text('BEGIN IMMEDIATE'))
        run=await session.get(DiscoveryRun,run_id)
        if run.status != 'pending':return
        cfg=json.loads(run.config_json)
        run.status='collecting'; await session.commit()
        # Snapshot all saved IDs once; existing mode never invokes browser work.
        existing = cfg.get('mode', 'collect') == 'existing'
        backlog=(await session.execute(select(Job.id).order_by(Job.id))).scalars().all() if existing or cfg['analyze_existing'] else []
    supplemented=True if existing else await supplement(run_id,backlog)
    seen = set()
    await queue_jobs(run_id,backlog,seen)
    for keyword in (cfg['keywords'] if not existing and supplemented is not False else []):
        await refresh(run_id)
        async with async_session() as session:
            await session.execute(text('BEGIN IMMEDIATE'))
            run=await session.get(DiscoveryRun,run_id)
            if run.status not in ACTIVE:return
            count=json.loads(run.counters)['collected']
            if count>=cfg['target_new_jobs']: break
            scraper=get_scraper('boss')
            task=CollectionTask(keyword=keyword,city=cfg['city'],city_code=scraper.resolve_city_code(cfg['city']),mode='manual',max_pages=cfg['max_pages'],target_new_jobs=cfg['target_new_jobs']-count)
            session.add(task);await session.flush()
            run.current_task_id=task.id;run.collection_ids=json.dumps(json.loads(run.collection_ids)+[task.id]);await session.commit()
            task_id=task.id
        await scraper.run_task(task_id)
        async with async_session() as session:
            ids=(await session.execute(select(Job.id).where(Job.task_id==task_id))).scalars().all()
            task=await session.get(CollectionTask,task_id)
            failed=task.status!='completed'
        await queue_jobs(run_id,ids,seen)
        if failed:
            async with async_session() as session:
                run=await session.get(DiscoveryRun,run_id)
                if run.status in ACTIVE:
                    run.error='采集未完成；请检查扩展、登录或采集任务状态'
                    await session.commit()
            break
    async with async_session() as session:
        await session.execute(text('BEGIN IMMEDIATE'))
        run=await session.get(DiscoveryRun,run_id)
        if run.status in ACTIVE:run.status='analyzing';run.current_task_id=None;await session.commit()
    while True:
        run=await refresh(run_id)
        if run.status not in ACTIVE:return
        await asyncio.sleep(.2)


async def cancel(run_id, status='cancelled'):
    async with async_session() as session:
        await session.execute(text('BEGIN IMMEDIATE'))
        run=await session.get(DiscoveryRun,run_id)
        if not run:raise ValueError('任务不存在')
        if run.status not in ACTIVE:return run
        run.status=status
        task_id=run.current_task_id
        owned=json.loads(run.owned_work_ids)
        if task_id:
            task=await session.get(CollectionTask,task_id)
            if task and task.status in ('pending','running'):task.status='cancelled'
        for ident in owned:
            task=await session.get(WorkTask,ident)
            if task and task.status in ('pending','running'):
                task.status='cancelled';task.error='发现任务停止；已发出的请求可能仍计费，结果不发布'
        await session.commit()
    if task_id:await get_scraper('boss').cancel_task(task_id)
    return await refresh(run_id)


async def loop():
    while True:
        _wakeup.clear()
        async with async_session() as session:run=await active(session)
        if not run:await _wakeup.wait();continue
        try:await execute(run.id)
        except asyncio.CancelledError:raise
        except Exception:
            await cancel(run.id,'failed')
            async with async_session() as session:
                row=await session.get(DiscoveryRun,run.id);row.error='发现任务执行失败，请检查采集连接或配置';await session.commit()


async def start():
    global _worker
    async with async_session() as session:ids=[r.id for r in (await session.execute(select(DiscoveryRun).where(DiscoveryRun.status.in_(ACTIVE)))).scalars()]
    for ident in ids:await cancel(ident,'interrupted')
    _worker=asyncio.create_task(loop())


async def stop():
    if _worker:
        _worker.cancel()
        try:await _worker
        except asyncio.CancelledError:pass
    async with async_session() as session:run=await active(session)
    if run:await cancel(run.id,'interrupted')
