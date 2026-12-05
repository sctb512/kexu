"""Prepare a self-contained native payload using release.json on either native host."""
import json, os, platform, plistlib, shutil, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.chdir(ROOT)
release = json.loads(Path('native/release.json').read_text(encoding='utf-8'))
def run(*args):
    subprocess.run(args, check=True)

if sys.platform == 'darwin':
    assert platform.machine() == 'arm64', 'macOS release must be built on Apple Silicon'
    app = Path(release['macSource'])
    if app.exists(): shutil.rmtree(app)
    content = app / 'Contents'
    (content / 'MacOS').mkdir(parents=True)
    (content / 'Resources').mkdir()
    shutil.copy2('native/target/release/kexu-native', content / 'MacOS/kexu-native')
    shutil.copy2('build/icons/kexu.icns', content / 'Resources/kexu.icns')
    shutil.copytree('backend/dist/mac-arm64/kexu-service', content / 'Resources/service')
    (content / 'Info.plist').write_bytes(plistlib.dumps({
        'CFBundleExecutable': 'kexu-native', 'CFBundleIdentifier': 'cn.kexu.native',
        'CFBundleName': '课序原生', 'CFBundleDisplayName': '课序原生',
        'CFBundleIconFile': 'kexu.icns', 'CFBundlePackageType': 'APPL',
        'CFBundleVersion': release['bundleVersion'],
        'CFBundleShortVersionString': release['fileVersion'].rsplit('.', 1)[0],
        'NSHighResolutionCapable': True, 'LSMinimumSystemVersion': '12.0',
    }))
    run('codesign', '--force', '--deep', '--sign', '-', str(app))
    run('node', 'scripts/build-native-installers.mjs', 'mac')
elif sys.platform == 'win32':
    payload = Path('native/dist/windows')
    payload.mkdir(parents=True, exist_ok=True)
    shutil.copy2('native/target/release/kexu-native.exe', payload / 'kexu-native.exe')
    shutil.copytree('backend/dist/win-x64/kexu-service', payload / 'service', dirs_exist_ok=True)
    os.environ.setdefault('NSISDIR', r'C:\Program Files (x86)\NSIS')
    run('node', 'scripts/build-native-installers.mjs', 'win')
else:
    raise SystemExit('Native packaging requires macOS or Windows')
