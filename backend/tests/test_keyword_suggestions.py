import unittest
from unittest.mock import patch,AsyncMock
import test_workflow
from app.models import Resume
from app.services import keyword_suggestions as service

class SuggestionTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await test_workflow.WorkflowTests.asyncSetUp(self)
        self.mock=patch.object(service,'async_session',self.sessions);self.mock.start()
        async with self.sessions() as s:
            r=Resume(content='Test Python experience');s.add(r);await s.commit();await s.refresh(r);self.ident=r.id
    async def asyncTearDown(self):
        self.mock.stop();await test_workflow.WorkflowTests.asyncTearDown(self)
    async def test_cache_and_changed_input(self):
        initial=(await self.client.get('/api/workspace/profile/suggestions')).json()
        self.assertEqual(initial['status'],'missing')
        with patch.object(service.ai_service,'suggest_keywords',AsyncMock(return_value=[{'keyword':'Python','reason':'技能匹配','city':'全国'}])) as call:
            for _ in range(2):
                response=await self.client.post('/api/workspace/profile/suggestions',json={'fingerprint':initial['fingerprint']})
                self.assertEqual(response.status_code,200,response.text)
            self.assertEqual(call.await_count,1)
        async with self.sessions() as s:
            r=await s.get(Resume,self.ident);r.content='Changed resume';await s.commit()
        response=await self.client.post('/api/workspace/profile/suggestions',json={'fingerprint':initial['fingerprint']})
        self.assertEqual(response.status_code,400)
    async def test_late_suggestion_not_published(self):
        async with self.sessions() as s:_,key=await service.current(s)
        async def changed(_):
            async with self.sessions() as s:
                r=await s.get(Resume,self.ident);r.content='New content';await s.commit()
            return [{'keyword':'old','reason':'old','city':'全国'}]
        with patch.object(service.ai_service,'suggest_keywords',changed):
            with self.assertRaises(ValueError):await service.generate(key)
        response=(await self.client.get('/api/workspace/profile/suggestions')).json()
        self.assertEqual(response['status'],'missing');self.assertEqual(response['items'],[])
