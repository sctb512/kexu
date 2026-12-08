"""Validate the final installer, its installed payload and real GPUI flows on native hosts."""
import argparse, hashlib, importlib.util, json, os, platform, shutil, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.chdir(ROOT)
parser=argparse.ArgumentParser();parser.add_argument('--published-manifest',type=Path);args=parser.parse_args()
config = json.loads(Path('native/release.json').read_text(encoding='utf-8'))
loader=importlib.util.spec_from_file_location('platforms',ROOT/'scripts/release-platforms.py'); platforms=importlib.util.module_from_spec(loader);loader.loader.exec_module(platforms)
spec=platforms.current(config)
verify_arch=os.environ.get('KEXU_VERIFY_ARCH') or spec['arch']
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
    installer = installer_for(spec['id'],platforms.installer(config,spec))
    mount = Path(tempfile.mkdtemp(prefix='kexu-mount-'))
    try:
        run('hdiutil', 'attach', '-readonly', '-nobrowse', '-mountpoint', str(mount), str(installer))
        app=(mount/'课序原生.app').resolve()
        for file in app.rglob('*'):
            if file.is_symlink():
                assert file.exists() and app in file.resolve().parents, 'External or broken bundled dependency: '+str(file)
        deployment=json.loads(subprocess.check_output([sys.executable,'scripts/mac-deployment.py',str(app)],text=True))
        binary=app/'Contents/MacOS/kexu-native'
        architectures=subprocess.check_output(['lipo','-archs',str(binary)],text=True).split()
        assert set(architectures)==({'arm64','x86_64'} if spec['arch']=='universal' else {'arm64' if spec['arch']=='arm64' else 'x86_64'})
        assert ('arm64' if verify_arch=='arm64' else 'x86_64')==platform.machine(), 'Verification must run on the native architecture'
        e2e(binary, output / (spec['id']+'-'+verify_arch+'-flows'))
        report = output / (spec['id']+'-'+verify_arch+'-flows')/'验收结果.json'
        result = json.loads(report.read_text(encoding='utf-8'))
        assert result['passed'] and len(result['runs']) == 7
        result.update(deployment=deployment,artifactSha256=digest(installer),architecture=verify_arch,binaryArchitectures=architectures,environment='Native macOS GitHub-hosted runner')
        report.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
        proof=output/(spec['id']+'-'+verify_arch+'-acceptance.json' if spec['arch']=='universal' else spec['proof'])
        proof.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    finally:
        subprocess.run(['hdiutil', 'detach', str(mount)], check=False)
        shutil.rmtree(mount, ignore_errors=True)
elif sys.platform == 'win32':
    installer = installer_for(spec['id'],platforms.installer(config,spec))
    installed = Path(tempfile.mkdtemp(prefix='课序安装验收-')) / '中文安装目录'
    report = {'environment': 'Native Windows GitHub-hosted runner', 'artifactSha256': digest(installer), 'architecture':spec['arch'],'serviceArchitecture':spec['serviceArch'],'runtimeNote':spec.get('runtimeNote','Native UI and solver')}
    import pefile
    payload=Path('native/dist')/spec['id']
    run(str(installer), '/S', '/D=' + str(installed))
    files = []
    for original in ([] if published else payload.rglob('*')):
        if original.is_file():
            target = installed / original.relative_to(payload)
            assert target.is_file() and digest(original) == digest(target), str(target)
            files.append(str(target))
    if published:
        files=[str(file) for file in installed.rglob('*') if file.is_file()]
        assert len(files)>100,'Installed payload is incomplete'
        report['publishedInstallerShaVerified']=True
    image=pefile.PE(str(installed/'kexu-native.exe'));assert image.FILE_HEADER.Machine==(0xaa64 if spec['arch']=='arm64' else 0x8664);image.close()
    image=pefile.PE(str(installed/'service/kexu-service.exe'));assert image.FILE_HEADER.Machine==0x8664;image.close()
    run(sys.executable, 'scripts/validate-native-icons.py', '--windows', str(installed / 'kexu-native.exe'))
    report.update(installPassed=True, verifiedFiles=len(files), installedIconPassed=True)
    request = json.dumps({'id': 1, 'method': 'workbench.state', 'params': {}}) + '\n'
    service = subprocess.run([str(installed / 'service/kexu-service.exe'), '--db', str(installed.parent / '学校.sqlite3'),
                              '--templates', str(installed.parent / '模板')],
                             input=request, capture_output=True, text=True, encoding='utf-8', check=True, timeout=60)
    reply = next(json.loads(line) for line in service.stdout.splitlines() if line.startswith('{'))
    assert reply['result']['data']['classes'] == []
    report['installedServicePassed'] = True
    run(sys.executable,'scripts/windows-loader-diagnostics.py','--binary',str(installed/'kexu-native.exe'),'--output',str(output/(spec['id']+'-flows')/'加载诊断.json'))
    e2e(installed / 'kexu-native.exe', output / (spec['id']+'-flows'))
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
    (output / spec['proof']).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
else:
    raise SystemExit('Installer verification must run on a native host')
