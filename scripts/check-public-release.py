"""Verify the public, anonymous download path and every installer byte against SHA-256."""
import argparse, hashlib, json, re, subprocess, tempfile, time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

def open_public(url):
    for attempt in range(4):
        try: return urlopen(Request(url, headers={'User-Agent':'kexu-release-check'}), timeout=120)
        except (HTTPError,URLError):
            if attempt == 3: raise
            time.sleep(2 * (attempt + 1))

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--repo',default='sctb512/kexu');parser.add_argument('--tag',required=True);parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    if not re.fullmatch(r'[\w.-]+/[\w.-]+',args.repo) or not re.fullmatch(r'v\d+\.\d+\.\d+(?:-[\w.]+)?',args.tag): raise ValueError('Invalid repository or tag')
    base=f'https://github.com/{args.repo}/releases/download/{args.tag}/'
    with open_public(base+'release-manifest.json') as stream: manifest=json.load(stream)
    assert manifest['repository']==args.repo and manifest['tag']==args.tag
    files=manifest['files'];required=set(manifest.get('requiredPlatforms',['windows-x64','macos-arm64']));assert len(files)==len(required) and {f['platform'] for f in files}==required
    with open_public(base+'SHA256SUMS') as stream: sums=dict(line.split('  ',1)[::-1] for line in stream.read().decode().strip().splitlines())
    for file in files:
        assert re.fullmatch(r'[A-Za-z0-9._-]+',file['file']) and file['url']==base+file['file']
        assert file['bytes']>1_000_000 and re.fullmatch('[a-f0-9]{64}',file['sha256'])
        assert sums[file['file']]==file['sha256']
        proof_name=file.get('proof') or ('macOS-acceptance.json' if file['platform']=='macos-arm64' else 'Windows-acceptance.json')
        assert re.fullmatch(r'[A-Za-z0-9._-]+',proof_name)
        with open_public(base+proof_name) as stream: proof=json.load(stream)
        assert proof['artifactSha256']==file['sha256']
        assert proof['passed'] if file['platform'].startswith('macos-') else all(proof.get(k) for k in ['installPassed','uninstallPassed','installedServicePassed'])
    def verify(file):
        with tempfile.TemporaryDirectory(prefix='kexu-public-download-') as folder:
            target=Path(folder)/file['file']
            print('Checking anonymous download: '+file['file'],flush=True)
            subprocess.run(['curl','--http1.1','--fail','--location','--retry','2','--retry-all-errors','--connect-timeout','20',
                            '--max-time','600','--speed-time','60','--speed-limit','1024','--silent','--show-error',
                            '--output',str(target),file['url']],check=True)
            size=target.stat().st_size
            with target.open('rb') as stream: digest=hashlib.file_digest(stream,'sha256').hexdigest()
            assert size==file['bytes'] and digest==file['sha256'],file['file']
            print('Verified public installer: '+file['file'],flush=True)
            return {'file':file['file'],'bytes':size,'sha256':digest,'passed':True}
    results=[verify(file) for file in files]
    report={'repository':args.repo,'tag':args.tag,'anonymousDownload':True,'files':results,'passed':True}
    if args.output:
        args.output.parent.mkdir(parents=True,exist_ok=True);args.output.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(report,ensure_ascii=False,indent=2))

if __name__=='__main__':main()
