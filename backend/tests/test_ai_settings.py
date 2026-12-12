"""ASGI + temporary SQLite only; all model traffic is mocked."""
import unittest
from unittest.mock import patch

import httpx
import test_workflow
from app.models import SystemConfig
from app.services import ai_service


class AISettingsTests(unittest.IsolatedAsyncioTestCase):
    asyncSetUp = test_workflow.WorkflowTests.asyncSetUp
    asyncTearDown = test_workflow.WorkflowTests.asyncTearDown

    async def test_legacy_defaults(self):
        async with self.sessions() as session:
            session.add(SystemConfig(key='ai_api_key', value='fake-legacy'))
            await session.commit()
        cfg = (await self.client.get('/api/config')).json()
        self.assertEqual(cfg['ai_model'], 'gpt-4o-mini')
        self.assertEqual(cfg['ai_base_url'], 'https://api.openai.com/v1')
        self.assertEqual(cfg['ai_provider'], 'openai')
        self.assertEqual(cfg['ai_api_key'], '')
        with patch.object(ai_service, 'async_session', self.sessions):
            self.assertEqual((await ai_service._get_ai_config())['ai_model'], 'gpt-4o-mini')
        custom = ai_service.effective_ai_config({'ai_base_url': 'https://example.org/v1', 'ai_model': 'old'})
        self.assertEqual((custom['ai_provider'], custom['ai_model']), ('custom', 'old'))

    async def test_hidden_defaults_and_upgrade(self):
        for rows in ({}, {'ai_timeout': '60', 'ai_max_tokens': '4096'}):
            cfg = ai_service.effective_ai_config(rows)
            self.assertEqual((cfg['ai_timeout'], cfg['ai_max_tokens']), ('180', '8192'))
            with patch('httpx.AsyncClient') as client:
                post = client.return_value.__aenter__.return_value.post
                post.return_value = httpx.Response(200, json={'choices': [{'message': {'content': 'OK'}}]})
                await ai_service.request_chat({**cfg, 'ai_api_key':'test-only'}, 'hello')
                client.assert_called_once_with(timeout=180, follow_redirects=False)
                self.assertEqual(post.await_args.kwargs['json']['max_tokens'], 8192)

    async def test_new_install_and_normal_chat(self):
        cfg = (await self.client.get('/api/config')).json()
        self.assertEqual(cfg['ai_provider'], 'deepseek')
        response = await self.client.put('/api/config', json={
            'ai_api_key': 'fake-first', 'ai_timeout': '23', 'ai_max_tokens': '456', 'ai_temperature': '0',
        })
        self.assertEqual(response.status_code, 200)
        self.assertNotIn('fake-first', response.text)
        await self.client.put('/api/config', json={'ai_api_key': '  '})
        with patch.object(ai_service, 'async_session', self.sessions), patch('httpx.AsyncClient') as client:
            post = client.return_value.__aenter__.return_value.post
            post.return_value = httpx.Response(200, json={'choices': [{'message': {'content': 'OK'}}]})
            self.assertEqual(await ai_service._chat('hello'), 'OK')
            client.assert_called_once_with(timeout=23, follow_redirects=False)
            self.assertEqual(post.await_args.args[0], 'https://api.deepseek.com/chat/completions')
            args = post.await_args.kwargs
            self.assertEqual(args['headers']['Authorization'], 'Bearer fake-first')
            self.assertEqual(args['json'], {'model': 'deepseek-flash', 'max_tokens': 456, 'temperature': 0,
                                           'thinking': {'type': 'disabled'}, 'messages': [{'role': 'user', 'content': 'hello'}]})

    async def test_destination_guard_and_unsaved_probe(self):
        await self.client.put('/api/config', json={'ai_api_key': 'fake-original'})
        draft = {'ai_provider': 'custom', 'ai_base_url': 'https://example.org/v1/', 'ai_model': 'other'}
        with patch('httpx.AsyncClient') as client:
            for data in [draft, {'ai_provider': 'custom'}, {'ai_base_url': draft['ai_base_url']},
                         {**draft, 'ai_api_key': 'fake-original'}, {'ai_temperature': 'nan'},
                         {'ai_max_tokens': '-1'}, {'ai_timeout': 0}, {'ai_model': ' '}]:
                for method, path in [('PUT', '/api/config'), ('POST', '/api/config/test')]:
                    result = await self.client.request(method, path, json=data)
                    self.assertEqual(result.status_code, 422)
                    self.assertNotIn('fake-original', result.text)
            client.assert_not_called()
            post = client.return_value.__aenter__.return_value.post
            post.return_value = httpx.Response(200, json={'choices': [{'message': {'content': 'private output'}}]})
            result = await self.client.post('/api/config/test', json={**draft, 'ai_api_key': 'fake-new', 'ai_temperature': ''})
            self.assertEqual(result.json(), {'ok': True})
            self.assertEqual(post.await_args.args[0], 'https://example.org/v1/chat/completions')
            args = post.await_args.kwargs
            self.assertEqual(args['headers']['Authorization'], 'Bearer fake-new')
            self.assertEqual(args['json'], {'model': 'other', 'messages': [{'role': 'user', 'content': 'Reply OK'}], 'max_tokens': 16})
            self.assertEqual((await self.client.get('/api/config')).json()['ai_provider'], 'deepseek')
            post.return_value = httpx.Response(401, text='fake-original')
            result = await self.client.post('/api/config/test', json={'ai_api_key': ''})
            self.assertIn('认证失败', result.text)
            self.assertNotIn('fake-original', result.text)
            self.assertEqual(post.await_args.kwargs['headers']['Authorization'], 'Bearer fake-original')
            post.side_effect = httpx.ReadTimeout('fake-original')
            result = await self.client.post('/api/config/test', json={})
            self.assertIn('超时', result.text)
            self.assertNotIn('fake-original', result.text)
