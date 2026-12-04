import asyncio,json,unittest
from unittest.mock import patch
import test_workflow
from app.models import Job,Resume,SystemConfig
from app.services import ai_service,work_queue
from app.workspace_models import WorkTask
from sqlmodel import select

class FlowRegressions(unittest.IsolatedAsyncioTestCase):
 async def asyncSetUp(self):
  await test_workflow.WorkflowTests.asyncSetUp(self)
  async with self.sessions() as s:
   s.add_all([Resume(content='Python'),SystemConfig(key='ai_api_key',value='fake'),SystemConfig(key='ai_concurrency',value='15')])
   job=Job(title='Test',company='QA',description='Python');s.add(job);await s.commit();self.job_id=job.id
 async def asyncTearDown(self):
  await test_workflow.WorkflowTests.asyncTearDown(self)
 async def test_note_only_patch_and_clear_preserve_stage(self):
  path=f'/api/workspace/jobs/{self.job_id}'
  self.assertEqual((await self.client.patch(path,json={'stage':'saved'})).status_code,200)
  for note in ['QA note','']:
   self.assertEqual((await self.client.patch(path,json={'note':note})).status_code,200)
   data=(await self.client.get(path)).json();self.assertEqual(data['stage'],'saved');self.assertEqual(data['note'],note)
 async def test_fifteen_real_service_calls_release_connections(self):
  entered=0;all_entered=asyncio.Event();release=asyncio.Event()
  async def fake_chat(*args,**kwargs):
   nonlocal entered
   entered+=1
   if entered==15:all_entered.set()
   await release.wait()
   return json.dumps({'overall_score':.8,'scores':dict(skill=.8,experience=.8,education=.8,salary=.8),'suggestion':'test'})
  with patch.object(ai_service,'async_session',self.sessions),patch.object(ai_service,'_chat',fake_chat):
   calls=[asyncio.create_task(ai_service.analyze_job(self.job_id,persist=False)) for _ in range(15)]
   try:
    await asyncio.wait_for(all_entered.wait(),5)
    self.assertEqual(self.engine.pool.checkedout(),0)
    response=await asyncio.wait_for(self.client.get('/api/workspace/jobs'),2)
    self.assertEqual(response.status_code,200)
   finally:
    release.set();await asyncio.gather(*calls)
 async def test_one_execution_failure_does_not_stop_dispatcher(self):
  called=[]
  async with self.sessions() as s:
   s.add_all([WorkTask(id='bad',kind='analyze',job_id=self.job_id,fingerprint='bad'),WorkTask(id='good',kind='analyze',job_id=self.job_id,fingerprint='good')]);await s.commit()
  async def fake_execute(task):
   called.append(task.id)
   if task.id=='bad':raise RuntimeError('publication failure')
   async with self.sessions() as s:
    row=await s.get(WorkTask,task.id);row.status='completed';await s.commit()
  with patch.object(work_queue,'async_session',self.sessions),patch.object(work_queue,'execute',fake_execute),patch.object(work_queue,'_wakeup',asyncio.Event()):
   runner=asyncio.create_task(work_queue.run())
   try:
    for _ in range(60):
     async with self.sessions() as s:
      rows=(await s.execute(select(WorkTask))).scalars().all();states={r.id:r.status for r in rows}
     if states=={'bad':'interrupted','good':'completed'}:break
     await asyncio.sleep(.05)
    self.assertEqual(states,{'bad':'interrupted','good':'completed'});self.assertEqual(sorted(called),['bad','good']);self.assertFalse(runner.done())
   finally:
    runner.cancel()
    try:await runner
    except asyncio.CancelledError:pass
