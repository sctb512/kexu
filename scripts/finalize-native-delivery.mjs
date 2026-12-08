import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
const release=JSON.parse(readFileSync('native/release.json','utf8'));
const directory=path.resolve(release.delivery);
const platforms=release.platforms || [
 {id:'windows-x64',family:'windows',arch:'x64',suffix:'Windows-x64-Setup.exe',proof:'Windows安装卸载验收.json'},
 {id:'macos-arm64',family:'macos',arch:'arm64',suffix:'macOS-AppleSilicon.dmg',proof:'macOS验收/验收结果.json'},
];
if(!['windows-x64','macos-arm64'].every(id=>platforms.some(p=>p.id===id)) || new Set(platforms.map(p=>p.id)).size!==platforms.length)throw new Error('必需平台缺失或重复');
const files=platforms.map(spec=>{
 const name=`课序-${release.tag}-${spec.suffix}`,file=path.join(directory,name);
 const proof=JSON.parse(readFileSync(path.join(directory,spec.proof),'utf8'));
 const passed=spec.family==='macos'?proof.passed:['installPassed','uninstallPassed','installedServicePassed','installedIconPassed','schoolDataPreserved','windowsHostApplicationE2E'].every(k=>proof[k]===true);
 if(!passed)throw new Error(`平台验收尚未通过：${spec.id}`);
 if(spec.arch==='universal' && ['arm64','x64'].some(arch=>!proof.nativeArchitectures?.includes(arch)))throw new Error('通用版缺少双架构原生验收');
 if(!existsSync(file)||statSync(file).size<1024*1024)throw new Error(`缺少完整安装包：${name}`);
 const sha256=createHash('sha256').update(readFileSync(file)).digest('hex');
 if(proof.artifactSha256!==sha256)throw new Error(`验收记录与安装文件不一致：${name}`);
 return {platform:spec.id,file:name,bytes:statSync(file).size,sha256};
});
const sources=['native/build.rs','native/windows.manifest','native/installer/windows.nsi','build/icons/kexu.ico','build/icons/kexu.icns','native/src/main.rs','native/src/app.rs','native/src/model.rs','native/src/bridge.rs','backend/workbench.py','backend/service.py','backend/database.py','backend/excel_service.py','backend/scheduler.py','backend/solver_job.py'].map(file=>({file,sha256:createHash('sha256').update(readFileSync(file)).digest('hex')}));
writeFileSync(path.join(directory,'交付清单.json'),JSON.stringify({version:release.label,files,sources,validation:{macOS:true,windowsInstaller:true,windowsHostApplicationE2E:true,platforms:files.map(f=>f.platform)},signing:{macOS:'adhoc, not notarized',windows:'unsigned'}},null,2)+'\n');
console.log(`${files.length} 平台交付检查通过：${directory}`);
