from pathlib import Path
import subprocess,os,json,hashlib,time,sys
project=Path(__file__).resolve().parents[2];os.chdir(project)
release=json.loads((project/'native/release.json').read_text())
output=project/release['delivery']
installer=output/f"课序-{release['tag']}-Windows-x64-Setup.exe"
root=project/'native/build'/f"windows-installer-{release['tag']}";root.mkdir(parents=True,exist_ok=True)
installed=root/'中文安装目录'
wine=project/'.tools/Wine Stable.app/Contents/Resources/wine/bin/wine'
env={**os.environ,'WINEPREFIX':str(project/'.wine-build'),'WINEDEBUG':'-all'}
def win(path):return 'Z:'+str(path.resolve()).replace('/',chr(92))
def execute(args,timeout=100,input=None):
    return subprocess.run([str(wine),*args],capture_output=True,text=True,env=env,timeout=timeout,input=input)
result_path=output/'Windows安装卸载验收.json'
result_path.unlink(missing_ok=True)
installer_hash=hashlib.file_digest(installer.open('rb'),'sha256').hexdigest()
report={'environment':'Wine compatibility environment on macOS; not Windows host validation','artifactSha256':installer_hash}
result=execute([win(installer),'/S','/D='+win(installed)],timeout=150)
(root/'install.log').write_text(result.stdout+result.stderr,encoding='utf-8')
assert result.returncode==0, f'Installer exit {result.returncode}'
checks=[]
for source in (project/'native/dist/windows').rglob('*'):
    if source.is_file():
        target=installed/source.relative_to(project/'native/dist/windows')
        assert target.is_file(),str(target)
        assert hashlib.file_digest(source.open('rb'),'sha256').digest()==hashlib.file_digest(target.open('rb'),'sha256').digest(),str(target)
        checks.append(str(target.relative_to(installed)))
subprocess.run([sys.executable,str(project/'scripts/validate-native-icons.py'),'--windows',str(installed/'kexu-native.exe')],check=True)
report.update(installPassed=True,verifiedFiles=len(checks),guiExecutable=True,installedIconPassed=True)
local=execute(['cmd','/c','echo %LOCALAPPDATA%']).stdout.strip().splitlines()[-1]
# Place a sentinel in the application's actual data folder in this isolated Wine profile.
profile=project/'.wine-build/drive_c'
parts=local.replace('\\','/').split(':',1)[1].strip('/').split('/')
data=profile.joinpath(*parts)/'课序GPUI';data.mkdir(parents=True,exist_ok=True)
sentinel=data/'本次安装验收保留检查.txt';sentinel.write_text('school data must survive uninstall',encoding='utf-8')
result=execute([win(installed/'service/kexu-service.exe'),'--db',win(root/'学校数据.sqlite'),'--templates',win(root/'模板')],input=json.dumps({'id':1,'method':'workbench.state','params':{}})+'\n')
(root/'service.log').write_text(result.stdout+result.stderr,encoding='utf-8')
reply=next(json.loads(line) for line in result.stdout.splitlines() if line.startswith('{'))
assert result.returncode==0 and reply['result']['data']['classes']==[]
report['installedServicePassed']=True
uninstaller=installed/'卸载课序原生.exe'
assert uninstaller.exists()
result=execute([win(uninstaller),'/S','_?='+win(installed)],timeout=100)
(root/'uninstall.log').write_text(result.stdout+result.stderr,encoding='utf-8')
assert result.returncode==0
assert not (installed/'kexu-native.exe').exists()
assert not (installed/'service').exists()
assert sentinel.read_text(encoding='utf-8')=='school data must survive uninstall'
report.update(uninstallPassed=True,schoolDataPreserved=True,windowsHostApplicationE2E=False)
assert hashlib.file_digest(installer.open('rb'),'sha256').hexdigest()==installer_hash
(output/'Windows安装卸载验收.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(report,ensure_ascii=False,indent=2))
