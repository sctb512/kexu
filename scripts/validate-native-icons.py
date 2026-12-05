"""Verify icon wiring; validation reads icon resources instead of relying on shell caches."""
import argparse,hashlib,json,plistlib,sys
from pathlib import Path
project=Path(__file__).resolve().parents[1]
parser=argparse.ArgumentParser();parser.add_argument('--windows',type=Path);parser.add_argument('--mac',type=Path);parser.add_argument('--output',type=Path)
a=parser.parse_args();report={}
if a.windows:
    try:import pefile
    except ImportError:
        sys.path.insert(0,str(project/'.tools/windows-python-3.13.7/Lib/site-packages'))
        import pefile
    pe=pefile.PE(str(a.windows));types={entry.id:entry for entry in pe.DIRECTORY_ENTRY_RESOURCE.entries}
    assert 14 in types,'主程序缺少 RT_GROUP_ICON'
    group=next((entry for entry in types[14].directory.entries if entry.id==1),None)
    assert group is not None,'GPUI 需要编号1的图标资源'
    raw=group.directory.entries[0].data.struct
    import struct
    content=pe.get_data(raw.OffsetToData,raw.Size)
    count=struct.unpack_from('<H',content,4)[0]
    assert count>0 and 3 in types
    ids={entry.id for entry in types[3].directory.entries}
    assert all(struct.unpack_from('<H',content,6+i*14+12)[0] in ids for i in range(count))
    assert 24 in types,'主程序缺少 Windows 应用清单，无法加载 TaskDialogIndirect'
    manifests=types[24].directory.entries
    manifest=next((entry for entry in manifests if entry.id==1),None)
    assert manifest is not None,'Windows 主程序应用清单必须使用编号1'
    raw=manifest.directory.entries[0].data.struct
    import xml.etree.ElementTree as ET
    xml=ET.fromstring(pe.get_data(raw.OffsetToData,raw.Size).rstrip(b'\0'))
    identity=xml.find('.//{urn:schemas-microsoft-com:asm.v1}dependentAssembly/{urn:schemas-microsoft-com:asm.v1}assemblyIdentity')
    assert identity is not None and identity.get('name')=='Microsoft.Windows.Common-Controls' and identity.get('version')=='6.0.0.0','未声明 Common Controls v6'
    assert xml.find('.//{http://schemas.microsoft.com/SMI/2016/WindowsSettings}dpiAwareness').text=='PerMonitorV2'
    report['windows']={'passed':True,'groupIconId':1,'images':count,'commonControlsV6':True,'dpiAwareness':'PerMonitorV2'}
    pe.close()
if a.mac:
    info=plistlib.loads((a.mac/'Contents/Info.plist').read_bytes())
    name=info.get('CFBundleIconFile');assert name,'应用包缺少图标声明'
    icon=a.mac/'Contents/Resources'/name
    assert icon.is_file(),'图标声明指向不存在的文件'
    expected=project/'build/icons/kexu.icns'
    assert hashlib.file_digest(icon.open('rb'),'sha256').digest()==hashlib.file_digest(expected.open('rb'),'sha256').digest()
    report['mac']={'passed':True,'iconFile':name,'version':info.get('CFBundleVersion')}
if a.output:a.output.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(report,ensure_ascii=False,indent=2))
