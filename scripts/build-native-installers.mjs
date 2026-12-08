import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const mode=process.argv[2] || (process.platform==='darwin'?'mac':'win');
const release=JSON.parse(readFileSync("native/release.json","utf8"));
const platformId=process.env.KEXU_PLATFORM || (mode==='mac'?'macos-arm64':'windows-x64');
const platformSpec=release.platforms?.find(p=>p.id===platformId);
if(release.platforms && !platformSpec)throw new Error('Unknown release platform: '+platformId);
const output=path.resolve(release.delivery);
const suffix=platformSpec?.suffix || (mode==='mac'?'macOS-AppleSilicon.dmg':'Windows-x64-Setup.exe');
mkdirSync(output,{recursive:true});
mkdirSync(path.resolve("native/build"),{recursive:true});
const run=(command,args,env={})=>{
  const result=spawnSync(command,args,{stdio:'inherit',env:{...process.env,...env}});
  if(result.error)throw result.error;
  if(result.status!==0)process.exit(result.status??1);
};
if(mode==='win'){
  const nsis=path.resolve(process.env.NSISDIR || '.tools/installer-cache/nsis');
  const compiler=path.join(nsis,process.platform==='win32'?'makensis.exe':process.platform==='darwin'?'mac/makensis':'linux/makensis');
  if(!existsSync(compiler))throw new Error('需要设置 NSISDIR，指向已安装的 NSIS 编译器目录。');
  const binary=path.resolve('native/dist',release.platforms?platformId:'windows','kexu-native.exe');
  const service=path.join(path.dirname(binary),'service/kexu-service.exe');
  if(!existsSync(binary)||!existsSync(service))throw new Error('请先生成 Windows 原生程序与离线服务。');
  run(process.platform==='win32'?'backend/.venv/Scripts/python.exe':'backend/.venv/bin/python',['scripts/validate-native-icons.py','--windows',binary]);
  run(compiler,['-V3','-INPUTCHARSET','UTF8',...(process.platform==='win32'?['-OUTPUTCHARSET','UTF8']:[]),`-DARCH=${platformSpec?.arch || "x64"}`,`-DVERSION_LABEL=${release.label}`,`-DVERSION_NUM=${release.fileVersion}`,`-DPAYLOAD=${path.dirname(binary)}`,`-DPAYLOAD_GLOB=${path.join(path.dirname(binary),'*')}`,`-DOUTPUT=${path.join(output,`课序-${release.tag}-${suffix}`)}`,`-DAPPICON=${path.resolve('build/icons/kexu.ico')}`,path.resolve('native/installer/windows.nsi')],{NSISDIR:nsis});
}else if(mode==='mac'){
  if(process.platform!=='darwin')throw new Error('macOS 安装镜像需要在 macOS 上生成。');
  const source=process.argv[3] || release.macSource;
  if(!existsSync(source))throw new Error(`未找到应用包：${source}`);
  const stage=mkdtempSync(path.resolve('native/build/installer-'));
  const app=path.join(stage,'课序原生.app');
  cpSync(source,app,{recursive:true,verbatimSymlinks:true});
  cpSync('build/icons/kexu.icns',path.join(app,'Contents/Resources/kexu.icns'));
  run('plutil',['-replace','CFBundleIconFile','-string','kexu.icns',path.join(app,'Contents/Info.plist')]);
  run('plutil',['-replace','CFBundleIdentifier','-string','cn.kexu.native',path.join(app,'Contents/Info.plist')]);
  run('plutil',['-replace','CFBundleDisplayName','-string','课序原生',path.join(app,'Contents/Info.plist')]);
  run('plutil',['-replace','CFBundleVersion','-string',release.bundleVersion,path.join(app,'Contents/Info.plist')]);
  symlinkSync('/Applications',path.join(stage,'Applications'));
  writeFileSync(path.join(stage,'安装说明.txt'),`将课序原生拖入 Applications 即可安装。已包含全部离线依赖，无需额外安装开发环境。\n当前为 ${release.label}，本地签名，未 Apple 公证。\n`);
  run('backend/.venv/bin/python',['scripts/validate-native-icons.py','--mac',app]);
  run('codesign',['--force','--deep','--sign','-',app]);
  run('codesign',['--verify','--deep','--strict',app]);
  const dmg=path.join(output,`课序-${release.tag}-${suffix}`);
  run('hdiutil',['create','-volname',`课序 ${release.label}`,'-srcfolder',stage,'-format','UDZO','-ov',dmg]);
  run('hdiutil',['verify',dmg]);
}else{throw new Error('参数应为 mac 或 win。');}
console.log(`安装包已生成：${output}`);
