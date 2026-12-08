import importlib.util
import json
import pathlib
import tarfile
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('web_package', pathlib.Path(__file__).parents[1] / 'package_web.py')
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)


class PackageWebTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = pathlib.Path(tmp.name)
        self.payload = root / 'payload'
        self.archive = root / 'release.tar.gz'
        self.refs = self.payload / 'web/reference-library'
        (self.refs / 'previews').mkdir(parents=True)
        (self.refs / 'previews/one.webp').write_bytes(b'preview')
        (self.refs / 'previews/nested.png').write_bytes(b'nested')
        (self.payload / 'web/index.html').write_text('fixture')
        for name in ('one.png', 'two.png'):
            (self.refs / name).write_bytes(name.encode())
        self.files = package.reference_files(self.refs)
        self.state = {'referenceLibrary': {'sha256': package.manifest_digest(self.files), 'count': 2}}

    def pack(self, state):
        package.package_web(self.payload, self.archive, state, 'a' * 40, {})
        with tarfile.open(self.archive) as bundle:
            names = set(bundle.getnames())
            manifest = json.load(bundle.extractfile('manifest.json'))
            self.assertIn('web/index.html', names)
            self.assertIn('web/reference-library/previews/one.webp', names)
            self.assertIn('web/reference-library/previews/nested.png', names)
            return manifest, names

    def test_old_and_uninitialized_receivers_get_legacy_manifest_and_all_pngs(self):
        for state in ({}, {'referenceLibrary': None}, {'referenceLibrary': {**self.state['referenceLibrary'], 'count': 3}}):
            manifest, names = self.pack(state)
            self.assertEqual(set(manifest), {'sha', 'images'})
            for name in self.files:
                self.assertIn('web/reference-library/' + name, names)

    def test_shared_removes_only_verified_root_originals(self):
        manifest, names = self.pack(self.state)
        self.assertEqual(manifest['referenceLibrary'], {
            'sha256': self.state['referenceLibrary']['sha256'], 'mode': 'shared', 'files': self.files})
        for name in self.files:
            self.assertNotIn('web/reference-library/' + name, names)
        self.assertEqual(package.manifest_digest(dict(reversed(list(self.files.items())))),
                         self.state['referenceLibrary']['sha256'])

    def test_changed_added_removed_or_empty_library_uses_full_package(self):
        for name in ('one.png', 'three.png', 'two.png', 'empty'):
            with self.subTest(name=name):
                for old in self.refs.glob('*.png'):
                    old.unlink()
                for filename in self.files:
                    (self.refs / filename).write_bytes(filename.encode())
                if name == 'two.png':
                    (self.refs / name).unlink()
                elif name == 'empty':
                    for original in self.refs.glob('*.png'):
                        original.unlink()
                else:
                    (self.refs / name).write_bytes(b'changed')
                manifest, names = self.pack(self.state)
                self.assertNotIn('referenceLibrary', manifest)
                for original in self.refs.glob('*.png'):
                    self.assertIn('web/reference-library/' + original.name, names)

    def test_linked_original_is_rejected_even_when_sending_full(self):
        (self.refs / 'other.png').symlink_to(self.refs / 'one.png')
        with self.assertRaisesRegex(ValueError, 'invalid reference original'):
            self.pack({})

    def test_image_artifacts_must_match_filename_and_pinned_repo(self):
        images = {}
        for name in ('plot', 'core', 'gateway', 'benchmark'):
            images[name] = 'ghcr.io/yrjmdqmmx/tuyan-hz-' + name + '@sha256:' + 'a' * 64
            (self.payload / ('image-' + name + '.json')).write_text(json.dumps({name: images[name]}))
        self.assertEqual(package.image_manifest(self.payload), images)
        (self.payload / 'image-plot.json').write_text(json.dumps({'core': images['core']}))
        with self.assertRaises(ValueError):
            package.image_manifest(self.payload)
