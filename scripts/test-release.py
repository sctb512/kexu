"""Test release gates using small isolated fixtures, never real installer binaries."""
import copy, hashlib, importlib.util, json, plistlib, struct, tempfile, unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('publish', Path(__file__).with_name('publish-native-release.py'))
publish = importlib.util.module_from_spec(spec); spec.loader.exec_module(publish)

class ReleaseGates(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.root = Path(self.temp.name)
        (self.root / 'native').mkdir(); self.directory = self.root / 'out'; self.directory.mkdir()
        (self.directory / 'macOS验收').mkdir()
        self.config = {'label': '2.0 RC4', 'tag':'2.0-RC4', 'gitTag': 'v2.0.0-rc.4', 'delivery': 'out'}
        (self.root / 'native/release.json').write_text(json.dumps(self.config))
        files = []
        for platform, name in [('windows-x64','课序.exe'), ('macos-arm64','课序.dmg')]:
            (self.directory / name).write_bytes(platform.encode())
            files.append({'platform':platform, 'file':name, 'bytes':len(platform), 'sha256':hashlib.sha256(platform.encode()).hexdigest()})
        self.listing = {'version':'2.0 RC4', 'files':files, 'signing':{}, 'sources':[]}
        self.mac = {'passed':True, 'artifactSha256':files[1]['sha256']}
        self.win = dict.fromkeys(['installPassed','uninstallPassed','installedServicePassed','installedIconPassed','schoolDataPreserved','windowsHostApplicationE2E'], True)
        self.win['artifactSha256'] = files[0]['sha256']; self.write()
    def tearDown(self): self.temp.cleanup()
    def write(self):
        for path, data in [('交付清单.json',self.listing), ('macOS验收/验收结果.json',self.mac), ('Windows安装卸载验收.json',self.win)]:
            (self.directory / path).write_text(json.dumps(data))
    def prepare(self, **args): return publish.prepare('owner/kexu', root=self.root, **args)
    def test_pair_passes(self): self.assertEqual(len(self.prepare()[2]['files']), 2)
    def test_public_asset_names_are_ascii_and_keep_hashes(self):
        for file in self.prepare()[2]['files']:
            self.assertTrue(file['file'].isascii())
            original=next(item for item in self.listing['files'] if item['platform']==file['platform'])
            self.assertEqual(file['sha256'],original['sha256'])
    def test_missing_platform_is_rejected(self):
        self.listing['files'].pop(); self.write()
        with self.assertRaises(ValueError): self.prepare()
    def test_changed_installer_is_rejected(self):
        (self.directory / '课序.exe').write_bytes(b'changed')
        with self.assertRaises(ValueError): self.prepare()
    def test_stale_proof_is_rejected(self):
        self.mac['artifactSha256']='old'; self.write()
        with self.assertRaises(ValueError): self.prepare()
    def test_tag_must_match(self):
        with self.assertRaises(ValueError): self.prepare(expected_tag='v2.0.0-rc.3')
    def test_windows_host_required_unless_explicit_preview(self):
        self.win['windowsHostApplicationE2E']=False; self.write()
        with self.assertRaises(ValueError): self.prepare()
        self.assertFalse(self.prepare(allow_preview=True)[2]['validation']['windowsHostApplicationE2E'])
    def five_platforms(self):
        specs=copy.deepcopy(publish.platforms.LEGACY)
        specs.extend([
            dict(id='macos-x64',family='macos',arch='x64',suffix='macOS-Intel.dmg',proof='intel.json'),
            dict(id='macos-universal',family='macos',arch='universal',suffix='macOS-Universal.dmg',proof='universal.json'),
            dict(id='windows-arm64',family='windows',arch='arm64',suffix='Windows-arm64-Setup.exe',proof='arm.json')])
        self.config['platforms']=specs
        (self.root/'native/release.json').write_text(json.dumps(self.config))
        for spec in specs[2:]:
            content=spec['id'].encode();name=spec['suffix'];(self.directory/name).write_bytes(content)
            sha=hashlib.sha256(content).hexdigest()
            proof=copy.deepcopy(self.mac if spec['family']=='macos' else self.win);proof['artifactSha256']=sha
            if spec['arch']=='universal':proof['nativeArchitectures']=['arm64','x64']
            (self.directory/spec['proof']).write_text(json.dumps(proof))
            self.listing['files'].append(dict(platform=spec['id'],file=name,bytes=len(content),sha256=sha))
        self.write()
    def test_five_platform_release_includes_all_proofs(self):
        self.five_platforms();manifest=self.prepare()[2]
        self.assertEqual(manifest['schemaVersion'],2)
        self.assertEqual(len(manifest['files']),5)
        self.assertEqual(len({item['proof'] for item in manifest['files']}),5)
    def test_primary_pair_cannot_hide_missing_new_architecture(self):
        self.five_platforms();self.listing['files'].pop();self.write()
        with self.assertRaises(ValueError):self.prepare()
    def test_universal_requires_both_native_architectures(self):
        self.five_platforms();file=self.directory/'universal.json';proof=json.loads(file.read_text());proof['nativeArchitectures']=['arm64'];file.write_text(json.dumps(proof))
        with self.assertRaises(ValueError):self.prepare()
    def test_stable_cannot_bypass_windows_host(self):
        self.config['gitTag']='v2.0.0'; (self.root/'native/release.json').write_text(json.dumps(self.config))
        self.win['windowsHostApplicationE2E']=False; self.write()
        with self.assertRaises(ValueError): self.prepare(allow_preview=True)

class DeploymentTargets(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec=importlib.util.spec_from_file_location('deployment',Path(__file__).with_name('mac-deployment.py'));cls.module=importlib.util.module_from_spec(spec);spec.loader.exec_module(cls.module)
    def thin(self,major,order='<',modern=True):
        cmd=struct.pack(order+'IIIIII',0x32,24,1,major<<16,15<<16,0) if modern else struct.pack(order+'IIII',0x24,16,major<<16,15<<16)
        return struct.pack(order+'IiiIIIII',0xfeedfacf,0x100000c,0,2,1,len(cmd),0,0)+cmd
    def test_both_endiannesses_and_deployment_commands(self):
        for order in ('<','>'):
            for modern in (False,True):self.assertEqual(self.module.versions(self.thin(12,order,modern)),[(12,0,0)])
    def test_every_fat_slice_is_inspected(self):
        a,b=self.thin(11),self.thin(14);offset=48
        fat=struct.pack('>II',0xcafebabe,2)+struct.pack('>iiIII',0x100000c,0,offset,len(a),0)+struct.pack('>iiIII',0x1000007,0,offset+len(a),len(b),0)+a+b
        self.assertEqual(self.module.versions(fat),[(11,0,0),(14,0,0)])
    def test_newer_dependency_is_blocked_by_bundle_requirement(self):
        with tempfile.TemporaryDirectory() as temp:
            app=Path(temp);(app/'Contents').mkdir();(app/'Contents/Info.plist').write_bytes(plistlib.dumps({'LSMinimumSystemVersion':'12.0'}));(app/'Contents/service').write_bytes(self.thin(14))
            with self.assertRaises(ValueError):self.module.inspect(app)
            (app/'Contents/service').write_bytes(self.thin(11));self.assertTrue(self.module.inspect(app)['passed'])
    def test_truncated_command_cannot_pass(self):
        with self.assertRaises(ValueError):self.module.versions(self.thin(12)[:-1])

if __name__ == '__main__': unittest.main()
