"""Persistent bounded AI queue. Interrupted calls are never automatically replayed."""
import asyncio
import hashlib
import json
import logging
from sqlalchemy.exc import SQLAlchemyError

logger = logging.getLogger(__name__)
from uuid import uuid4
from sqlmodel import select
from sqlalchemy import text, update
from app.database import async_session
from app.models import Job, JobAnalysis, Resume, SystemConfig, now_shanghai
from app.workspace_models import WorkTask, DiscoveryRun
from app.services import ai_service

_lock = asyncio.Lock()
_wakeup = asyncio.Event()
_worker = None

async def fingerprint(session, kind, job_id):
    job = await session.get(Job, job_id)
    if not job:
        raise ValueError('岗位不存在')
    resume = (await session.execute(select(Resume).where(Resume.is_active == True))).scalar_one_or_none()
    if not resume or not resume.content.strip():
        raise ValueError('请先完善求职档案')
    if not job.description.strip():
        raise ValueError('岗位详情不完整，请先重新采集详情')
    cfg = {r.key:r.value for r in (await session.execute(select(SystemConfig))).scalars()}
    if not cfg.get('ai_api_key'):
        raise ValueError('请先配置模型接口')
    analysis = None
    if kind == 'greeting':
        analysis = (await session.execute(select(JobAnalysis).where(JobAnalysis.job_id == job_id).order_by(JobAnalysis.id.desc()).limit(1))).scalar_one_or_none()
        if not analysis:
            raise ValueError('请先分析岗位，再生成文案')
        bound=(await session.execute(select(WorkTask).where(WorkTask.job_id==job_id,WorkTask.kind=='analyze',WorkTask.status=='completed').order_by(WorkTask.created_at.desc()))).scalars().all()
        current_digest=await fingerprint(session,'analyze',job_id)
        matching=next((t for t in bound if json.loads(t.result_json).get('id')==analysis.id),None)
        if not matching or matching.fingerprint!=current_digest:
            raise ValueError('分析未绑定当前档案或已过期，请重新分析后再生成文案')
    ai = ai_service.effective_ai_config(cfg)
    # Preserve pre-upgrade fingerprints while the original settings remain untouched.
    if 'ai_provider' not in cfg and 'ai_temperature' not in cfg and 'ai_max_tokens' not in cfg:
        generation = [cfg.get('ai_base_url'), cfg.get('ai_model')]
    else:
        generation = [ai[k] for k in ('ai_provider', 'ai_base_url', 'ai_model', 'ai_temperature', 'ai_max_tokens')]
    payload = [kind, job.model_dump(mode='json', exclude={'instance_id'}), resume.content, resume.name, *generation, cfg.get('workspace_preferences'), analysis.id if analysis else None, 'jobsin-prompts-v2']
    return hashlib.sha256(json.dumps(payload,ensure_ascii=False,sort_keys=True).encode()).hexdigest()

async def enqueue(kind, job_id, force=False):
    async with _lock, async_session() as session:
        await session.execute(text('BEGIN IMMEDIATE'))
        digest = await fingerprint(session, kind, job_id)
        candidates = (await session.execute(select(WorkTask).where(WorkTask.fingerprint == digest).order_by(WorkTask.created_at.desc()))).scalars().all()
        for task in candidates:
            if task.status in ('pending','running') or (task.status == 'completed' and not force):
                return task
        task = WorkTask(id=uuid4().hex,kind=kind,job_id=job_id,fingerprint=digest)
        session.add(task); await session.commit(); await session.refresh(task)
    _wakeup.set()
    return task

async def enqueue_auto(job_id, run_id):
    async with _lock, async_session() as session:
        await session.execute(text('BEGIN IMMEDIATE'))
        run = await session.get(DiscoveryRun, run_id)
        if not run or run.status not in ('pending','collecting','analyzing'):
            return None
        digest = await fingerprint(session, 'analyze', job_id)
        task = (await session.execute(select(WorkTask).where(WorkTask.fingerprint==digest).order_by(WorkTask.created_at.desc()).limit(1))).scalar_one_or_none()
        # Failed/cancelled/interrupted/stale work is never silently retried.
        if task and task.status not in ('pending','running','completed'):
            return None
        if not task:
            task = WorkTask(id=uuid4().hex,kind='analyze',job_id=job_id,fingerprint=digest)
            session.add(task)
            run.owned_work_ids=json.dumps(json.loads(run.owned_work_ids)+[task.id])
        ids=json.loads(run.work_ids)
        if task.id not in ids: run.work_ids=json.dumps(ids+[task.id])
        await session.commit()
    _wakeup.set()
    return task


def serialize(task):
    return {**task.model_dump(mode='json'), 'result':json.loads(task.result_json)}

async def cancel(task_id):
    async with async_session() as session:
        await session.execute(text('BEGIN IMMEDIATE'))
        task = await session.get(WorkTask,task_id)
        if not task: raise ValueError('任务不存在')
        if task.status in ('pending','running'):
            task.status='cancelled';task.error='已取消；已经发出的模型请求可能仍计费，其结果不会发布到任务。';task.updated_at=now_shanghai()
            await session.commit()
        return task

