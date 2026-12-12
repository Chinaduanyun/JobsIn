"""Isolated Chrome fixture: no network, external accounts or messages."""
import hashlib
from pathlib import Path
import shutil
import time
import unittest

from playwright.sync_api import sync_playwright

EXT = Path(__file__).resolve().parents[2] / 'chrome_extension'
HTML = '''<div class="chat-user"><div class="user-list"><div class="user-list-content">
<div class="friend-content-warp"><div class="friend-content selected" data-boss-id="r1"><span class="name">王经理</span><span class="company">示例公司</span></div></div>
</div></div></div>
<div class="chat-conversation" data-boss-id="r1">
<div class="chat-position-content"><span class="job-title">运营</span></div>
<div class="chat-record"><li class="message-item item-myself" data-mid="m1"><div class="message-content">您好</div><i class="message-status status-read">已读</i></li>
<li class="message-item item-friend" data-mid="m2"><div class="message-content">有时间聊聊吗？</div></li></div>
<div class="chat-im chat-editor"><div class="chat-input" contenteditable="true" style="height:40px"></div><button class="btn-send">发送</button></div></div>'''


@unittest.skipUnless(shutil.which('google-chrome'), 'requires local Chrome')
class BossDOMTests(unittest.TestCase):
    def setUp(self):
        pw = sync_playwright().start()
        self.addCleanup(pw.stop)
        browser = pw.chromium.launch(executable_path=shutil.which('google-chrome'), headless=True)
        self.addCleanup(browser.close)
        self.page = browser.new_page()
        self.page.route('**/*', lambda route: route.fulfill(content_type='text/html; charset=utf-8', body=HTML))
        self.page.goto('https://www.zhipin.com/web/geek/chat')
        self.page.evaluate('''() => {
          window.chrome.runtime={id:'test',onMessage:{addListener:fn=>window.listener=fn}};
          window.clicks=0;
          document.querySelector('button').onclick=()=>{
            window.clicks++;
            const row=document.createElement('li');row.className='message-item item-myself';row.dataset.mid='m3';
            row.innerHTML='<div class="message-content"></div><i class="message-status status-delivery">sent</i>';
            row.firstChild.textContent=document.querySelector('.chat-input').textContent;
            document.querySelector('.chat-record').append(row);
          };
        }''')
        for name in ('boss-chat-dom.js','chat.js'):
            self.page.add_script_tag(path=str(EXT/name))

    def invoke(self, action, **command):
        return self.page.evaluate('msg=>new Promise(resolve=>window.listener(msg,{id:"test"},resolve))',
                                  {'action':'bound_chat_'+action, 'command':{'expires_at':time.time()+10, **command}})

    def test_visible_name_and_position_without_permanent_id(self):
        self.page.evaluate('''() => {
            const row=document.querySelector('.friend-content');
            row.removeAttribute('data-boss-id');
            row.innerHTML='<div class="title-box"><span class="name-box"><span class="name-text">林经理</span></span></div><div class="gray last-msg"><span class="last-msg-text">有时间聊聊吗？</span></div>';
            const panel=document.querySelector('.chat-conversation');
            panel.removeAttribute('data-boss-id');
            panel.insertAdjacentHTML('afterbegin','<div class="top-info-content"><div class="base-info"><div class="name-content"><span class="name-text">林经理</span></div></div></div>');
            panel.querySelector('.job-title').className='position-name';
        }''')
        listing = self.invoke('inbox_list')['data']
        row = listing['items'][0]
        self.assertEqual((row['recruiter'], row['preview']), ('林经理','有时间聊聊吗？'))
        expected = {**row, 'document_id':listing['document_id'], 'url':listing['url']}
        result = self.invoke('inbox_open', expected=expected)['data']
        self.assertEqual(result['job_title'], '运营')
        self.assertFalse(result['can_send'])
        self.assertEqual(self.page.evaluate('clicks'),0)

    def test_job_contact_probe_never_clicks_or_sends(self):
        url = 'https://www.zhipin.com/job_detail/abc.html'
        self.page.evaluate('''url => {
            history.replaceState({}, '', url);
            document.querySelector('button').className='btn-startchat';
        }''',url)
        for label, state in [('立即沟通','first'),('继续沟通','existing'),('其他','unclear')]:
            self.page.evaluate("label=>document.querySelector('button').textContent=label",label)
            result = self.page.evaluate('url=>new Promise(resolve=>listener({action:"bound_chat_job_entry",url},{id:"test"},resolve))',url)
            self.assertEqual(result['data']['state'],state)
            self.assertEqual(self.page.evaluate('clicks'),0)

    def test_single_send_verified_receipt(self):
        listing = self.invoke('inbox_list')['data']
        row = listing['items'][0]
        expected = {**row, 'document_id':listing['document_id'], 'url':listing['url']}
        result = self.invoke('inbox_open', expected=expected)['data']
        self.assertTrue(result.pop('can_send'))
        self.assertEqual([m['direction'] for m in result['messages']], ['outgoing','incoming'])
        self.assertEqual(result['messages'][0]['text'],'您好')
        text='测试回复'
        cmd=dict(expected=result,attempt_id='once',preview_expires_at=time.time()+8,text=text,text_hash=hashlib.sha256(text.encode()).hexdigest())
        self.assertEqual(self.invoke('send',**cmd)['data']['status'],'sent')
        self.assertNotEqual(self.invoke('send',**cmd)['data']['status'],'sent')
        self.assertEqual(self.page.evaluate('clicks'),1)

    def test_no_id_read_only_and_changed_panel_rejected(self):
        self.page.evaluate("document.querySelector('.chat-conversation').removeAttribute('data-boss-id')")
        listing = self.invoke('inbox_list')['data']
        result = self.invoke('inbox_open',expected={**listing['items'][0],'document_id':listing['document_id'],'url':listing['url']})
        self.assertFalse(result['data']['can_send'])
        self.assertFalse(self.invoke('snapshot')['success'])
        self.page.evaluate("document.querySelector('.chat-conversation').dataset.bossId='other'")
        self.assertFalse(self.invoke('snapshot')['success'])
        self.assertEqual(self.page.evaluate('clicks'),0)
