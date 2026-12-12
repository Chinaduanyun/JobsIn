import os
from pathlib import Path
import socket
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from fastapi import FastAPI

import start
from desktop import launcher


class LauncherTests(unittest.TestCase):
    def test_layout(self):
        root = Path('JobsIn')
        for platform, binary in [('darwin', 'JobsIn.app/Contents/MacOS/JobsIn'), ('win32', 'JobsIn.exe')]:
            with patch.object(sys, 'platform', platform):
                self.assertEqual(launcher.extension_dir(root / binary), root / 'chrome_extension')

    def test_offline_command_does_not_install(self):
        with (patch.dict(os.environ), patch.object(sys, 'argv', ['start.py', '--bundled-runtime']),
              patch.object(start, 'already_running', return_value=False),
              patch.object(start, 'frontend_ready', return_value=True),
              patch.object(start, 'start_server') as server, patch('subprocess.run') as run):
            start.main()
            run.assert_not_called()
            server.assert_called_once_with(port=27788, open_browser=True, python=sys.executable)
            self.assertEqual(os.environ['JOBSIN_DESKTOP'], '1')
            self.assertEqual(Path(os.environ['JOBSIN_EXTENSION_DIR']), start.DIR / 'chrome_extension')

    def test_port_conflict_does_not_start_backend(self):
        with socket.socket() as occupied:
            occupied.bind(('127.0.0.1', 0))
            occupied.listen()
            with (patch.object(launcher, 'PORT', occupied.getsockname()[1]),
                  patch.object(launcher, 'is_jobsin', return_value=False),
                  patch.object(launcher, 'make_server') as server,
                  self.assertLogs(level='ERROR')):
                service = launcher.Service()
                service.run()
                self.assertFalse(service.duplicate)
                server.assert_not_called()

    def test_window_server_duplicate_and_stop(self):
        # Use a real uvicorn loop and schema, never open a user's database.
        app = FastAPI(title='JobsIn')
        app.get('/api/workspace/status')(lambda: {})
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            port = probe.getsockname()[1]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            extension = root / 'chrome_extension'
            extension.mkdir()
            (extension / 'manifest.json').touch()
            (root / 'frontend/dist/assets').mkdir(parents=True)
            (root / 'frontend/dist/index.html').touch()
            with (patch.dict(os.environ), patch.object(launcher, 'PORT', port),
                  patch.object(launcher, 'extension_dir', return_value=extension),
                  patch.object(sys, '_MEIPASS', tmp, create=True),
                  patch.dict(sys.modules, {'app.main': type('Module', (), {'app': app})})):
                owner = launcher.Service()
                owner.start()
                try:
                    for _ in range(100):
                        if owner.server and owner.server.started:
                            break
                        time.sleep(.05)
                    else:
                        self.fail('server did not start')
                    self.assertEqual(os.environ['JOBSIN_DESKTOP'], '1')
                    self.assertEqual(os.environ['JOBSIN_EXTENSION_DIR'], str(extension))
                    second = launcher.Service()
                    second.start()
                    second.join(timeout=4)
                    self.assertFalse(second.is_alive())
                    self.assertTrue(second.duplicate)
                    second.stop()
                    self.assertTrue(start.is_jobsin(port))
                finally:
                    owner.stop()
                    owner.join(timeout=5)
                self.assertFalse(owner.is_alive())
                self.assertFalse(start.is_jobsin(port))
