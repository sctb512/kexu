"""Inspect Mach-O deployment targets using the standard library, including all fat slices."""
import argparse,json,plistlib,struct
from pathlib import Path
THIN={b'\xcf\xfa\xed\xfe':('<',32),b'\xce\xfa\xed\xfe':('<',28),b'\xfe\xed\xfa\xcf':('>',32),b'\xfe\xed\xfa\xce':('>',28)}
FAT={b'\xca\xfe\xba\xbe':('>',20),b'\xbe\xba\xfe\xca':('<',20),b'\xca\xfe\xba\xbf':('>',32),b'\xbf\xba\xfe\xca':('<',32)}
MAGICS=set(THIN)|set(FAT)
def versions(blob,depth=0):
 magic=blob[:4]
 if magic in FAT:
  if depth:raise ValueError('Nested Mach-O fat header')
  order,stride=FAT[magic];count=struct.unpack_from(order+'I',blob,4)[0]
  if count>64 or 8+count*stride>len(blob):raise ValueError('Invalid fat architecture table')
  result=[]
  for i in range(count):
   start,size=struct.unpack_from(order+('II' if stride==20 else 'QQ'),blob,8+i*stride+8)
   if start<8+count*stride or size<28 or start+size>len(blob):raise ValueError('Invalid Mach-O slice')
   result.extend(versions(blob[start:start+size],depth+1))
  return result
 if magic not in THIN:raise ValueError('Unknown Mach-O header')
 order,start=THIN[magic]
 if len(blob)<start:raise ValueError('Truncated Mach-O header')
 count,total=struct.unpack_from(order+'II',blob,16);end=start+total
 if count>10000 or end>len(blob):raise ValueError('Invalid Mach-O load commands')
 result=[]
 for _ in range(count):
  if start+8>end:raise ValueError('Truncated Mach-O load command')
  cmd,size=struct.unpack_from(order+'II',blob,start)
  if size<8 or start+size>end:raise ValueError('Invalid Mach-O load command size')
  field=12 if cmd==0x32 else 8 if cmd==0x24 else None
  if field is not None:
   if field+4>size:raise ValueError('Truncated deployment target')
   value=struct.unpack_from(order+'I',blob,start+field)[0];result.append((value>>16,(value>>8)&255,value&255))
  start+=size
 return result

def inspect(app):
 info=plistlib.loads((app/'Contents/Info.plist').read_bytes());limit=tuple(int(x) for x in info['LSMinimumSystemVersion'].split('.'));limit=(*limit,0,0)[:3]
 files=[]
 for file in app.rglob('*'):
  if not file.is_file():continue
  with file.open('rb') as stream:magic=stream.read(4)
  if magic not in MAGICS:continue
  for version in versions(file.read_bytes()):files.append({'file':str(file.relative_to(app)),'minimumOS':'.'.join(map(str,version)),'compatible':version<=limit})
 bad=[f for f in files if not f['compatible']]
 if not files:raise ValueError('No Mach-O deployment targets in the application')
 result={'declaredMinimumOS':info['LSMinimumSystemVersion'],'checkedSlices':len(files),'passed':not bad,'incompatible':bad}
 if bad:raise ValueError('Bundled dependency requires newer macOS: '+json.dumps(result,ensure_ascii=False))
 return result
if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('app',type=Path);parser.add_argument('--output',type=Path);a=parser.parse_args();result=inspect(a.app)
 if a.output:a.output.parent.mkdir(parents=True,exist_ok=True);a.output.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
 print(json.dumps(result,ensure_ascii=False))
