"""Combine native Mac builds; keep each solver and its dependencies architecture-specific."""
import importlib.util,json,os,shutil,subprocess,sys,tempfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];os.chdir(ROOT)
config=json.loads(Path('native/release.json').read_text())
loader=importlib.util.spec_from_file_location('platforms',ROOT/'scripts/release-platforms.py');p=importlib.util.module_from_spec(loader);loader.loader.exec_module(p)
output=Path(config['delivery']).resolve()
if sys.argv[1]=='build':
 app=Path('native/dist/macos-universal/课序.app');app.parent.mkdir(parents=True,exist_ok=True)
 if app.exists():shutil.rmtree(app)
 mounts=[]
 try:
  for arch in ('arm64','x64'):
   spec=next(s for s in p.specs(config) if s['id']=='macos-'+arch)
   mount=Path(tempfile.mkdtemp(prefix='kexu-universal-'));mounts.append(mount)
   subprocess.run(['hdiutil','attach','-readonly','-nobrowse','-mountpoint',str(mount),str(output/p.installer(config,spec))],check=True)
   source=mount/'课序原生.app'
   if arch=='arm64':
    shutil.copytree(source,app,symlinks=True)
    (app/'Contents/Resources/service').rename(app/'Contents/Resources/service-arm64')
   else:
    shutil.copytree(source/'Contents/Resources/service',app/'Contents/Resources/service-x64',symlinks=True)
    binary=app/'Contents/MacOS/kexu-native'
    subprocess.run(['lipo','-create',str(binary),str(source/'Contents/MacOS/kexu-native'),'-output',str(binary)+'.fat'],check=True)
    Path(str(binary)+'.fat').replace(binary);binary.chmod(0o755)
  subprocess.run([sys.executable,'scripts/mac-deployment.py',str(app)],check=True)
  os.environ['KEXU_PLATFORM']='macos-universal'
  subprocess.run(['node','scripts/build-native-installers.mjs','mac',str(app)],check=True)
  spec=next(s for s in p.specs(config) if s['id']=='macos-universal')
  artifact=Path('native/build/universal-artifact')/output.name;artifact.mkdir(parents=True,exist_ok=True)
  shutil.copy2(output/p.installer(config,spec),artifact/p.installer(config,spec))
 finally:
  for mount in mounts:
   subprocess.run(['hdiutil','detach',str(mount)],check=False);shutil.rmtree(mount,ignore_errors=True)
elif sys.argv[1]=='proof':
 reports=[json.loads((output/f'macos-universal-{arch}-acceptance.json').read_text()) for arch in ('arm64','x64')]
 assert all(r['passed'] and len(r['runs'])==7 for r in reports)
 assert reports[0]['artifactSha256']==reports[1]['artifactSha256']
 result={'passed':True,'artifactSha256':reports[0]['artifactSha256'],'nativeArchitectures':['arm64','x64'],'environments':[{'architecture':r['architecture'],'environment':r['environment'],'runs':r['runs']} for r in reports]}
 (output/'macos-universal-acceptance.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
else:raise SystemExit('Expected build or proof')
