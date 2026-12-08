"""Publish a verified pair of installers; expose the release only after every upload succeeds."""
import argparse, hashlib, importlib.util, json, re, shutil, subprocess, sys, tempfile
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
loader=importlib.util.spec_from_file_location('platforms',ROOT/'scripts/release-platforms.py'); platforms=importlib.util.module_from_spec(loader);loader.loader.exec_module(platforms)

def digest(file):
    with file.open('rb') as stream: return hashlib.file_digest(stream, 'sha256').hexdigest()

def prepare(repo, allow_preview=False, expected_tag=None, root=ROOT):
    config = json.loads((root / 'native/release.json').read_text(encoding='utf-8'))
    tag = config['gitTag']
    if not re.fullmatch(r'v\d+\.\d+\.\d+(?:-[\w.]+)?', tag):
        raise ValueError('gitTag must be a version tag')
    if expected_tag and expected_tag != tag:
        raise ValueError('Git tag and native/release.json do not match')
    if not re.fullmatch(r'[\w.-]+/[\w.-]+', repo): raise ValueError('Invalid repository')
    directory = root / config['delivery']
    listing = json.loads((directory / '交付清单.json').read_text(encoding='utf-8'))
    if listing['version'] != config['label']: raise ValueError('Stale release manifest')
    files = listing['files']
    specs=platforms.specs(config)
    if len(files)!=len(specs) or {f['platform'] for f in files}!={p['id'] for p in specs}:
        raise ValueError('All configured native platforms are required')
    proofs={p['id']:platforms.read_proof(directory,p) for p in specs}
    for p in specs:platforms.accepted(proofs[p['id']],p,allow_preview and '-' in tag)
    mac=proofs['macos-arm64'];win=proofs['windows-x64']
    windows_e2e=all(proofs[p['id']].get('windowsHostApplicationE2E') is True for p in specs if p['family']=='windows')
    for source in listing.get('sources', []):
        if digest(root / source['file']) != source['sha256']: raise ValueError('Source changed after acceptance: ' + source['file'])
    assets = []
    for item in files:
        file = directory / item['file']
        if file.parent != directory or file.name != item['file']: raise ValueError('Invalid asset path')
        spec=next(p for p in specs if p['id']==item['platform'])
        proof=proofs[item['platform']]
        if not file.is_file() or file.stat().st_size != item['bytes'] or digest(file) != item['sha256'] or proof.get('artifactSha256') != item['sha256']:
            raise ValueError('Installer does not match its acceptance: ' + file.name)
        suffix=spec['suffix']
        public_name = f"Kexu-{config['tag']}-{suffix}"
        if not public_name.isascii(): raise ValueError('Public release asset names must be ASCII')
        assets.append({**item, 'proof':platforms.public_proof(spec), 'minimumOS':spec.get('minimumOS',''), 'runtimeNote':spec.get('runtimeNote',''), 'file': public_name, 'url': f'https://github.com/{repo}/releases/download/{tag}/{public_name}'})
    return directory, config, {'schemaVersion': 2 if config.get('platforms') else 1, 'version': config['label'], 'tag': tag,
        'prerelease': '-' in tag, 'repository': repo, 'files': assets,
        'validation': {'macOS': True, 'windowsInstaller': True, 'windowsHostApplicationE2E': windows_e2e},
        'requiredPlatforms':[p['id'] for p in specs], 'signing': listing['signing']}, mac, win

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo', default='sctb512/kexu')
    parser.add_argument('--expected-tag')
    parser.add_argument('--allow-preview', action='store_true', help='Explicitly publish a preview with Windows-host limitations')
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    directory, config, manifest, mac, win = prepare(args.repo, args.allow_preview, args.expected_tag)
    if args.dry_run:
        print(json.dumps(manifest, ensure_ascii=False, indent=2)); return
    def gh(*command):
        result = subprocess.run(['gh', *command], cwd=ROOT, capture_output=True, text=True)
        if result.returncode: raise RuntimeError(result.stderr.strip() or 'GitHub operation failed')
        return result.stdout
    tag = config['gitTag']
    existing = subprocess.run(['gh', 'release', 'view', tag, '--repo', args.repo], cwd=ROOT, capture_output=True, text=True)
    if existing.returncode == 0: raise SystemExit('Release already exists; use a new version instead of overwriting published installers')
    with tempfile.TemporaryDirectory(prefix='kexu-release-') as temp:
        staged = Path(temp)
        (staged / 'release-manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        (staged / 'SHA256SUMS').write_text(''.join(f"{f['sha256']}  {f['file']}\n" for f in manifest['files']), encoding='utf-8')
        (staged / 'macOS-acceptance.json').write_text(json.dumps({k: v for k, v in mac.items() if k not in ('output','large')}, ensure_ascii=False, indent=2), encoding='utf-8')
        (staged / 'Windows-acceptance.json').write_text(json.dumps(win, ensure_ascii=False, indent=2), encoding='utf-8')
        for spec in platforms.specs(config):
            proof=platforms.read_proof(directory,spec)
            (staged/platforms.public_proof(spec)).write_text(json.dumps({k:v for k,v in proof.items() if k not in ('output','large')},ensure_ascii=False,indent=2),encoding='utf-8')
        root_notes = ROOT / f'docs/releases/{tag}.md'
        notes = staged / 'release-notes.md'
        body = root_notes.read_text(encoding='utf-8') if root_notes.is_file() else f"# 课序 {config['label']}\n\nWindows x64 与 macOS Apple Silicon 完整离线安装包。\n\n预览版本，macOS 临时签名、未公证；Windows 未发行签名。\n\n验收结果、下载信息及 SHA-256 随附件提供。\n"
        if not manifest['validation']['windowsHostApplicationE2E'] and 'Windows 图形功能仍待' not in body:
            body += '\n\nWindows 图形功能仍待真实 Windows 主机验收；当前仅完成兼容环境安装与服务验证。\n'
        body += '\n\n<!-- kexu-validation:' + json.dumps(manifest['validation']) + ' -->\n'
        notes.write_text(body, encoding='utf-8')
        revision = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
        flags = ['--prerelease'] if manifest['prerelease'] else []
        gh('release', 'create', tag, '--repo', args.repo, '--target', revision, '--draft', *flags,
           '--title', '课序 ' + config['label'], '--notes-file', str(notes))
        sources = {item['platform']:directory/item['file'] for item in json.loads((directory/'交付清单.json').read_text(encoding='utf-8'))['files']}
        for item in manifest['files']:
            shutil.copyfile(sources[item['platform']],staged/item['file'])
            if digest(staged/item['file']) != item['sha256']: raise ValueError('Installer changed while staging')
        files = list(staged.glob('*'))
        gh('release', 'upload', tag, '--repo', args.repo, *map(str, files))
        uploaded = json.loads(gh('release', 'view', tag, '--repo', args.repo, '--json', 'assets'))
        remote = {asset['name']: asset for asset in uploaded['assets']}
        for file in files:
            asset = remote.get(file.name)
            if not asset or asset['state'] != 'uploaded' or asset['size'] != file.stat().st_size:
                raise ValueError('Remote asset incomplete; release remains a draft: ' + file.name)
            if asset.get('digest') and asset['digest'] != 'sha256:' + digest(file):
                raise ValueError('Remote asset digest mismatch; release remains a draft: ' + file.name)
        gh('release', 'edit', tag, '--repo', args.repo, '--draft=false', '--latest=' + ('false' if manifest['prerelease'] else 'true'))
    subprocess.run([sys.executable,str(ROOT/'scripts/check-public-release.py'),'--repo',args.repo,'--tag',tag],check=True)
    print(f'https://github.com/{args.repo}/releases/tag/{tag}')

if __name__ == '__main__': main()
