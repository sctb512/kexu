"""Report native DLL and imported-symbol availability without altering the system."""
import argparse,ctypes,json,platform
from ctypes import wintypes
from pathlib import Path
import pefile

parser=argparse.ArgumentParser();parser.add_argument('--binary',type=Path,required=True);parser.add_argument('--output',type=Path,required=True);args=parser.parse_args()
kernel=ctypes.WinDLL('kernel32',use_last_error=True)
kernel.GetProcAddress.argtypes=[wintypes.HMODULE,ctypes.c_char_p];kernel.GetProcAddress.restype=ctypes.c_void_p
modules=[];report={'windows':platform.win32_ver(),'binary':str(args.binary),'imports':[]}
pe=pefile.PE(str(args.binary))
for entry in pe.DIRECTORY_ENTRY_IMPORT:
    name=entry.dll.decode('ascii');item={'dll':name,'loaded':False,'missingSymbols':[]}
    try:
        module=ctypes.WinDLL(name);modules.append(module);item['loaded']=True
        item['missingSymbols']=[symbol.name.decode('ascii') for symbol in entry.imports if symbol.name and not kernel.GetProcAddress(module._handle,symbol.name)]
    except OSError as error:item['error']=str(error)
    report['imports'].append(item)
pe.close()
report['passed']=all(item['loaded'] and not item['missingSymbols'] for item in report['imports'])
args.output.parent.mkdir(parents=True,exist_ok=True);args.output.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(report,ensure_ascii=True,indent=2))
