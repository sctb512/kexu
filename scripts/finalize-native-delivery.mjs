import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
const release=JSON.parse(readFileSync('native/release.json','utf8'));
const directory=path.resolve(release.delivery);
const checks={mac:JSON.parse(readFileSync(path.join(directory,'macOS验收/验收结果.json'),'utf8')),windows:JSON.parse(readFileSync(path.join(directory,'Windows安装卸载验收.json'),'utf8'))};
if(!checks.mac.passed || !checks.windows.installPassed || !checks.windows.uninstallPassed || !checks.windows.installedServicePassed)throw new Error('平台验收尚未全部通过');
const files=[['windows-x64',`课序-${release.tag}-Windows-x64-Setup.exe`],['macos-arm64',`课序-${release.tag}-macOS-AppleSilicon.dmg`]].map(([platform,name])=>{
 const file=path.join(directory,name);
 if(!existsSync(file)||statSync(file).size<1024*1024)throw new Error(`缺少完整安装包：${name}`);
 const sha256=createHash('sha256').update(readFileSync(file)).digest('hex');
 const proof=platform==='windows-x64'?checks.windows:checks.mac;
 if(proof.artifactSha256!==sha256)throw new Error(`验收记录与安装文件不一致：${name}`);
 return {platform,file:name,bytes:statSync(file).size,sha256};
});
const sources=['native/build.rs','native/windows.manifest','build/icons/kexu.ico','build/icons/kexu.icns','native/src/main.rs','native/src/app.rs','native/src/model.rs','native/src/bridge.rs','backend/workbench.py','backend/service.py','backend/database.py','backend/excel_service.py','backend/scheduler.py','backend/solver_job.py'].map(file=>({file,sha256:createHash('sha256').update(readFileSync(file)).digest('hex')}));
writeFileSync(path.join(directory,'交付清单.json'),JSON.stringify({version:release.label,files,sources,validation:{macOS:checks.mac.passed,windowsInstaller:checks.windows.installPassed,windowsHostApplicationE2E:checks.windows.windowsHostApplicationE2E??false},signing:{macOS:'adhoc, not notarized',windows:'unsigned'}},null,2)+'\n');
console.log(`双平台交付检查通过：${directory}`);
