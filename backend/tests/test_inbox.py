import asyncio
import copy
import json
import io
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import AsyncMock, Mock, patch

import httpx
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlmodel import SQLModel, select

from app.main import app
from app.models import Job, Resume
from app.routes import chat

KEY = {'X-JobsIn-Workspace': 'a' * 64}
SOURCE = dict(tab_id=3, document_id='current', url='https://www.zhipin.com/web/geek/chat')


def item(id, direction, unread):
    return dict(conversation_id=id, recruiter_id='hr-' + id, recruiter='同名联系人', company='', sender='',
                time='今天', preview='最新消息', direction=direction, anchor='m1', unread=unread)


class InboxTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        engine = create_async_engine(f'sqlite+aiosqlite:///{tmp.name}/inbox.db')
        self.addAsyncCleanup(engine.dispose)
        self.db = async_sessionmaker(engine, expire_on_commit=False)
        async with engine.begin() as conn:
            await conn.run_sync(SQLModel.metadata.create_all)
        async with self.db() as db:
            db.add(Resume(content='测试简历'))
            await db.commit()
            self.assertEqual(list((await db.execute(select(Job))).scalars()), [])
        self.items = [item('a', 'incoming', False), item('b', 'unknown', None), item('c', 'outgoing', True)]
        self.active = None
        self.wrong = False
        self.browser = AsyncMock(side_effect=self.dispatch)
        self.ai = AsyncMock(return_value='{"reply":"测试草稿","basis":"简历","needs_confirmation":"待核实"}')
        for p in (patch.object(chat, 'async_session', self.db), patch.object(chat, '_lock', asyncio.Lock()),
                  patch.object(chat, 'extension_bridge', connected=True, extension_version='1.6.12',
                               extension_session=('fake', 'session'), send_command=self.browser),
                  patch.object(chat.ai_service, '_chat', self.ai), patch.object(app, 'state', workspace_secret='a' * 64)):
            p.start()
            self.addCleanup(p.stop)
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test')
        self.addAsyncCleanup(self.client.aclose)

    async def dispatch(self, kind, **kwargs):
        if kind == 'bound_chat_inbox_list':
            return {'success': True, 'data': copy.deepcopy({**SOURCE, 'items': self.items})}
        if kind == 'bound_chat_inbox_open':
            expected = kwargs['expected']
            self.assertEqual({k: expected[k] for k in SOURCE}, SOURCE)
            row = next(i for i in self.items if i['conversation_id'] == ('b' if self.wrong else expected['conversation_id']))
            self.active = {**SOURCE, **{k: row[k] for k in ('conversation_id', 'recruiter_id', 'recruiter', 'anchor')},
                           'company': '公司', 'job_title': '工程师', 'complete': False,
                           'messages': [dict(id=row['anchor'], direction=row['direction'], text=row['preview'], truncated=False)]}
        if kind == 'bound_chat_send':
            snap = kwargs['expected']
            return {'success': True, 'data': dict(status='sent', attempt_id=kwargs['attempt_id'],
                    conversation_id=snap['conversation_id'], recruiter_id=snap['recruiter_id'], previous_anchor=snap['anchor'],
                    receipt=dict(id='sent', direction='outgoing', text=kwargs['text'], truncated=False))}
        if self.active:
            return {'success': True, 'data': copy.deepcopy(self.active)}
        return {'success': False, 'error': 'no active conversation'}

    async def get(self, path, code=200):
        response = await self.client.get('/api/inbox' + path, headers=KEY)
        self.assertEqual(response.status_code, code, response.text)
        return response.json()

    async def post(self, path, payload=None, code=200):
        response = await self.client.post('/api/inbox/' + path, headers=KEY, json=payload or {})
        self.assertEqual(response.status_code, code, response.text)
        return response.json()

    async def open(self, id):
        data = await self.post('open', {'conversation_id': id})
        self.assertEqual(data['snapshot']['conversation_id'], id)
        return dict(conversation_id=id, anchor=data['snapshot']['anchor'], review_token=data['review_token'])

    async def test_auto_open_is_not_a_sync_or_send(self):
        await self.post('chat-page', code=409)
        self.browser.assert_not_awaited()
        bridge = chat.extension_bridge
        bridge.extension_version = '1.6.17'
        bridge.logged_in, bridge.security_check = True, False
        self.browser.side_effect = None
        self.browser.return_value = {'success':True, 'data':{'state':'opened'}}
        self.assertEqual(await self.post('chat-page'), {'state':'opened'})
        self.assertEqual(self.browser.await_args.args[0], 'bound_chat_ensure')
        self.assertFalse(self.browser.await_args.kwargs['focus'])
        self.browser.return_value = {'success':True, 'data':{'snippets':['可见文本']}}
        self.assertEqual(await self.post('visible'), {'snippets':['可见文本']})
        self.assertEqual(await self.get(''), [])
        bridge.security_check = True
        await self.post('chat-page', code=409)
        self.assertEqual(self.browser.await_count, 2)

    async def test_draft_watch_preserves_verified_manual_preview(self):
        await self.post('sync')
        target = await self.open('c')
        self.active['anchor'] = 'm2'
        self.active['messages'].append(dict(id='m2', text='您好', direction='incoming', truncated=False))
        result = await self.post('check-next?draft_only=true', target)
        self.assertTrue(result['can_send'])
        self.assertNotIn('bound_chat_send', [c.args[0] for c in self.browser.await_args_list])
        self.ai.assert_not_awaited()

    async def test_draft_watch_never_grants_send_or_calls_model(self):
        self.items[2]['conversation_id'] = 'panel:c'
        await self.post('sync')
        target = await self.open('panel:c')
        self.active['anchor'] = 'm2'
        self.active['messages'].append(dict(id='m2', text='您好', direction='incoming', truncated=False))
        result = await self.post('check-next?draft_only=true', target)
        self.assertTrue(result['changed'])
        self.assertFalse(result['can_send'])
        self.assertEqual(self.browser.await_args.args[0], 'bound_chat_snapshot')
        self.assertTrue(self.browser.await_args.kwargs['readonly'])
        self.ai.assert_not_awaited()

    async def test_only_observe_next_incoming_on_current_panel(self):
        await self.post('sync')
        target = await self.open('c')
        self.assertFalse((await self.post('check-next', target))['changed'])
        self.active['anchor'] = 'm2'
        self.active['messages'].append(dict(id='m2', text='您好', direction='incoming', truncated=False))
        self.active['recruiter_id'] = 'switched'
        await self.post('check-next', target, 409)
        self.active['recruiter_id'] = 'hr-c'
        self.active['messages'][-1]['truncated'] = True
        await self.post('check-next', target, 409)
        self.active['messages'][-1]['truncated'] = False
        result = await self.post('check-next', target)
        self.assertTrue(result['summary']['pending_reply'])
        self.assertNotEqual(result['review_token'], target['review_token'])
        await self.post('check-next', target, 409)
        self.assertNotIn('bound_chat_send', [c.args[0] for c in self.browser.await_args_list])

    async def test_missing_rows_not_interpreted_as_empty(self):
        saved = await self.post('sync')
        self.items = []
        self.assertIn('无法判断', (await self.post('sync', code=409))['detail'])
        self.assertEqual(await self.get(''), saved)

    async def test_zero_jobs_multiple_contacts_unknown_and_agent_api(self):
        self.assertEqual((await self.client.get('/api/inbox')).status_code, 200)
        self.assertEqual((await self.client.post('/api/inbox/reply-draft', json={})).status_code, 422)
        self.assertEqual(await self.get(''), [])
        rows = {i['conversation_id']: i for i in await self.post('sync')}
        self.assertEqual({k: (i['unread'], i['pending_reply']) for k, i in rows.items()},
                         {'a': (False, True), 'b': (None, None), 'c': (True, False)})
        self.assertIsNone((await self.get('/conversation?conversation_id=b'))['snapshot'])
        self.wrong = True
        await self.post('open', {'conversation_id': 'a'}, 409)
        self.wrong = False
        b = await self.open('b')
        self.assertIsNone((await self.get('/conversation?conversation_id=b'))['summary']['pending_reply'])
        await self.post('send-preview', {**b, 'text': '不可发送'}, 409)
        a = await self.open('a')
        self.assertIsNone((await self.get('/conversation?conversation_id=a'))['summary']['unread'])
        await self.post('prepare-drafts', {'consent': False}, 422)
        await self.post('prepare-drafts', {'consent': 'true'}, 422)
        await self.post('prepare-drafts', {'consent': True, 'limit': 4}, 422)
        drafts = await self.post('prepare-drafts', {'consent': True})
        self.assertEqual([d['conversation_id'] for d in drafts], ['a'])
        self.assertEqual((await self.post('reply-draft', a))['reply'], '测试草稿')
        self.ai.assert_awaited_once()
        self.assertNotIn('bound_chat_send', [c.args[0] for c in self.browser.await_args_list])

    async def test_fresh_incoming_invalidates_old_draft_preview_and_confirm(self):
        await self.post('sync')
        a = await self.open('a')
        await self.post('reply-draft', a)
        preview = await self.post('send-preview', {**a, 'text': '审核过的回复'})
        self.items[0].update(anchor='m2', preview='新消息')
        await self.post('sync')
        await self.post('reply-draft', a, 409)
        self.assertIsNone((await self.get('/conversation?conversation_id=a'))['snapshot'])
        response = await self.client.post(f"/api/message-attempts/{preview['id']}/confirm", headers=KEY)
        self.assertEqual(response.json()['status'], 'failed')
        self.assertNotIn('bound_chat_send', [c.args[0] for c in self.browser.await_args_list])
        fresh = await self.open('a')
        self.assertEqual(fresh['anchor'], 'm2')
        await self.post('reply-draft', fresh)
        self.assertEqual(self.ai.await_count, 2)

    async def test_confirmed_inbox_send_uses_shared_guard_and_receipt(self):
        await self.post('sync')
        a = await self.open('a')
        preview = await self.post('send-preview', {**a, 'text': '核对过的回复'})
        path = f"/api/message-attempts/{preview['id']}/confirm"
        self.assertEqual((await self.client.post(path, headers={'Origin':'https://example.invalid'})).status_code, 403)
        for _ in range(2):
            self.assertEqual((await self.client.post(path, headers=KEY)).json()['status'], 'sent')
        self.assertEqual([c.args[0] for c in self.browser.await_args_list].count('bound_chat_send'), 1)
        await self.post('reply-draft', a, 409)


