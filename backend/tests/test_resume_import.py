import io
import unittest
from unittest.mock import AsyncMock, patch
import zipfile

from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

import test_workflow
from app.services.resume_import import MAX_BYTES


def pdf(blank=False, encrypted=False):
    writer = PdfWriter()
    page = writer.add_blank_page(width=300, height=300)
    if not blank:
        font = DictionaryObject({NameObject('/Type'): NameObject('/Font'),
                                 NameObject('/Subtype'): NameObject('/Type1'),
                                 NameObject('/BaseFont'): NameObject('/Helvetica')})
        page['/Resources'][NameObject('/Font')] = DictionaryObject({NameObject('/F'): font})
        stream = DecodedStreamObject()
        stream.set_data(b'BT /F 12 Tf 20 200 Td (Sample Resume) Tj ET')
        page[NameObject('/Contents')] = stream
    if encrypted:
        writer.encrypt('example', algorithm='RC4-128')
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def docx(extra=None, prefix=''):
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.writestr('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        archive.writestr('word/document.xml', prefix + '''<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
          <w:p><w:r><w:t>测试</w:t><w:t>简历</w:t></w:r></w:p>
          <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Python</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
        </w:body></w:document>''')
        if extra:
            archive.writestr(extra, b'example')
    return out.getvalue()


class ResumeImportTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        await test_workflow.WorkflowTests.asyncSetUp(self)

    async def asyncTearDown(self):
        await test_workflow.WorkflowTests.asyncTearDown(self)

    async def upload(self, kind, data):
        return await self.client.post('/api/resumes/import?format=' + kind, content=data)

    def test_windowed_worker_has_no_stdio_dependency(self):
        from app.services.resume_import import _frozen_preview, ImportFailure
        self.assertEqual(_frozen_preview('txt', '本机预览'.encode()), '本机预览')
        with self.assertRaises(ImportFailure):
            _frozen_preview('pdf', b'not a pdf')

    async def test_preview_only(self):
        before = (await self.client.post('/api/resumes', json={'content': 'original'})).json()
        with patch.object(test_workflow.ai_service, 'suggest_keywords', AsyncMock()) as model:
            for kind, data, expected in [('pdf', pdf(), 'Sample Resume'),
                                         ('docx', docx(), '测试简历\nPython'),
                                         ('txt', b'\xef\xbb\xbfOne\r\nTwo', 'One\nTwo'),
                                         ('md', b'# Sample', '# Sample')]:
                response = await self.upload(kind, data)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json(), {'content': expected})
                self.assertEqual(response.headers['cache-control'], 'no-store')
            model.assert_not_called()
        self.assertEqual((await self.client.get('/api/resumes')).json(), [before])

    async def test_rejections(self):
        for kind, data, status, detail in [
            ('doc', b'legacy', 415, 'DOCX'), ('txt', b'', 400, '为空'),
            ('txt', b'a' * (MAX_BYTES + 1), 413, '5 MB'),
            ('txt', b'a' * 100001, 422, '10 万'), ('txt', b'\xff', 422, 'UTF-8'),
            ('pdf', pdf(blank=True), 422, 'OCR'), ('pdf', pdf(encrypted=True), 422, '加密'),
            ('pdf', b'%PDF-broken', 422, '损坏'), ('docx', b'PK\x03\x04bad', 422, '损坏'),
            ('docx', docx('../invalid'), 422, '不安全'),
            ('docx', docx('word/vbaProject.bin'), 422, '不安全'),
            ('docx', docx(prefix='<!DOCTYPE document>'), 422, '不安全'),
        ]:
            with self.subTest(kind=kind, detail=detail):
                response = await self.upload(kind, data)
                self.assertEqual(response.status_code, status, response.text)
                self.assertIn(detail, response.json()['detail'])
