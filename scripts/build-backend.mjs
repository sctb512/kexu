import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const platformKey = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';
const serviceArch = process.env.KEXU_SERVICE_ARCH || process.arch;
const executable = process.platform === 'win32'
  ? path.resolve('backend/.venv/Scripts/pyinstaller.exe')
  : path.resolve('backend/.venv/bin/pyinstaller');

if (!existsSync(executable)) {
  throw new Error(`未找到 PyInstaller：${executable}。请先运行 npm run backend:install`);
}

const result = spawnSync(executable, [
  '--clean',
  '--noconfirm',
  '--distpath', `backend/dist/${platformKey}-${serviceArch}`,
  '--workpath', `backend/build/${platformKey}-${serviceArch}`,
  'backend/kexu-service.spec',
], { stdio: 'inherit' });

if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
