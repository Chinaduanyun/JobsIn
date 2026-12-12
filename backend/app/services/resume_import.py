"""Extract plain text only, in a short-lived local process without temporary files."""
import io
import json
import logging
import subprocess
import sys
import zipfile

MAX_BYTES = 5 * 1024 * 1024
MAX_CHARS = 100_000
FORMATS = ('pdf', 'docx', 'txt', 'md')
ENCRYPTED = '文件已加密或受密码保护，请另存为未加密的文件。'
UNSAFE = '文档含不安全或不支持的内容，请另存为普通 DOCX、PDF 或纯文本。'
COMPLEX = '文档过大或过于复杂，请精简后重试或粘贴正文。'
INVALID = '文件损坏或格式不符，请重新导出 PDF、DOCX 或 UTF-8 文本。'


class ImportFailure(Exception):
    pass


def _frozen_extract(pipe, kind, data):
    # A windowed executable has no stdin/stdout. Use an anonymous local pipe.
    with pipe:
        try:
            pipe.send({'content': _extract(kind, data)})
        except ImportFailure as exc:
            pipe.send({'error': str(exc)})
        except Exception:
            pipe.send({'error': INVALID})


def _frozen_preview(kind, data):
    import multiprocessing
    ctx = multiprocessing.get_context('spawn')
    receiver, sender = ctx.Pipe(duplex=False)
    child = ctx.Process(target=_frozen_extract, args=(sender, kind, data))
    with receiver, sender:
        child.start()
        sender.close()
        try:
            if not receiver.poll(8):
                raise ImportFailure(COMPLEX)
            result = receiver.recv()
        except EOFError as exc:
            raise ImportFailure(COMPLEX) from exc
        finally:
            child.join(.2)
            if child.is_alive():
                child.kill()
                child.join()
            child.close()
    if 'error' in result:
        raise ImportFailure(result['error'])
    return result['content']


def preview(kind: str, data: bytes) -> str:
    if getattr(sys, 'frozen', False):
        return _frozen_preview(kind, data)
    try:
        result = subprocess.run([sys.executable, __file__, kind], input=data,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                timeout=8, check=True)
    except (subprocess.TimeoutExpired, subprocess.CalledProcessError) as exc:
        raise ImportFailure(COMPLEX) from exc
    response = json.loads(result.stdout)
    if 'error' in response:
        raise ImportFailure(response['error'])
    return response['content']


def _pdf(data):
    from pypdf import PdfReader
    if not data.startswith(b'%PDF-'):
        raise ImportFailure(INVALID)
    reader = PdfReader(io.BytesIO(data))
    if reader.is_encrypted:
        raise ImportFailure(ENCRYPTED)
    root = reader.root_object
    names = root['/Names'] if '/Names' in root else {}
    if '/JavaScript' in names or '/EmbeddedFiles' in names or '/AA' in root:
        raise ImportFailure(UNSAFE)
    action = root['/OpenAction'] if '/OpenAction' in root else None
    if isinstance(action, dict) and action.get('/S') != '/GoTo':
        raise ImportFailure(UNSAFE)
    if len(reader.pages) > 30:
        raise ImportFailure('PDF 超过 30 页，请只保留简历相关页面。')
    for page in reader.pages:
        if '/AA' in page:
            raise ImportFailure(UNSAFE)
        yield page.extract_text()


def _docx(data):
    from defusedxml.ElementTree import fromstring
    from defusedxml.common import DefusedXmlException
    if data.startswith(bytes.fromhex('d0cf11e0a1b11ae1')):
        raise ImportFailure('可能是加密文档或旧版 Word 文件，请另存为未加密的 DOCX。')
    if not data.startswith(b'PK\x03\x04'):
        raise ImportFailure(INVALID)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        if len(entries) > 512 or sum(i.file_size for i in entries) > 20 * 1024 * 1024:
            raise ImportFailure(COMPLEX)
        seen = set()
        for entry in entries:
            path = entry.filename.lower()
            if entry.flag_bits & 1:
                raise ImportFailure(ENCRYPTED)
            if (path in seen or path.startswith('/') or '..' in path.split('/') or '\\' in path
                    or path.endswith('vbaproject.bin') or path.startswith(('word/embeddings/', 'word/activex/'))):
                raise ImportFailure(UNSAFE)
            seen.add(path)
        if '[Content_Types].xml' not in archive.namelist():
            raise ImportFailure(INVALID)
        if (archive.getinfo('word/document.xml').file_size > 4 * 1024 * 1024
                or archive.getinfo('[Content_Types].xml').file_size > 512 * 1024):
            raise ImportFailure(COMPLEX)
        # Do not unpack files, resolve relationships or load external resources.
        try:
            types = fromstring(archive.read('[Content_Types].xml'), forbid_dtd=True)
            main_type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
            if not any(t.get('PartName') == '/word/document.xml' and t.get('ContentType') == main_type
                       for t in types):
                raise ImportFailure(UNSAFE)
            root = fromstring(archive.read('word/document.xml'), forbid_dtd=True)
        except DefusedXmlException as exc:
            raise ImportFailure(UNSAFE) from exc
    w = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
    body = root.find(w + 'body')
    if root.tag != w + 'document' or body is None:
        raise ImportFailure(INVALID)
    for paragraph in body.iter(w + 'p'):
        parts = []
        for node in paragraph.iter():
            if node.tag == w + 't':
                parts.append(node.text or '')
            elif node.tag == w + 'tab':
                parts.append('\t')
            elif node.tag in (w + 'br', w + 'cr'):
                parts.append('\n')
        yield ''.join(parts)


def _extract(kind, data):
    if kind == 'pdf':
        chunks = _pdf(data)
    elif kind == 'docx':
        chunks = _docx(data)
    else:
        if data.startswith((b'%PDF-', b'PK\x03\x04')):
            raise ImportFailure(INVALID)
        chunks = [data.decode('utf-8-sig')]
    lines = []
    length = 0
    for chunk in chunks:
        text = chunk.replace('\r\n', '\n').replace('\r', '\n').strip()
        if not text:
            continue
        length += len(text) + bool(lines)
        if length > MAX_CHARS:
            raise ImportFailure('正文超过 10 万字，请精简后重试。')
        if any(ord(c) < 32 and c not in '\t\n' for c in text):
            raise ImportFailure(INVALID)
        lines.append(text)
    if not lines:
        raise ImportFailure('未提取到正文。如为扫描件或图片，请先进行 OCR 文字识别或直接粘贴正文。')
    return '\n'.join(lines)


if __name__ == '__main__':
    logging.disable(logging.CRITICAL)
    if sys.platform.startswith('linux'):
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (512 * 1024**2,) * 2)
    try:
        response = {'content': _extract(sys.argv[1], sys.stdin.buffer.read(MAX_BYTES + 1))}
    except ImportFailure as error:
        response = {'error': str(error)}
    except MemoryError:
        response = {'error': COMPLEX}
    except Exception:
        response = {'error': INVALID}
    print(json.dumps(response))
