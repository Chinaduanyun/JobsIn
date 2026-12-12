"""Desktop data survives replacement of the application bundle. Source installs stay put."""
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
from contextlib import closing


def data_home():
    if os.environ.get('JOBSIN_DESKTOP') != '1':
        return Path(__file__).resolve().parents[1] / 'data'
    if sys.platform == 'darwin':
        return Path.home() / 'Library' / 'Application Support' / 'JobsIn'
    if sys.platform == 'win32':
        root = os.environ.get('LOCALAPPDATA')
        return (Path(root) if root else Path.home() / 'AppData' / 'Local') / 'JobsIn'
    return Path.home() / '.local' / 'share' / 'JobsIn'


def snapshot(source: Path, destination: Path):
    """Copy committed WAL pages too; publish only a verified, complete, new file."""
    destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if destination.exists():
        raise FileExistsError('目标已有数据，不会覆盖。')
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        copy = Path(tmp) / 'copy.db'
        with closing(sqlite3.connect(source.resolve().as_uri() + '?mode=ro', uri=True)) as src:
            with closing(sqlite3.connect(copy)) as dst:
                src.backup(dst)
                if dst.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
                    raise ValueError('数据库检查失败，原文件未更改。')
                tables = {r[0] for r in dst.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                if not {'jobs', 'resumes', 'system_config'} <= tables:
                    raise ValueError('不是可识别的 JobsIn 数据库。')
        copy.chmod(0o600)
        os.link(copy, destination)


def prepare_upgrade(database: Path, version: str):
    if os.environ.get('JOBSIN_DESKTOP') != '1':
        return
    marker = database.parent / 'installed-version'
    if marker.exists() and marker.read_text(encoding='utf8').strip() == version:
        return
    if database.is_file() and database.stat().st_size:
        from uuid import uuid4
        backup = database.parent / 'backups' / f'before-{version}-{uuid4().hex[:10]}.db'
        snapshot(database, backup)
    return marker
