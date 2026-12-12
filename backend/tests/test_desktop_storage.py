import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.storage import data_home, prepare_upgrade, snapshot


class DesktopStorageTests(unittest.TestCase):
    def test_locations(self):
        with patch.dict(os.environ, {'JOBSIN_DESKTOP': '1', 'LOCALAPPDATA': '/windows-user'}):
            with patch.object(sys, 'platform', 'win32'):
                self.assertEqual(data_home(), Path('/windows-user/JobsIn'))
            with patch.object(sys, 'platform', 'darwin'):
                self.assertEqual(data_home(), Path.home() / 'Library/Application Support/JobsIn')
        with patch.dict(os.environ, {'JOBSIN_DESKTOP': '0'}):
            self.assertEqual(data_home(), Path(__file__).resolve().parents[1] / 'data')

    def test_backup_includes_wal_and_never_replaces(self):
        with tempfile.TemporaryDirectory() as temp, patch.dict(os.environ, {'JOBSIN_DESKTOP': '1'}):
            db = Path(temp) / '测试 #1.db'
            with closing(sqlite3.connect(db)) as conn:
                conn.execute('PRAGMA journal_mode=WAL')
                for name in ('jobs', 'resumes', 'system_config'):
                    conn.execute(f'CREATE TABLE {name}(label TEXT)')
                    conn.execute(f"INSERT INTO {name} VALUES ('before')")
                conn.commit()
                marker = prepare_upgrade(db, '2')
                marker.write_text('2', encoding='utf8')
                self.assertIsNone(prepare_upgrade(db, '2'))
                backup, = (db.parent / 'backups').glob('*.db')
                conn.execute('DELETE FROM jobs')
                conn.commit()
                with self.assertRaises(FileExistsError):
                    snapshot(db, backup)
                with closing(sqlite3.connect(backup)) as saved:
                    for name in ('jobs', 'resumes', 'system_config'):
                        self.assertEqual(saved.execute(f'SELECT * FROM {name}').fetchall(), [('before',)])

    def test_invalid_database_does_not_publish(self):
        with tempfile.TemporaryDirectory() as temp:
            db = Path(temp) / 'other.db'
            db.touch()
            target = db.with_name('copy.db')
            with self.assertRaises(ValueError):
                snapshot(db, target)
            self.assertFalse(target.exists())
