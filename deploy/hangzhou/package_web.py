"""Package verified Web assets using the capabilities advertised by the receiver."""
import hashlib
import json
import os
import pathlib
import re
import tarfile


def file_digest(path):
    with path.open('rb') as source:
        digest = hashlib.sha256()
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            digest.update(chunk)
        return digest.hexdigest()


def manifest_digest(files):
    encoded = json.dumps(files, sort_keys=True, separators=(',', ':')).encode('ascii')
    return hashlib.sha256(encoded).hexdigest()


def validate_files(files):
    if not isinstance(files, dict) or len(files) > 30000:
        raise ValueError('invalid reference file list')
    for name, digest in files.items():
        if (not isinstance(name, str) or not name.endswith('.png') or '/' in name or '\\' in name
                or len(os.fsencode(name)) > 255 or any(ord(c) < 32 for c in name)
                or not isinstance(digest, str) or not re.fullmatch('[a-f0-9]{64}', digest)):
            raise ValueError('invalid reference filename or digest')


def reference_files(folder):
    if folder.is_symlink():
        raise ValueError('linked reference directory')
    files = {}
    for path in sorted(folder.glob('*.png')):
        if path.is_symlink() or not path.is_file():
            raise ValueError('invalid reference original')
        files[path.name] = file_digest(path)
    validate_files(files)
    return files


def image_manifest(directory):
    images = {}
    for path in sorted(directory.glob('image-*.json')):
        name = path.stem.removeprefix('image-')
        entry = json.loads(path.read_text())
        if set(entry) != {name} or not re.fullmatch(
                r'ghcr\.io/yrjmdqmmx/tuyan-hz-' + re.escape(name) + r'@sha256:[a-f0-9]{64}', entry[name]):
            raise ValueError('invalid image artifact')
        images.update(entry)
    if set(images) != {'core', 'gateway', 'benchmark', 'plot'}:
        raise ValueError('incomplete image artifacts')
    return images


def package_web(payload, archive, state, sha, images):
    files = reference_files(payload / 'web/reference-library')
    digest = manifest_digest(files)
    advertised = state.get('referenceLibrary')
    shared = bool(files and isinstance(advertised, dict) and advertised.get('sha256') == digest
                  and advertised.get('count') == len(files))
    manifest = {'sha': sha, 'images': images}
    if shared:
        manifest['referenceLibrary'] = {'mode': 'shared', 'sha256': digest, 'files': files}
    (payload / 'manifest.json').write_text(json.dumps(manifest))

    def select(member):
        path = pathlib.PurePosixPath(member.name)
        if shared and path.parent == pathlib.PurePosixPath('web/reference-library') and path.name in files:
            return None
        if not (member.isfile() or member.isdir()):
            raise ValueError('unsupported Web artifact entry')
        return member

    with tarfile.open(archive, 'w:gz', compresslevel=1) as bundle:
        bundle.add(payload / 'manifest.json', arcname='manifest.json')
        bundle.add(payload / 'web', arcname='web', filter=select)
    return manifest


if __name__ == '__main__':
    package_web(pathlib.Path('payload'), pathlib.Path('release.tar.gz'),
                json.loads(pathlib.Path('state.json').read_text()), os.environ['GITHUB_SHA'],
                image_manifest(pathlib.Path('images')))
