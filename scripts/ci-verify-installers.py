"""Validate the final installer, its installed payload and real GPUI flows on native hosts."""
import argparse, hashlib, json, os, shutil, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.chdir(ROOT)
parser=argparse.ArgumentParser();parser.add_argument('--published-manifest',type=Path);args=parser.parse_args()
config = json.loads(Path('native/release.json').read_text(encoding='utf-8'))
published=json.loads(args.published_manifest.read_text(encoding='utf-8')) if args.published_manifest else None
output = args.published_manifest.resolve().parent if published else Path(config['delivery']).resolve()
def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)
def digest(path):
    with path.open('rb') as f: return hashlib.file_digest(f, 'sha256').hexdigest()
def installer_for(platform,default):
    if not published:return output/default
    item=next(file for file in published['files'] if file['platform']==platform)
    assert Path(item['file']).name==item['file']
    path=output/item['file'];assert digest(path)==item['sha256'] and path.stat().st_size==item['bytes']
    return path
def e2e(binary, destination):
    run(sys.executable, 'scripts/native-e2e.py', '--binary', str(binary), '--large',
        '--require-bundled', '--output', str(destination))

if sys.platform == 'darwin':
    installer = installer_for('macos-arm64',f"课序-{config['tag']}-macOS-AppleSilicon.dmg")
    mount = Path(tempfile.mkdtemp(prefix='kexu-mount-'))
    try:
        run('hdiutil', 'attach', '-readonly', '-nobrowse', '-mountpoint', str(mount), str(installer))
        app=(mount/'课序原生.app').resolve()
        for file in app.rglob('*'):
            if file.is_symlink():
                assert file.exists() and app in file.resolve().parents, 'External or broken bundled dependency: '+str(file)
        e2e(app / 'Contents/MacOS/kexu-native', output / 'macOS验收')
        report = output / 'macOS验收/验收结果.json'
        result = json.loads(report.read_text(encoding='utf-8'))
        assert result['passed'] and len(result['runs']) == 7
        result['artifactSha256'] = digest(installer)
        report.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    finally:
        subprocess.run(['hdiutil', 'detach', str(mount)], check=False)
        shutil.rmtree(mount, ignore_errors=True)
elif sys.platform == 'win32':
    installer = installer_for('windows-x64',f"课序-{config['tag']}-Windows-x64-Setup.exe")
    installed = Path(tempfile.mkdtemp(prefix='课序安装验收-')) / '中文安装目录'
    report = {'environment': 'Native Windows GitHub-hosted runner', 'artifactSha256': digest(installer)}
    run(str(installer), '/S', '/D=' + str(installed))
    files = []
    for original in ([] if published else Path('native/dist/windows').rglob('*')):
        if original.is_file():
            target = installed / original.relative_to('native/dist/windows')
            assert target.is_file() and digest(original) == digest(target), str(target)
            files.append(str(target))
    if published:
        files=[str(file) for file in installed.rglob('*') if file.is_file()]
        assert len(files)>100,'Installed payload is incomplete'
        report['publishedInstallerShaVerified']=True
    run(sys.executable, 'scripts/validate-native-icons.py', '--windows', str(installed / 'kexu-native.exe'))
    report.update(installPassed=True, verifiedFiles=len(files), installedIconPassed=True)
    request = json.dumps({'id': 1, 'method': 'workbench.state', 'params': {}}) + '\n'
    service = subprocess.run([str(installed / 'service/kexu-service.exe'), '--db', str(installed.parent / '学校.sqlite3'),
                              '--templates', str(installed.parent / '模板')],
                             input=request, capture_output=True, text=True, encoding='utf-8', check=True, timeout=60)
    reply = next(json.loads(line) for line in service.stdout.splitlines() if line.startswith('{'))
    assert reply['result']['data']['classes'] == []
    report['installedServicePassed'] = True
    run(sys.executable,'scripts/windows-loader-diagnostics.py','--binary',str(installed/'kexu-native.exe'),'--output',str(output/'Windows功能验收/加载诊断.json'))
    e2e(installed / 'kexu-native.exe', output / 'Windows功能验收')
    report['windowsHostApplicationE2E'] = True
    data = Path(os.environ['LOCALAPPDATA']) / '课序GPUI'
    data.mkdir(parents=True, exist_ok=True)
    marker = data / 'CI资料保留检查.txt'
    marker.write_text('keep school data', encoding='utf-8')
    try:
        run(str(installed / '卸载课序原生.exe'), '/S', '_?=' + str(installed))
        if (installed/'kexu-native.exe').exists() or (installed/'service').exists():
            remaining=[str(file.relative_to(installed)) for file in installed.rglob('*')]
            (output/'Windows卸载残余诊断.json').write_text(json.dumps(remaining,ensure_ascii=False,indent=2),encoding='utf-8')
        assert not (installed / 'kexu-native.exe').exists() and not (installed / 'service').exists()
        assert marker.read_text(encoding='utf-8') == 'keep school data'
    finally:
        marker.unlink(missing_ok=True)
    report.update(uninstallPassed=True, schoolDataPreserved=True)
    (output / 'Windows安装卸载验收.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
else:
    raise SystemExit('Installer verification must run on a native host')
