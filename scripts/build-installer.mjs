import { spawnSync } from 'node:child_process';
import path from 'node:path';

const requested = process.argv[2];
const expected = requested === 'win' ? 'win32' : requested === 'mac' ? 'darwin' : null;
if (!expected) throw new Error('用法：node scripts/build-installer.mjs mac|win');
if (process.platform !== expected) {
  throw new Error(`${requested === 'win' ? 'Windows NSIS' : 'macOS DMG'} 安装包必须在对应操作系统构建，当前为 ${process.platform}`);
}

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const build = spawnSync(npmCommand, ['run', 'build'], { stdio: 'inherit' });
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

const builder = path.resolve('node_modules/.bin', process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder');
const platformFlag = requested === 'win' ? '--win' : '--mac';
const target = requested === 'win' ? 'nsis' : 'dmg';
const args = [platformFlag, target, `--${process.arch}`, '--publish', 'never'];
if (requested === 'mac' && !process.env.CSC_LINK && !process.env.CSC_NAME) {
  args.push('-c.mac.identity=null');
}
const packaged = spawnSync(builder, args, { stdio: 'inherit' });
if (packaged.error) throw packaged.error;
if (packaged.status !== 0) process.exit(packaged.status ?? 1);
