"""Shared release platform definitions and strict acceptance validation."""
import json, os, platform, sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
LEGACY=[
 {'id':'windows-x64','family':'windows','arch':'x64','serviceArch':'x64','suffix':'Windows-x64-Setup.exe','proof':'Windows安装卸载验收.json'},
 {'id':'macos-arm64','family':'macos','arch':'arm64','serviceArch':'arm64','suffix':'macOS-AppleSilicon.dmg','proof':'macOS验收/验收结果.json'},
]
def specs(config):return config.get('platforms',LEGACY)
def current(config):
 key=os.environ.get('KEXU_PLATFORM') or ('macos-' if sys.platform=='darwin' else 'windows-')+('arm64' if platform.machine().lower() in ('arm64','aarch64') else 'x64')
 return next(p for p in specs(config) if p['id']==key)
def installer(config,spec,public=False):return ('Kexu-' if public else '课序-')+config['tag']+'-'+spec['suffix']
def public_proof(spec):return spec['id']+'-acceptance.json'
def read_proof(directory,spec):return json.loads((directory/spec['proof']).read_text(encoding='utf-8'))
def accepted(proof,spec,allow_preview=False):
 if spec['family']=='macos':
  if not proof.get('passed'):raise ValueError('macOS acceptance incomplete: '+spec['id'])
  if spec['arch']=='universal' and set(proof.get('nativeArchitectures',[]))!={'arm64','x64'}:raise ValueError('Universal installer must pass on both native architectures')
 else:
  if not all(proof.get(k) for k in ('installPassed','uninstallPassed','installedServicePassed','installedIconPassed','schoolDataPreserved')):raise ValueError('Windows acceptance incomplete: '+spec['id'])
  if proof.get('windowsHostApplicationE2E') is not True and not allow_preview:raise ValueError('Native Windows application acceptance is required')
 return True