class AgentTests(unittest.TestCase):
    def test_mcp_allowlist_and_secret_transport(self):
        cli = runpy.run_path(str(Path(__file__).resolve().parents[2] / 'jobsin'))
        tools = cli['TOOLS']
        self.assertEqual({k for k in tools if k.startswith('inbox')}, {'inbox_list', 'inbox_read', 'inbox_draft'})
        self.assertFalse(any('send' in k for k in tools))
        output = io.StringIO()
        wire = '\n'.join(json.dumps(message) for message in (
            {'jsonrpc': '2.0', 'id': 1, 'method': 'tools/list'},
            {'jsonrpc': '2.0', 'id': 2, 'method': 'tools/call', 'params': {'name': 'inbox_send'}},
        ))
        with patch('sys.stdin', io.StringIO(wire)), patch('sys.stdout', output):
            cli['mcp']()
        listed, denied = map(json.loads, output.getvalue().splitlines())
        self.assertEqual({t['name'] for t in listed['result']['tools']}, set(tools))
        self.assertEqual(denied['error']['message'], 'Unknown tool')
        api = cli['api']
        target = {'conversation_id': 'a&op=send', 'anchor': 'm1'}
        opener = Mock()
        opener.open.return_value.__enter__ = Mock(side_effect=[Mock(read=Mock(return_value=json.dumps({'snapshot': target, 'review_token': 'token'}))),
                                                                  Mock(read=Mock(return_value='{"reply":"草稿"}'))])
        opener.open.return_value.__exit__ = Mock(return_value=False)
        with patch.dict(api.__globals__, {'BASE': 'http://127.0.0.1:27788', 'inbox_key': lambda: 'f' * 64}), patch('urllib.request.build_opener', return_value=opener):
            result = tools['inbox_draft'][2]({'conversation_id': target['conversation_id']})
            self.assertEqual(result, {'reply': '草稿'})
            first, second = [c.args[0] for c in opener.open.call_args_list]
            self.assertIn('a%26op%3Dsend', first.full_url)
            self.assertNotIn('X-jobsin-workspace',first.headers)
            self.assertEqual(second.full_url.split('/api/')[1], 'inbox/reply-draft')
            self.assertEqual(json.loads(second.data), {**target, 'review_token': 'token'})
        with patch.dict(api.__globals__, {'BASE': 'http://example.invalid', 'inbox_key': Mock(side_effect=AssertionError)}):
            with self.assertRaisesRegex(RuntimeError, '本机'):
                api('inbox')
