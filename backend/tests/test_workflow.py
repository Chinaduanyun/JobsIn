"""Isolated regression tests: python -m unittest discover -s backend/tests -v."""
import asyncio
from pathlib import Path
import sys
import unittest
import tempfile
from unittest.mock import patch, AsyncMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlmodel import SQLModel, select
from app.models import Resume, CollectionTask, Job, JobAnalysis, Application, ApplicationBatch, now_shanghai
from app.database import get_session
from app.main import app
from app.services.extension_bridge import ExtensionBridge
from app.services.browser import BossBrowser
from app.services.boss_scraper import BossScraper
from app.services.base_scraper import ExtensionTransportError
from app.services import ai_service
import httpx


class WorkflowTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.engine = create_async_engine('sqlite+aiosqlite:///' + self.tempdir.name + '/test.db')
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        async with self.engine.begin() as conn:
            await conn.run_sync(SQLModel.metadata.create_all)
        async def session_override():
            async with self.sessions() as session:
                yield session
        app.dependency_overrides[get_session] = session_override
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test')

    async def asyncTearDown(self):
        await self.client.aclose()
        app.dependency_overrides.clear()
        await self.engine.dispose()
        self.tempdir.cleanup()

    async def test_companion_serialized_identity(self):
        url = 'https://www.zhipin.com/job_detail/abc.html?jobId='
        async def save(q):
            return (await self.client.post('/api/extension/companion-save', json={'title':'岗位', 'url':url+q})).json()
        results = await asyncio.gather(save('1&src=a'), save('1&src=b'))
        self.assertEqual(sorted(r['saved'] for r in results), [False, True])
        self.assertEqual(results[0]['job_id'], results[1]['job_id'])
        self.assertTrue((await save('2'))['saved'])

    async def test_manual_job_without_resume_browser_or_ai(self):
        path = '/api/workspace/jobs/manual'
        data = {'title': '  客户经理 ', 'description': '负责客户服务', 'platform': 'boss'}
        copies = await asyncio.gather(*(self.client.post(path, json=data) for _ in range(2)))
        self.assertEqual([r.status_code for r in copies], [200, 200])
        self.assertEqual(sorted(r.json()['created'] for r in copies), [False, True])
        self.assertEqual(copies[0].json()['id'], copies[1].json()['id'])
        for bad in ({'description': '  '}, {'title': ''}, {'title': 'a' * 181}):
            self.assertEqual((await self.client.post(path, json={**data, **bad})).status_code, 422)
        result = (await self.client.get('/api/workspace/jobs')).json()
        self.assertEqual(result['total'], 1)
        row = result['items'][0]
        self.assertEqual((row['platform'], row['title'], row['city']), ('manual', '客户经理', ''))
        self.assertIsNone(row['analysis'])
        self.assertEqual((await self.client.get('/api/workspace/status')).json()['tasks'], [])

    async def test_resume_save_update_reload(self):
        response = await self.client.post('/api/resumes', json={'name': 'QA', 'content': '# Test'})
        self.assertEqual(response.status_code, 200, response.text)
        ident = response.json()['id']
        response = await self.client.put(f'/api/resumes/{ident}', json={'name': 'QA2', 'content': '# Updated'})
        self.assertEqual(response.status_code, 200)
        response = await self.client.get('/api/resumes')
        self.assertEqual(response.json()[0]['content'], '# Updated')

    async def test_task_create_and_platform_validation(self):
        response = await self.client.post('/api/tasks', json={'keyword': 'Python', 'city': '杭州', 'max_pages': 1})
        self.assertEqual(response.status_code, 200, response.text)
        ident = response.json()['id']
        response = await self.client.post(f'/api/tasks/{ident}/start')
        self.assertEqual(response.status_code, 400)
        self.assertEqual((await self.client.post('/api/tasks', json={'keyword':'x','platform':'liepin'})).status_code, 422)
        self.assertEqual((await self.client.post('/api/tasks', json={'keyword':' '})).status_code, 422)
        self.assertEqual((await self.client.post('/api/tasks', json={'keyword':'x','max_pages':0})).status_code, 422)

    async def test_all_timestamp_models_preserve_shanghai_storage(self):
        async with self.sessions() as session:
            objects = [Resume(content='x'), CollectionTask(keyword='x'), Job(title='x',company='x'), JobAnalysis(job_id=1), Application(job_id=1, applied_at=now_shanghai()), ApplicationBatch()]
            session.add_all(objects)
            await session.commit()
            for obj in objects:
                await session.refresh(obj)
            self.assertIsNone(objects[0].updated_at.tzinfo)
            self.assertEqual(objects[4].applied_at.date(), now_shanghai().date())

    async def test_ai_analyze_and_greeting_persist(self):
        async with self.sessions() as session:
            session.add(Resume(content='Python test resume'))
            job = Job(title='Python', company='QA', description='Develop Python services')
            session.add(job); await session.commit(); await session.refresh(job)
        result = '{"overall_score":0.8,"scores":{"skill":0.9,"experience":0.7,"education":0.8,"salary":0.8},"suggestion":"test"}'
        with patch.object(ai_service, 'async_session', self.sessions), patch.object(ai_service, '_chat', AsyncMock(side_effect=[result, 'Test greeting'])):
            analysis = await ai_service.analyze_job(job.id)
            self.assertEqual(analysis.overall_score, .8)
            self.assertEqual(await ai_service.generate_greeting(job.id), 'Test greeting')
        async with self.sessions() as session:
            saved = (await session.execute(select(JobAnalysis))).scalar_one()
            self.assertEqual(saved.greeting_text, 'Test greeting')

    async def test_expired_and_cancelled_commands_never_dequeue(self):
        bridge = ExtensionBridge()
        result = await bridge.send_command('apply_job', timeout=.005)
        self.assertTrue(result['transport_error'])
        task = asyncio.create_task(bridge.send_command('ping', timeout=1))
        await asyncio.sleep(0)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError): await task
        with patch('app.services.extension_bridge.EXTENSION_LONG_POLL_TIMEOUT', .01):
            self.assertIsNone(await bridge.get_pending_command())
        self.assertEqual(len(bridge._result_futures), 0)

    async def test_execution_profile_controls_login(self):
        bridge = ExtensionBridge()
        with patch('app.services.browser.extension_bridge', bridge):
            browser = BossBrowser()
            bridge.heartbeat(False); self.assertFalse(browser.logged_in)
            bridge.heartbeat(True); self.assertTrue(await browser.confirm_login())
            await browser.close(); self.assertTrue(browser.logged_in)
            bridge._last_poll = 0; self.assertFalse(browser.logged_in)

    async def test_extraction_error_is_not_empty_search(self):
        bridge = ExtensionBridge();bridge.heartbeat(True)
        with patch('app.services.boss_scraper.extension_bridge', bridge), patch.object(bridge, 'send_command', AsyncMock(return_value={'success':False,'error':'DOM missing'})):
            with self.assertRaises(ExtensionTransportError):
                await BossScraper().scrape_page('x','101210100','',1)

    async def test_workspace_profile_pipeline_and_secret(self):
        response = await self.client.put('/api/workspace/profile', json={'name':'QA','content':'Python experience','preferences':{'city':'杭州'}})
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual((await self.client.get('/api/workspace/profile')).json()['preferences']['city'],'杭州')
        with patch.object(app,'state',workspace_secret='a'*64):
            response = await self.client.put('/api/config',json={'ai_api_key':'test-not-a-real-secret'}, headers={'X-JobsIn-Workspace':'a'*64})
            self.assertEqual(response.status_code, 200)
        cfg=(await self.client.get('/api/config')).json()
        self.assertEqual(cfg['ai_api_key'],'')
        self.assertEqual(cfg['ai_key_configured'],'true')
        with patch.object(app,'state',workspace_secret='a'*64):
            await self.client.put('/api/config',json={'ai_api_key':''}, headers={'X-JobsIn-Workspace':'a'*64})
        self.assertEqual((await self.client.get('/api/config')).json()['ai_key_configured'],'true')
        async with self.sessions() as session:
            job=Job(title='QA Python',company='Local test',description='test detail');session.add(job);await session.commit();await session.refresh(job)
        response=await self.client.patch(f'/api/workspace/jobs/{job.id}',json={'stage':'saved','note':'manual note'})
        self.assertEqual(response.status_code,200)
        response=await self.client.get('/api/workspace/jobs?stage=saved&keyword=Python')
        self.assertEqual(response.json()['total'],1)
        self.assertEqual(response.json()['items'][0]['note'],'manual note')
        self.assertEqual((await self.client.get('/api/workspace/jobs?keyword=nonexistent')).json()['total'],0)

    async def test_untrusted_web_origin_rejected(self):
        self.assertEqual((await self.client.get('/api/config',headers={'Origin':'https://untrusted.example'})).status_code,403)
        self.assertEqual((await self.client.put('/api/config',json={'ai_model':'bad'},headers={'Origin':'null'})).status_code,403)
        self.assertEqual((await self.client.get('/api/config',headers={'Origin':'http://localhost:27788'})).status_code,200)

    async def test_stale_heartbeat_not_revived_by_poll(self):
        bridge=ExtensionBridge();bridge.heartbeat(True);bridge._auth_at=0
        with patch('app.services.extension_bridge.EXTENSION_LONG_POLL_TIMEOUT',.001):
            await bridge.get_pending_command()
        self.assertTrue(bridge.connected)
        self.assertFalse(bridge.logged_in)

    async def test_queue_dedup_and_cancel(self):
        from app.services import work_queue
        from app.models import SystemConfig
        async with self.sessions() as session:
            session.add(Resume(content='test resume'))
            session.add(SystemConfig(key='ai_api_key',value='test-only'))
            job=Job(title='QA',company='Test',description='test detail');session.add(job);await session.commit();await session.refresh(job)
        with patch.object(work_queue,'async_session',self.sessions):
            first=await work_queue.enqueue('analyze',job.id)
            second=await work_queue.enqueue('analyze',job.id)
            self.assertEqual(first.id,second.id)
            self.assertEqual((await work_queue.cancel(first.id)).status,'cancelled')
            third=await work_queue.enqueue('analyze',job.id)
            self.assertNotEqual(first.id,third.id)

    async def test_persistent_worker_completes_and_reuses_result(self):
        from app.services import work_queue
        from app.models import SystemConfig
        from app.workspace_models import WorkTask
        async with self.sessions() as session:
            session.add(Resume(content='test resume'))
            session.add(SystemConfig(key='ai_api_key',value='test-only'))
            job=Job(title='QA',company='Test',description='test detail');session.add(job);await session.commit();await session.refresh(job)
        response='{"overall_score":0.8,"scores":{"skill":0.9,"experience":0.7,"education":0.8,"salary":0.8},"suggestion":"test"}'
        with patch.object(work_queue,'async_session',self.sessions), patch.object(ai_service,'async_session',self.sessions), patch.object(ai_service,'_chat',AsyncMock(return_value=response)) as chat:
            work_queue._wakeup=asyncio.Event()
            task=await work_queue.enqueue('analyze',job.id)
            await work_queue.start()
            try:
                for _ in range(100):
                    async with self.sessions() as session:
                        current=await session.get(WorkTask,task.id)
                        if current.status not in ('pending','running'):break
                    await asyncio.sleep(.01)
                self.assertEqual(current.status,'completed',current.error)
                self.assertEqual((await work_queue.enqueue('analyze',job.id)).id,task.id)
                self.assertEqual(chat.await_count,1)
            finally:await work_queue.stop()

    async def test_cancelled_ai_does_not_save_analysis(self):
        from app.services import work_queue
        from app.models import SystemConfig
        async with self.sessions() as session:
            session.add(Resume(content='test resume'))
            session.add(SystemConfig(key='ai_api_key',value='test-only'))
            job=Job(title='QA',company='Test',description='detail');session.add(job);await session.commit();await session.refresh(job)
        entered=asyncio.Event();release=asyncio.Event()
        async def slow_chat(*args,**kwargs):
            entered.set();await release.wait()
            return '{"overall_score":0.8,"scores":{"skill":0.9,"experience":0.7,"education":0.8,"salary":0.8},"suggestion":"test"}'
        with patch.object(work_queue,'async_session',self.sessions),patch.object(ai_service,'async_session',self.sessions),patch.object(ai_service,'_chat',slow_chat):
            work_queue._wakeup=asyncio.Event()
            task=await work_queue.enqueue('analyze',job.id);await work_queue.start()
            try:
                await asyncio.wait_for(entered.wait(),1)
                await work_queue.cancel(task.id);release.set()
                await asyncio.sleep(.05)
                async with self.sessions() as session:
                    self.assertEqual((await session.execute(select(JobAnalysis))).scalars().all(),[])
            finally:await work_queue.stop()

    async def test_auto_send_disabled_without_creating_records(self):
        for path, body in [('/api/applications/apply', {'job_id':1}), ('/api/applications/batch-apply', {'job_ids':[1]}), ('/api/applications/1/retry', None)]:
            response = await self.client.post(path, json=body)
            self.assertIn(response.status_code, (400,409), response.text)
        async with self.sessions() as session:
            self.assertEqual((await session.execute(select(Application))).scalars().all(), [])
