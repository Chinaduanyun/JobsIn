"""Discovery tests use temporary SQLite and fakes only: no browser/model calls."""
import asyncio
import json
import unittest
from unittest.mock import AsyncMock, patch
import test_workflow
from app.models import Job, Resume, SystemConfig, CollectionTask, JobAnalysis
from app.workspace_models import DiscoveryRun, WorkTask, JobProgress
from app.services import discovery, work_queue
from app.services.job_screening import enrich, posting_key, posting_url
from app.services.boss_scraper import BossScraper
from app.routes.discovery import RunCreate
from sqlmodel import select


class DiscoveryTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await test_workflow.WorkflowTests.asyncSetUp(self)
        self.patches=[patch.object(discovery,'async_session',self.sessions),patch.object(work_queue,'async_session',self.sessions)]
        for p in self.patches:p.start()
        async with self.sessions() as s:
            s.add_all([Resume(content='Python engineer'),SystemConfig(key='ai_api_key',value='fake-test'),
                       SystemConfig(key='workspace_preferences',value=json.dumps({'keywords':'Python,API','city':'杭州','salary_min':15000}))])
            await s.commit()

    async def asyncTearDown(self):
        for p in reversed(self.patches):p.stop()
        await test_workflow.WorkflowTests.asyncTearDown(self)

    async def make_run(self, mode='existing'):
        with patch.object(discovery.extension_bridge.__class__,'connected',property(lambda _:True)),patch.object(discovery.boss_browser.__class__,'logged_in',property(lambda _:True)):
            return await discovery.create(RunCreate(mode=mode))

    async def test_existing_all_saved_without_browser(self):
        async with self.sessions() as s:
            pref=await s.get(SystemConfig,'workspace_preferences');pref.value='{}'
            s.add_all([Job(title='x',company='x',description='details') for _ in range(36)])
            await s.commit()
        run=await discovery.create(RunCreate())
        self.assertEqual(discovery.serialize(run)['mode'],'existing')
        with patch.object(discovery,'get_scraper',side_effect=AssertionError('browser forbidden')), patch.object(discovery,'supplement',side_effect=AssertionError('details forbidden')):
            runner=asyncio.create_task(discovery.execute(run.id))
            try:
                for _ in range(300):
                    await asyncio.sleep(.01)
                    r=await discovery.refresh(run.id)
                    if r.status=='analyzing':break
                self.assertEqual(len(json.loads(r.work_ids)),36)
                self.assertEqual(json.loads(r.collection_ids),[])
                await discovery.cancel(run.id)
                await asyncio.wait_for(runner,2)
            finally:
                runner.cancel()
                await asyncio.gather(runner,return_exceptions=True)

    async def test_parallel_bounded_claim_cancel_and_publication(self):
        from unittest.mock import AsyncMock
        async with self.sessions() as s:
            s.add(SystemConfig(key='ai_concurrency',value='2'))
            jobs=[Job(title='x',company='x',description='details') for _ in range(5)]
            s.add_all(jobs);await s.commit()
            for job in jobs:await s.refresh(job)
        tasks=[await work_queue.enqueue('analyze',j.id) for j in jobs]
        duplicates=await asyncio.gather(*[work_queue.enqueue('analyze',jobs[0].id) for _ in range(5)])
        self.assertEqual({t.id for t in duplicates},{tasks[0].id})
        entered=asyncio.Event();release=asyncio.Event();calls=[];active=0;peak=0
        async def fake(job_id,persist=False):
            nonlocal active,peak
            calls.append(job_id);active+=1;peak=max(peak,active)
            if active==2:entered.set()
            try:
                await release.wait()
                return JobAnalysis(job_id=job_id,overall_score=.8)
            finally:active-=1
        with patch.object(work_queue.ai_service,'analyze_job',side_effect=fake):
            await work_queue.start()
            try:
                await asyncio.wait_for(entered.wait(),3)
                self.assertEqual(peak,2)
                self.assertEqual(len(calls),2)
                await work_queue.cancel(tasks[0].id)
                release.set()
                for _ in range(300):
                    await asyncio.sleep(.01)
                    async with self.sessions() as s:
                        rows=(await s.execute(select(WorkTask))).scalars().all()
                    if all(t.status not in ('pending','running') for t in rows):break
                self.assertEqual(len(calls),5)
                self.assertEqual(len(set(calls)),5)
                self.assertLessEqual(peak,2)
                async with self.sessions() as s:
                    self.assertEqual((await s.get(WorkTask,tasks[0].id)).status,'cancelled')
                    self.assertEqual(len((await s.execute(select(JobAnalysis))).scalars().all()),4)
            finally:
                release.set()
                await work_queue.stop()

    def test_identity_and_missing_information(self):
        base = 'https://www.zhipin.com/job_detail/Ab_c.html'
        self.assertEqual(posting_url(base+'?lid=x&securityId=test#top'),base)
        for url in (base+'?jobId=2', base.replace('Ab','ab'), 'https://other.test/post?id=1',
                    'https://www.zhipin.com/search?id=2', 'https://[broken'):
            self.assertEqual(posting_url(url),url)
            self.assertNotEqual(posting_url(url),base)
        job = Job(platform='manual', title='Developer', company='A', description='Build APIs')
        key = posting_key(job)
        job.description=' Build  APIs '
        self.assertEqual(posting_key(job),key)
        job.description='Build UI'
        self.assertNotEqual(posting_key(job),key)
        job.company=' ';job.description='';job.city=' '
        info=enrich(job,{'city':'杭州','salary_min':15000})
        self.assertTrue({'description','city','salary','company'} <= set(info['structured']['missing_fields']))
        self.assertEqual(info['screening']['matches'],[])
        self.assertEqual(info['screening']['status'],'review')

    async def test_collection_tracked_duplicates_do_not_consume_quota(self):
        base='https://www.zhipin.com/job_detail/'
        saved=base+'old.html?lid=old'
        async with self.sessions() as s:
            task=CollectionTask(keyword='Python',max_pages=2,target_new_jobs=2)
            s.add_all([task,Job(title='Python',company='A',url=saved)])
            await s.commit()
        def page(*urls):
            return {'success':True,'data':{'jobs':[{'title':'Python','company':'A','url':url} for url in urls]}}
        pages=[page('https://foreign.test/job_detail/x.html','https://u@www.zhipin.com/job_detail/x.html',
                    base+'old.html?lid=new','/job_detail/new.html?jobId=1&securityId=test',
                    base+'new.html?lid=2&jobId=1'),
               page(base+'new.html?jobId=1#top',base+'new.html?jobId=2',base+'extra.html')]
        scraper=BossScraper()
        with (patch('app.services.base_scraper.async_session_factory',self.sessions),
              patch.object(discovery.extension_bridge.__class__,'connected',property(lambda _:True)),
              patch.object(discovery.boss_browser.__class__,'logged_in',property(lambda _:True)),
              patch.object(discovery.extension_bridge,'send_command',AsyncMock(side_effect=pages)),
              patch.object(scraper,'_get_delay',AsyncMock(return_value=(0,0))),
              patch.object(scraper,'fetch_detail',AsyncMock(side_effect=lambda url:{'description':'details'})) as fetch):
            await asyncio.wait_for(scraper.run_task(task.id),3)
            self.assertFalse(await scraper._save_job({'url':base+'old.html'},task.id))
        self.assertEqual(fetch.await_count,2)
        async with self.sessions() as s:
            self.assertEqual((await s.get(CollectionTask,task.id)).total_collected,2)
            urls=(await s.execute(select(Job.url).order_by(Job.id))).scalars().all()
            self.assertEqual(urls,[saved,base+'new.html?jobId=1',base+'new.html?jobId=2'])

    async def test_unique_ranked_recommendations_before_pagination(self):
        base='https://www.zhipin.com/job_detail/'
        urls=[base+'A.html?lid=1',base+'A.html?lid=2',base+'B.html']
        async with self.sessions() as s:
            jobs=[Job(title='Python',company='A',city='杭州',salary='20-25K',description='details',url=url) for url in urls]
            s.add_all(jobs);await s.commit()
            for job,score in zip(jobs,[.8,.9,.75]):
                a=JobAnalysis(job_id=job.id,overall_score=score)
                s.add(a);await s.flush()
                digest=await work_queue.fingerprint(s,'analyze',job.id)
                s.add(WorkTask(id=str(job.id),kind='analyze',job_id=job.id,fingerprint=digest,status='completed',result_json=json.dumps({'id':a.id})))
            await s.commit()
        run=await self.make_run()
        await discovery.queue_jobs(run.id,[job.id for job in jobs])
        self.assertEqual(discovery.serialize(await discovery.refresh(run.id))['queued'],2)
        result=(await self.client.get('/api/discovery/opportunities?limit=1')).json()
        self.assertEqual(result['total'],2)
        self.assertEqual(result['items'][0]['url'],urls[1])
        reasons=''.join(result['items'][0]['recommendation']['reasons'])
        for evidence in ('杭州','Python','15,000'):
            self.assertIn(evidence,reasons)
        second=(await self.client.get('/api/jobs/recommendations?page=2&size=1')).json()
        self.assertEqual(second['total'],2)
        self.assertEqual(second['items'][0]['url'],urls[2])
        self.assertEqual((await self.client.get('/api/jobs')).json()['total'],3)
        async with self.sessions() as s:
            s.add(JobProgress(job_id=jobs[1].id,stage='closed'));await s.commit()
        result=(await self.client.get('/api/discovery/opportunities')).json()
        self.assertEqual(result['items'][0]['url'],urls[0])

    def test_normalization_and_screening(self):
        job=Job(title='Python',company='x',salary='15-25K·14薪',city='杭州',description='支持远程办公')
        info=enrich(job,{'city':'杭州','salary_min':20000,'remote_only':True})
        self.assertEqual(info['structured']['salary_min'],15000)
        self.assertEqual(info['structured']['salary_max'],25000)
        self.assertEqual(info['structured']['months'],14)
        self.assertEqual(info['screening']['status'],'review')
        for salary in ['20-30万','30-50万/年','500-800元/天','面议']:
            job.salary=salary
            self.assertIsNone(enrich(job,{})['structured']['salary_min'])
        job.description='负责开发与测试'
        self.assertEqual(enrich(job,{'remote_only':True})['screening']['unknowns'],[])
        job.salary='1.5-2万/月';job.description='必须到岗'
        self.assertEqual(enrich(job,{'remote_only':True})['screening']['status'],'excluded')
        self.assertEqual(enrich(job,{})['structured']['salary_min'],15000)
        for description in ['不支持远程面试，入职后支持远程办公','非必须到岗，支持远程办公']:
            job.description=description
            self.assertNotEqual(enrich(job,{'remote_only':True})['screening']['status'],'excluded')
        job.city='上海'
        self.assertEqual(enrich(job,{'city':'杭州'})['screening']['status'],'excluded')
        self.assertEqual(enrich(job,{'exclude_keywords':'Python'})['screening']['status'],'excluded')
        job.city='';job.description='';job.salary='面议'
        self.assertNotEqual(enrich(job,{'remote_only':True,'city':'杭州','salary_min':30000})['screening']['status'],'excluded')

    async def test_cancelled_run_cannot_be_reactivated(self):
        run=await self.make_run()
        await discovery.cancel(run.id)
        await discovery.execute(run.id)
        current=await discovery.refresh(run.id)
        self.assertEqual(current.status,'cancelled')
        async with self.sessions() as s:
            self.assertEqual((await s.execute(select(CollectionTask))).scalars().all(),[])

    async def test_prerequisites_quotas_concurrency_and_shapes(self):
        response=await self.client.post('/api/discovery/runs',json={'max_pages':3})
        self.assertEqual(response.status_code,422)
        for payload in [{'keywords':['a','b','c','d']},{'target_new_jobs':21}]:
            self.assertEqual((await self.client.post('/api/discovery/runs',json=payload)).status_code,422)
        self.assertEqual((await self.client.post('/api/discovery/runs',json={'mode':'collect'})).status_code,400)
        self.assertEqual((await self.client.post('/api/discovery/runs',json={'mode':'invalid'})).status_code,422)
        run=await self.make_run()
        self.assertEqual(discovery.serialize(run)['keywords'],['Python','API'])
        with self.assertRaisesRegex(ValueError,'运行中'):await self.make_run()
        response=await self.client.get('/api/discovery/runs')
        obj=response.json()['items'][0]
        for key in ['id','status','error','keywords','collected','queued','completed','failed','excluded','created_at']:self.assertIn(key,obj)
        async with self.sessions() as s:
            task=CollectionTask(keyword='x');s.add(task);await s.commit();await s.refresh(task)
        self.assertEqual((await self.client.post(f'/api/tasks/{task.id}/start')).status_code,409)
        self.assertEqual((await self.client.post(f'/api/discovery/runs/{run.id}/cancel')).json()['status'],'cancelled')

    async def test_ownership_no_retry_screening_and_terminal_counts(self):
        run=await self.make_run()
        async with self.sessions() as s:
            jobs=[Job(title='Python',company='x',description='details',city='杭州',salary='20-30K') for _ in range(6)]
            s.add_all(jobs);await s.commit()
            for j in jobs:await s.refresh(j)
            s.add(JobProgress(job_id=jobs[3].id,stage='contacted'))
            jobs[4].city='上海';jobs[5].description=''
            await s.commit()
        reused=await work_queue.enqueue('analyze',jobs[0].id)
        failed=await work_queue.enqueue('analyze',jobs[1].id)
        async with self.sessions() as s:
            t=await s.get(WorkTask,failed.id);t.status='failed';await s.commit()
        await discovery.queue_jobs(run.id,[j.id for j in jobs])
        async with self.sessions() as s:
            r=await s.get(DiscoveryRun,run.id)
            self.assertEqual(len(json.loads(r.work_ids)),2)
            self.assertEqual(len(json.loads(r.owned_work_ids)),1)
            owned=json.loads(r.owned_work_ids)[0]
            self.assertEqual(json.loads(r.excluded_ids),[jobs[4].id])
            r.status='analyzing';await s.commit()
        self.assertEqual((await discovery.refresh(run.id)).status,'analyzing')
        await discovery.cancel(run.id)
        async with self.sessions() as s:
            self.assertEqual((await s.get(WorkTask,reused.id)).status,'pending')
            self.assertEqual((await s.get(WorkTask,owned)).status,'cancelled')
        self.assertEqual(discovery.serialize(await discovery.refresh(run.id))['failed'],1)

    async def test_preference_fingerprint_and_exact_analysis_binding(self):
        async with self.sessions() as s:
            job=Job(title='Python',company='x',description='details',city='杭州',salary='20-30K')
            s.add(job);await s.commit();await s.refresh(job)
            a=JobAnalysis(job_id=job.id,overall_score=.9);s.add(a);await s.commit();await s.refresh(a)
            digest=await work_queue.fingerprint(s,'analyze',job.id)
            task=WorkTask(id='associated',kind='analyze',job_id=job.id,fingerprint=digest,status='completed',result_json=json.dumps({'id':a.id}))
            s.add(task);await s.commit()
        response=await self.client.get('/api/discovery/opportunities')
        self.assertEqual(response.json()['total'],1)
        self.assertEqual(response.json()['items'][0]['analysis_freshness'],'current')
        async with self.sessions() as s:
            prefs=await s.get(SystemConfig,'workspace_preferences');prefs.value='{"city":"上海"}';await s.commit()
            self.assertNotEqual(digest,await work_queue.fingerprint(s,'analyze',job.id))
        self.assertEqual((await self.client.get('/api/discovery/opportunities')).json()['total'],0)
        async with self.sessions() as s:
            prefs=await s.get(SystemConfig,'workspace_preferences');prefs.value='{}'
            task=await s.get(WorkTask,'associated');task.fingerprint=await work_queue.fingerprint(s,'analyze',job.id)
            a=JobAnalysis(job_id=job.id,overall_score=.95);s.add(a);await s.commit()
        self.assertEqual((await self.client.get('/api/discovery/opportunities')).json()['total'],0)

    async def test_supplement_cap_retry_and_preserved_detail(self):
        run=await self.make_run()
        async with self.sessions() as s:
            jobs=[Job(title='Python',company='x',city='杭州',url=f'https://example.test/{i}') for i in range(12)]
            s.add_all(jobs);await s.commit()
            for j in jobs:await s.refresh(j)
        from unittest.mock import AsyncMock
        scraper=type('Fake',(),{})()
        scraper.fetch_detail=AsyncMock(return_value={'description':'complete','city':'杭州','experience':'3年','hr_name':'HR'})
        with patch.object(discovery,'get_scraper',return_value=scraper):
            await discovery.supplement(run.id,[j.id for j in jobs])
        self.assertEqual(scraper.fetch_detail.await_count,10)
        r=await discovery.refresh(run.id)
        self.assertEqual(discovery.serialize(r)['detail_visits'],10)
        async with self.sessions() as s:
            self.assertEqual((await s.get(Job,jobs[0].id)).experience,'3年')
            self.assertEqual((await s.get(Job,jobs[-1].id)).description,'')
        scraper.fetch_detail=AsyncMock(return_value={})
        with patch.object(discovery,'get_scraper',return_value=scraper):
            self.assertFalse(await discovery.supplement(run.id,[jobs[-1].id]))
        async with self.sessions() as s:
            self.assertEqual((await s.get(Job,jobs[-1].id)).description,'')
            self.assertIn('下次明确发起', (await s.get(DiscoveryRun,run.id)).error)

    async def test_restart_interrupts_without_replay(self):
        run=await self.make_run()
        async with self.sessions() as s:
            job=Job(title='Python',company='x',description='details');s.add(job);await s.commit();await s.refresh(job)
        await discovery.queue_jobs(run.id,[job.id])
        await discovery.start()
        try:
            async with self.sessions() as s:
                r=await s.get(DiscoveryRun,run.id)
                self.assertEqual(r.status,'interrupted')
                task=await s.get(WorkTask,json.loads(r.owned_work_ids)[0])
                self.assertEqual(task.status,'cancelled')
        finally:await discovery.stop()

    async def test_sequential_collections_total_budget_and_wait_for_ai(self):
        run=await self.make_run('collect')
        class Scraper:
            def resolve_city_code(self,city):return 'test'
            async def run_task(inner,task_id):
                async with self.sessions() as s:
                    t=await s.get(CollectionTask,task_id)
                    self.assertLessEqual(t.max_pages,2)
                    self.assertEqual(t.target_new_jobs,20)
                    for i in range(20):s.add(Job(title='Python',company='x',city='杭州',salary='20-30K',description='details',task_id=t.id))
                    t.status='completed';await s.commit()
            async def cancel_task(inner,ident):pass
        with patch.object(discovery,'get_scraper',return_value=Scraper()):
            runner=asyncio.create_task(discovery.execute(run.id))
            try:
                for _ in range(200):
                    await asyncio.sleep(.01)
                    async with self.sessions() as s:
                        r=await s.get(DiscoveryRun,run.id)
                        if r.status=='analyzing':break
                self.assertEqual(r.status,'analyzing')
                self.assertEqual(len(json.loads(r.collection_ids)),1)
                self.assertEqual(len(json.loads(r.work_ids)),20)
                async with self.sessions() as s:
                    for t in (await s.execute(select(WorkTask))).scalars():t.status='completed'
                    await s.commit()
                await asyncio.wait_for(runner,2)
                r=await discovery.refresh(run.id)
                self.assertEqual(r.status,'completed')
                self.assertEqual(discovery.serialize(r)['completed'],20)
            finally:
                if not runner.done():
                    runner.cancel()
                    try:await runner
                    except asyncio.CancelledError:pass
