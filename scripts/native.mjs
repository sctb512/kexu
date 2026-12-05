import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
const mode = process.argv[2] || 'run';
const triple = `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-${process.platform === 'darwin' ? 'apple-darwin' : 'pc-windows-msvc'}`;
const runtime = path.join(homedir(), '.rustup', 'toolchains', `stable-${triple}`, 'bin');
const cargoName = process.platform === 'win32' ? 'cargo.exe' : 'cargo';
const cargo = existsSync(path.join(runtime, cargoName)) ? path.join(runtime, cargoName) : 'cargo';
const child = spawn(cargo, [mode, '--manifest-path', 'native/Cargo.toml', '--locked', ...process.argv.slice(3)], {
  stdio: 'inherit', env: { ...process.env, PATH: `${runtime}${path.delimiter}${process.env.PATH}` },
});
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