async def start():
    global _worker
    async with async_session() as session:
        for task in (await session.execute(select(WorkTask).where(WorkTask.status=='running'))).scalars():
            task.status='interrupted';task.error='服务在执行时重启，请检查后重新发起；未自动重试。'
        await session.commit()
    _worker=asyncio.create_task(run())
    _wakeup.set()

async def stop():
    if _worker:
        _worker.cancel()
        try: await _worker
        except asyncio.CancelledError: pass

async def claim():
        async with async_session() as session:
            await session.execute(text('BEGIN IMMEDIATE'))
            task=(await session.execute(select(WorkTask).where(WorkTask.status=='pending').order_by(WorkTask.created_at).limit(1))).scalar_one_or_none()
            if task:
                claimed=await session.execute(update(WorkTask).where(WorkTask.id==task.id,WorkTask.status=='pending').values(status='running',updated_at=now_shanghai()))
                await session.commit()
                if not claimed.rowcount:
                    return None
            return task


async def concurrency():
    async with async_session() as session:
        cfg = await session.get(SystemConfig, 'ai_concurrency')
        try:
            return max(1, min(int(cfg.value), 20)) if cfg else 1
        except (ValueError, TypeError):
            return 1


async def run():
    # One dispatcher owns a bounded set of calls. Polling also observes config changes.
    calls = set()
    uncertain = set()
    try:
        while True:
            _wakeup.clear()
            for finished in list(calls):
                if finished.done():
                    calls.remove(finished)
                    try:
                        uncertain_id = finished.result()
                        if uncertain_id: uncertain.add(uncertain_id)
                    except Exception:
                        logger.exception('Unexpected AI task failure; dispatcher retained')
            try:
                if uncertain:
                    async with async_session() as session:
                        await session.execute(text('BEGIN IMMEDIATE'))
                        await session.execute(update(WorkTask).where(WorkTask.id.in_(uncertain), WorkTask.status=='running').values(status='interrupted', error='结果保存失败；未自动重试，请检查后重新发起。', updated_at=now_shanghai()))
                        await session.commit()
                    uncertain.clear()
                limit = await concurrency()
                while len(calls) < limit:
                    task = await claim()
                    if not task:
                        break
                    calls.add(asyncio.create_task(execute_safely(task)))
            except SQLAlchemyError:
                logger.exception('AI queue database unavailable; pending work retained')
                await asyncio.sleep(1)
            try:
                await asyncio.wait_for(_wakeup.wait(), timeout=.1)
            except asyncio.TimeoutError:
                pass
    finally:
        for call in calls:
            call.cancel()
        await asyncio.gather(*calls, return_exceptions=True)
        # Shutdown never silently replays calls whose outcome is unknown.
        async with async_session() as session:
            await session.execute(text('BEGIN IMMEDIATE'))
            await session.execute(update(WorkTask).where(WorkTask.status=='running').values(
                status='interrupted', error='服务停止；未自动重试。', updated_at=now_shanghai()))
            await session.commit()


async def execute_safely(task):
    try:
        await execute(task)
    except Exception:
        # Never replay a provider request whose publication failed.
        logger.exception('AI task publication failed: %s', task.id)
        return task.id
    return None


async def execute(task):
        result={};error='';status='completed'
        try:
            async with async_session() as session:
                if await fingerprint(session,task.kind,task.job_id)!=task.fingerprint:
                    raise ValueError('岗位、简历或模型配置已变化，请重新发起')
            if task.kind=='analyze':
                analysis=await ai_service.analyze_job(task.job_id,persist=False)
                result=analysis.model_dump(mode='json')
            else:
                result={'greeting_text':await ai_service.generate_greeting(task.job_id,persist=False)}
        except Exception as exc:
            status='failed'
            error=str(exc) if isinstance(exc,ValueError) else '模型请求失败，请检查配置、额度或网络后重试'
        async with async_session() as session:
            # Serialize cancellation, input writes and result publication in SQLite.
            # No network request is performed while this write transaction is held.
            await session.execute(text('BEGIN IMMEDIATE'))
            current=await session.get(WorkTask,task.id)
            if current and current.status=='running':
                try:
                    fresh=await fingerprint(session,task.kind,task.job_id)==task.fingerprint
                except ValueError:
                    fresh=False
                if fresh and status == 'completed':
                    if task.kind == 'analyze':
                        saved=JobAnalysis(**{k:v for k,v in result.items() if k not in ('id','created_at')})
                        session.add(saved);await session.flush();await session.refresh(saved)
                        result=saved.model_dump(mode='json')
                    else:
                        saved=(await session.execute(select(JobAnalysis).where(JobAnalysis.job_id==task.job_id).order_by(JobAnalysis.id.desc()).limit(1))).scalar_one()
                        saved.greeting_text=result['greeting_text']
                        session.add(saved)
                current.status=status if fresh else 'stale'
                current.error=error if fresh else '执行期间输入已变化，结果已标记过期'
                current.result_json=json.dumps(result,ensure_ascii=False) if fresh else '{}'
                current.progress=1 if status=='completed' and fresh else 0
                current.updated_at=now_shanghai();await session.commit()
