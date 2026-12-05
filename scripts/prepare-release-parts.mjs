import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";

const root = path.resolve(import.meta.dirname, "..");
const version = process.argv[2] ?? "1.6.3";
const chunkMiB = Number(process.argv[3] ?? "20");
const chunkBytes = chunkMiB * 1024 * 1024;
const releaseDir = path.join(root, "release", version);
const partsDir = path.join(releaseDir, "安装包分片");

const artifacts = [
  {
    platform: "Windows x64",
    source: path.join(root, "dist", `课序-${version}-Windows-x64-安装程序.exe`),
    output: `Kexu-${version}-Windows-x64-Setup.exe`,
  },
  {
    platform: "macOS Apple Silicon",
    source: path.join(root, "dist", `课序-${version}-macOS-arm64.dmg`),
    output: `Kexu-${version}-macOS-arm64.dmg`,
  },
];

async function sha256(filePath) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(filePath), hash);
  return hash.digest("hex");
}

async function splitFile(sourcePath, baseName) {
  const input = await readFile(sourcePath);
  const parts = [];
  for (let offset = 0, index = 0; offset < input.length; offset += chunkBytes, index += 1) {
    const name = `${baseName}.part-${String(index).padStart(3, "0")}`;
    const filePath = path.join(partsDir, name);
    await writeFile(filePath, input.subarray(offset, Math.min(offset + chunkBytes, input.length)));
    parts.push({
      name,
      size: (await stat(filePath)).size,
      sha256: await sha256(filePath),
    });
  }
  return parts;
}

await mkdir(releaseDir, { recursive: true });
await rm(partsDir, { recursive: true, force: true });
await mkdir(partsDir, { recursive: true });

await copyFile(
  path.join(root, "electron", "assets", "课序排课数据模板.xlsx"),
  path.join(releaseDir, "课序排课数据模板.xlsx"),
);
await copyFile(
  path.join(root, "outputs", "acceptance-20260828", "evidence", "acceptance-results.json"),
  path.join(releaseDir, "完整流程验收结果.json"),
);
await copyFile(
  path.join(root, "outputs", `scale-${version}`, "scale-results.json"),
  path.join(releaseDir, "60班规模验收结果.json"),
);

const manifest = [];
for (const artifact of artifacts) {
  const sourceStat = await stat(artifact.source);
  manifest.push({
    ...artifact,
    source: path.relative(root, artifact.source),
    size: sourceStat.size,
    sha256: await sha256(artifact.source),
    parts: await splitFile(artifact.source, artifact.output),
  });
}

const windows = manifest.find((item) => item.platform.startsWith("Windows"));
const mac = manifest.find((item) => item.platform.startsWith("macOS"));

const batParts = windows.parts.map((part) => `"%HERE%${part.name}"`).join("+");
const bat = `@echo off\r
setlocal EnableExtensions\r
set "HERE=%~dp0"\r
set "OUTPUT=${windows.output}"\r
\r
echo Merging Kexu ${version} Windows installer...\r
copy /b ${batParts} "%HERE%%OUTPUT%" >nul\r
if errorlevel 1 goto :failed\r
\r
echo.\r
echo Merge completed: %HERE%%OUTPUT%\r
echo Calculating SHA-256:\r
certutil -hashfile "%HERE%%OUTPUT%" SHA256\r
echo.\r
echo Expected SHA-256: ${windows.sha256.toUpperCase()}\r
echo If the values match, run the generated installer.\r
pause\r
exit /b 0\r
\r
:failed\r
echo.\r
echo Merge failed. Download every Windows .part file and keep all names unchanged.\r
pause\r
exit /b 1\r
`;

const commandParts = mac.parts.map((part) => `  "${part.name}"`).join("\n");
const command = `#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"
output="${mac.output}"
expected="${mac.sha256}"
parts=(
${commandParts}
)

for part in "\${parts[@]}"; do
  if [[ ! -f "$part" ]]; then
    echo "Missing part: $part"
    exit 1
  fi
done

cat "\${parts[@]}" > "$output"
actual="$(shasum -a 256 "$output" | awk '{print $1}')"

echo "Generated: $output"
echo "SHA-256:   $actual"
echo "Expected:  $expected"
if [[ "$actual" != "$expected" ]]; then
  echo "Verification failed. Re-download the parts and try again."
  exit 1
fi

echo "Verification passed. Double-click the DMG to install Kexu."
`;

await writeFile(path.join(partsDir, "merge-windows.bat"), bat, "utf8");
await writeFile(path.join(partsDir, "merge-macos.command"), command, "utf8");
await chmod(path.join(partsDir, "merge-macos.command"), 0o755);

const instructions = `课序 ${version} 安装包分片下载与合并说明

请根据自己的系统，只下载对应平台的全部 .part 文件和合并脚本，并保持文件名不变、放在同一文件夹。

Windows x64：
1. 下载 ${windows.parts.length} 个 ${windows.output}.part-* 文件和 merge-windows.bat。
2. 双击 merge-windows.bat。
3. 脚本生成 ${windows.output} 并显示 SHA-256。
4. SHA-256 应为：${windows.sha256.toUpperCase()}

macOS Apple Silicon：
1. 下载 ${mac.parts.length} 个 ${mac.output}.part-* 文件和 merge-macos.command。
2. 若无法双击运行，在“终端”中执行：chmod +x merge-macos.command && ./merge-macos.command
3. 脚本生成 ${mac.output} 并自动核对 SHA-256。
4. SHA-256 应为：${mac.sha256.toUpperCase()}

安装提示：
- macOS 当前为 ad-hoc 签名、未公证交付包，首次打开可能需要在“系统设置 → 隐私与安全性”中允许。
- Windows 当前未配置 Authenticode 证书，SmartScreen 可能显示“未知发布者”。
`;
await writeFile(path.join(partsDir, "下载与合并说明.txt"), instructions, "utf8");

const allFiles = [
  ...manifest.flatMap((item) => item.parts.map((part) => ({ ...part, path: `安装包分片/${part.name}` }))),
];
for (const name of ["merge-windows.bat", "merge-macos.command", "下载与合并说明.txt"]) {
  const filePath = path.join(partsDir, name);
  allFiles.push({ name, path: `安装包分片/${name}`, size: (await stat(filePath)).size, sha256: await sha256(filePath) });
}
const releaseFiles = ["课序排课数据模板.xlsx", "完整流程验收结果.json", "60班规模验收结果.json"];
const reportName = `课序-${version}-完整验收与交付说明.md`;
try {
  await stat(path.join(releaseDir, reportName));
  releaseFiles.push(reportName);
} catch {
  // The release report can be added after the first packaging run.
}
for (const name of releaseFiles) {
  const filePath = path.join(releaseDir, name);
  allFiles.push({ name, path: name, size: (await stat(filePath)).size, sha256: await sha256(filePath) });
}

const shaLines = allFiles.map((item) => `${item.sha256}  ${item.path}`);
await writeFile(path.join(releaseDir, "SHA256SUMS.txt"), `${shaLines.join("\n")}\n`, "utf8");
await writeFile(
  path.join(releaseDir, "release-manifest.json"),
  `${JSON.stringify({ version, chunkMiB, generatedAt: new Date().toISOString(), artifacts: manifest, files: allFiles }, null, 2)}\n`,
  "utf8",
);

const files = await readdir(partsDir);
console.log(JSON.stringify({ releaseDir, partsDir, files: files.sort(), manifest }, null, 2));
