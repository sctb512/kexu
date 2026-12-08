"""Prepare a self-contained native payload using release.json on either native host."""
import importlib.util, json, os, platform, plistlib, shutil, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.chdir(ROOT)
release = json.loads(Path('native/release.json').read_text(encoding='utf-8'))
loader=importlib.util.spec_from_file_location('platforms',ROOT/'scripts/release-platforms.py'); platforms=importlib.util.module_from_spec(loader);loader.loader.exec_module(platforms)
spec=platforms.current(release)
binary=Path('native/target')/spec['target']/'release'/('kexu-native.exe' if sys.platform=='win32' else 'kexu-native')
def run(*args):
    subprocess.run(args, check=True)

if sys.platform == 'darwin':
    app = Path('native/dist')/spec['id']/'课序.app'
    if app.exists(): shutil.rmtree(app)
    content = app / 'Contents'
    (content / 'MacOS').mkdir(parents=True)
    (content / 'Resources').mkdir()
    shutil.copy2(binary, content / 'MacOS/kexu-native')
    shutil.copy2('build/icons/kexu.icns', content / 'Resources/kexu.icns')
    shutil.copytree(Path('backend/dist')/('mac-'+spec['serviceArch'])/'kexu-service', content / 'Resources/service')
    (content / 'Info.plist').write_bytes(plistlib.dumps({
        'CFBundleExecutable': 'kexu-native', 'CFBundleIdentifier': 'cn.kexu.native',
        'CFBundleName': '课序原生', 'CFBundleDisplayName': '课序原生',
        'CFBundleIconFile': 'kexu.icns', 'CFBundlePackageType': 'APPL',
        'CFBundleVersion': release['bundleVersion'],
        'CFBundleShortVersionString': release['fileVersion'].rsplit('.', 1)[0],
        'NSHighResolutionCapable': True, 'LSMinimumSystemVersion': '12.0',
    }))
    run(sys.executable, 'scripts/mac-deployment.py', str(app))
    run('codesign', '--force', '--deep', '--sign', '-', str(app))
    run('node', 'scripts/build-native-installers.mjs', 'mac', str(app))
elif sys.platform == 'win32':
    payload = Path('native/dist')/spec['id']
    payload.mkdir(parents=True, exist_ok=True)
    shutil.copy2(binary, payload / 'kexu-native.exe')
    shutil.copytree(Path('backend/dist')/('win-'+spec['serviceArch'])/'kexu-service', payload / 'service', dirs_exist_ok=True)
    os.environ.setdefault('NSISDIR', r'C:\Program Files (x86)\NSIS')
    run('node', 'scripts/build-native-installers.mjs', 'win')
else:
    raise SystemExit('Native packaging requires macOS or Windows')
