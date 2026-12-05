"""Test release gates using small isolated fixtures, never real installer binaries."""
import copy, hashlib, importlib.util, json, tempfile, unittest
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
    def test_stable_cannot_bypass_windows_host(self):
        self.config['gitTag']='v2.0.0'; (self.root/'native/release.json').write_text(json.dumps(self.config))
        self.win['windowsHostApplicationE2E']=False; self.write()
        with self.assertRaises(ValueError): self.prepare(allow_preview=True)

if __name__ == '__main__': unittest.main()
