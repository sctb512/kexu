"""Inspect every bundled Mach-O deployment target, including Python extensions."""
import argparse,json,plistlib,struct
from pathlib import Path
from macholib.MachO import MachO
MAGICS={b'\xcf\xfa\xed\xfe',b'\xce\xfa\xed\xfe',b'\xfe\xed\xfa\xcf',b'\xfe\xed\xfa\xce',b'\xca\xfe\xba\xbe',b'\xca\xfe\xba\xbf',b'\xbe\xba\xfe\xca'}
def inspect(app):
 info=plistlib.loads((app/'Contents/Info.plist').read_bytes());limit=tuple(int(x) for x in info['LSMinimumSystemVersion'].split('.'));limit=(*limit,0,0)[:3]
 files=[]
 for file in app.rglob('*'):
  if not file.is_file():continue
  with file.open('rb') as stream:magic=stream.read(4)
  if magic not in MAGICS:continue
  for header in MachO(str(file)).headers:
   for command,data,_ in header.commands:
    value=getattr(data,'minos',None) if command.cmd==0x32 else getattr(data,'version',None) if command.cmd==0x24 else None
    if value:
     version=(value>>16,(value>>8)&255,value&255)
     files.append({'file':str(file.relative_to(app)),'minimumOS':'.'.join(map(str,version)),'compatible':version<=limit})
 bad=[f for f in files if not f['compatible']]
 if not files:raise ValueError('No Mach-O files in the application')
 result={'declaredMinimumOS':info['LSMinimumSystemVersion'],'checkedSlices':len(files),'passed':not bad,'incompatible':bad}
 if bad:raise ValueError('Bundled dependency requires newer macOS: '+json.dumps(result,ensure_ascii=False))
 return result
if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('app',type=Path);parser.add_argument('--output',type=Path);a=parser.parse_args();result=inspect(a.app)
 if a.output:a.output.parent.mkdir(parents=True,exist_ok=True);a.output.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
 print(json.dumps(result,ensure_ascii=False))
