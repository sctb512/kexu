import { cpSync, existsSync, mkdirSync, writeFileSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const run = (command, args) => {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, PYINSTALLER_CONFIG_DIR: path.resolve('native/build/pyinstaller-cache') } });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
};
const release = process.argv.includes('--release');
run(process.execPath, ['scripts/native.mjs', 'build', ...(release ? ['--release'] : [])]);
run(process.execPath, ['scripts/build-backend.mjs']);
const profile = release ? 'release' : 'debug';
if (process.platform === 'darwin') {
  mkdirSync('native/dist', { recursive:true });
  const stage=mkdtempSync(path.resolve('native/dist/.package-'));
  const bundle=path.join(stage,'课序原生.app');
  const contents = path.join(bundle,'Contents');
  mkdirSync(`${contents}/MacOS`, { recursive: true });
  mkdirSync(`${contents}/Resources`, { recursive: true });
  cpSync(`native/target/${profile}/kexu-native`, `${contents}/MacOS/kexu-native`);
  cpSync("build/icons/kexu.icns",`${contents}/Resources/kexu.icns`);
  cpSync(`backend/dist/mac-${process.arch}/kexu-service`, `${contents}/Resources/service`, { recursive: true, verbatimSymlinks: true });
  writeFileSync(`${contents}/Info.plist`, `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleExecutable</key><string>kexu-native</string><key>CFBundleIdentifier</key><string>cn.kexu.native</string><key>CFBundleIconFile</key><string>kexu.icns</string><key>CFBundleName</key><string>课序原生</string><key>CFBundleVersion</key><string>2.0.0</string><key>CFBundleShortVersionString</key><string>2.0.0</string><key>CFBundlePackageType</key><string>APPL</string><key>NSHighResolutionCapable</key><true/><key>LSMinimumSystemVersion</key><string>12.0</string></dict></plist>`);
  run('codesign', ['--force', '--deep', '--sign', '-', bundle]);
  rmSync('native/dist/课序原生.app',{recursive:true,force:true});
  renameSync(bundle,'native/dist/课序原生.app');
  rmSync(stage,{recursive:true,force:true});
} else if (process.platform === 'win32') {
  mkdirSync('native/dist/windows', { recursive: true });
  cpSync(`native/target/${profile}/kexu-native.exe`, 'native/dist/windows/kexu-native.exe');
  cpSync(`backend/dist/win-${process.arch}/kexu-service`, 'native/dist/windows/service', { recursive: true });
} else {
  throw new Error('当前仅交付 macOS 和 Windows');
}
console.log('打包完成；正式发布前仍需平台端到端验证和发行签名。');
