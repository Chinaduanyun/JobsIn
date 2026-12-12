"""Build an offline, windowed JobsIn ZIP from committed sources on the target OS."""
import argparse
import hashlib
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
EXTENSION = ('manifest.json', 'content.js', 'boss-chat-dom.js', 'chat.js', 'background.js', 'popup.js', 'popup.html')


def target():
    pair = platform.system(), platform.machine().lower()
    if pair == ('Darwin', 'arm64'):
        return 'macOS-arm64'
    if pair == ('Windows', 'amd64') and sys.maxsize > 2**32:
        return 'Windows-x64'
    raise SystemExit('Build natively on Apple Silicon or Windows x64 with 64-bit Python.')


def build(stage, out, platform_name):
    import tkinter  # PyInstaller collects Tcl/Tk from this build interpreter
    tkinter.Tcl()
    src = stage / 'source'
    archive = stage / 'source.zip'
    subprocess.run(['git', 'archive', '--format=zip', '-o', archive, 'HEAD', '--',
                    'desktop/launcher.py', 'start.py', 'backend/app', 'frontend',
                    *(f'chrome_extension/{name}' for name in EXTENSION)], cwd=ROOT, check=True)
    with zipfile.ZipFile(archive) as sources:
        sources.extractall(src)
    mac = platform_name == 'macOS-arm64'
    npm = 'npm' if mac else 'npm.cmd'
    ui = src / 'frontend'
    subprocess.run([npm, 'ci', '--no-audit', '--no-fund'], cwd=ui, check=True)
    subprocess.run([npm, 'run', 'build'], cwd=ui, check=True)
    dist = ui / 'dist'
    if not (dist / 'index.html').is_file() or not (dist / 'assets').is_dir():
        raise SystemExit('Incomplete frontend build')
    subprocess.run([
        sys.executable, '-m', 'PyInstaller', '--clean', '--windowed', '--onedir',
        '--name', 'JobsIn', '--paths', '.', '--paths', 'backend',
        '--add-data', 'frontend/dist:frontend/dist', '--collect-submodules', 'uvicorn',
        '--hidden-import', 'anyio._backends._asyncio',
        '--hidden-import', 'sqlalchemy.dialects.sqlite.aiosqlite',
        '--hidden-import', 'aiosqlite', '--hidden-import', 'python_multipart',
        '--collect-data', 'certifi', 'desktop/launcher.py',
    ], cwd=src, check=True)
    app = stage / 'JobsIn'
    if mac:
        app.mkdir()
        shutil.move(src / 'dist/JobsIn.app', app / 'JobsIn.app')
    else:
        shutil.move(src / 'dist/JobsIn', app)
    shutil.copytree(src / 'chrome_extension', app / 'chrome_extension')
    if mac:
        subprocess.run(['/usr/bin/ditto', '-c', '-k', '--keepParent', app, out], check=True)
    else:
        shutil.make_archive(str(out.with_suffix('')), 'zip', stage, 'JobsIn')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='new .zip file')
    out = parser.parse_args().output.resolve()
    if out.suffix != '.zip' or out.exists():
        parser.error('Specify a new .zip path')
    name = target()
    with tempfile.TemporaryDirectory() as tmp:
        build(Path(tmp), out, name)
    with out.open('rb') as file:
        print(name, hashlib.file_digest(file, 'sha256').hexdigest(), out)


if __name__ == '__main__':
    main()
