"""Exercise both release layers with real configuration files, symlinks and locks."""
import contextlib
import copy
import importlib.util
import io
import json
import pathlib
import tempfile
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location('receiver', pathlib.Path(__file__).parents[1] / 'ci_receive.py')
receiver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(receiver)
OLD = 'sha256:' + 'a' * 64
NEW = 'sha256:' + 'b' * 64


class TuyanMaintenanceTests(unittest.TestCase):
    def setUp(self):
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        root = pathlib.Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        self.r = receiver.load_release()
        self.c = {**receiver.CONFIG['tuyan'], 'root': str(root), 'web': str(root / 'entry')}
        self.dest = root / 'entry/releases/new'
        self.old = root / 'entry/releases/old/web'
        self.link = root / 'entry/current'
        self.compose = root / 'repo/deploy/hk-single-host'
        self.cn = root / 'ops-releases/icp-domains-20261015'
        self.secrets = root / 'secrets'
        self.marker = root / 'control/maintenance'
        self.sha = 'c' * 40
        for directory in (self.old, self.dest / 'web', self.compose, self.cn,
                          self.secrets, root / 'control', root / 'backups'):
            directory.mkdir(parents=True)
        self.link.symlink_to(self.old)
        self.services = self.r.SERVICES
        self.by_container = {info[0]: k for k, info in self.services.items()}
        self.by_service = {info[1]: k for k, info in self.services.items() if k != 'cn-gateway'}
        (self.compose / '.env').write_text(''.join(f'{info[3]}={OLD}\n' for info in self.services.values() if info[3]))
        (self.cn / 'compose.yaml').write_text(f'    image: {OLD}\n')
        for _, _, envfile, _ in self.services.values():
            if envfile:
                (self.secrets / envfile).write_text('OSS_REGION=fixture\nPAPERBANANA_BENCH_ENABLED=false\n')
        self.live = {k: self.configured(k) for k in self.services}
        self.applied = False
        self.restoring = False
        self.fail_candidate = False
        self.fault = None
        self.probes = []
        self.recreated = []
        self.inspected = []
        for k, v in dict(ROOT=root, COMPOSE=self.compose, CN=self.cn, WEB_CURRENT=self.link,
                         MARKER=self.marker, BACKUPS=root / 'backups', LOCK=root / 'local.lock').items():
            stack.enter_context(mock.patch.object(self.r, k, v))
        stack.enter_context(mock.patch.dict(receiver.CONFIG, tuyan=self.c))
        stack.enter_context(mock.patch.object(receiver, 'load_release', return_value=self.r))
        stack.enter_context(mock.patch.object(receiver, 'inspect', side_effect=self.inspect))
        self.verify = stack.enter_context(mock.patch.object(receiver, 'verify_web'))
        stack.enter_context(mock.patch.object(self.r, 'inspect', side_effect=self.inspect))
        stack.enter_context(mock.patch.object(self.r, 'run', side_effect=self.run_host))
        stack.enter_context(mock.patch.object(self.r.os, 'geteuid', return_value=0))
        stack.enter_context(mock.patch.object(self.r.os, 'chown'))
        stack.enter_context(mock.patch.object(self.r.urllib.request, 'urlopen', side_effect=self.probe))
        stack.enter_context(mock.patch.object(self.r.time, 'sleep'))
        stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
        self.header = {'run': '123', 'attempt': '1', 'sha': self.sha, 'expected': receiver.state('tuyan')}
        self.manifest = {'images': dict.fromkeys(self.c['images'], NEW)}

    def configured(self, name):
        _, _, envfile, imagevar = self.services[name]
        if imagevar:
            image = dict(line.split('=', 1) for line in (self.compose / '.env').read_text().splitlines())[imagevar]
        else:
            image = (self.cn / 'compose.yaml').read_text().split()[-1]
        env = (self.secrets / envfile).read_text().splitlines() if envfile else []
        if name == 'cn-gateway':
            base = (self.secrets / self.services['gateway'][2]).read_text().splitlines()
            combined = dict(v.split('=', 1) for v in base + env)
            env = [key + '=' + value for key, value in combined.items()]
        return {'Image': image, 'Config': {'Env': env}, 'State': {'Health': {'Status': 'healthy'}}}

    def inspect(self, container):
        name = self.by_container[container]
        self.inspected.append(name)
        value = copy.deepcopy(self.live[name])
        if self.fail_candidate and value['Image'] == NEW:
            value['State']['Health']['Status'] = 'unhealthy'
        if self.restoring and name == 'plot':
            if self.fault == 'health':
                value['State']['Health']['Status'] = 'unhealthy'
            elif self.fault == 'runtime':
                value['Config']['Env'].append('OSS_REGION=drift')
            elif self.fault == 'image':
                value['Image'] = NEW
        return value

    def run_host(self, args):
        if args[0] == 'hostname':
            return self.r.HANGZHOU_ADDRESS
        if args[:3] == ['docker', 'image', 'inspect']:
            return json.dumps([{'Id': args[-1]}])
        if args[:2] == ['docker', 'run']:
            return json.dumps({'codeSha': self.sha})
        if args[-3:] == ['config', '--format', 'json']:
            env = dict(v.split('=', 1) for v in self.configured('cn-gateway')['Config']['Env'])
            return json.dumps({'services': {'auth-gateway': {'environment': env}}})
        if 'up' in args:
            name = 'cn-gateway' if 'tuyan-cn-gateway' in args else self.by_service[args[-1]]
            self.recreated.append(name)
            self.live[name] = self.configured(name)
            if self.live[name]['Image'] == NEW:
                self.applied = True
            elif self.applied:
                self.restoring = True
                if self.fault == 'disk' and name == 'cn-gateway':
                    (self.secrets / 'core.env').write_text('MUTATED=1\n')
                if self.fault == 'web' and name == 'cn-gateway':
                    receiver.atomic_link(self.dest / 'web', self.link)
        return 'idle'

    def probe(self, url, timeout):
        self.probes.append((self.restoring, url))
        ok = not (self.restoring and self.fault == 'ready' and ':13006/' in url)
        reply = io.BytesIO(json.dumps({'ok': ok}).encode())
        reply.status = 200
        return reply

    def deploy(self):
        receiver.tuy_deploy(self.c, self.header, self.manifest, self.dest)

    def configure_unchanged_deploy(self):
        self.manifest['images'] = dict.fromkeys(self.c['images'], OLD)
        for name in ('benchmark', 'core'):
            with (self.secrets / self.services[name][2]).open('a') as f:
                f.write('PAPERBANANA_CODE_SHA=' + self.sha + '\n')
            self.live[name] = self.configured(name)
        self.header['expected'] = receiver.state('tuyan')
        self.inspected.clear()

    def test_web_only_checks_every_container_and_both_gateways_without_recreation(self):
        self.configure_unchanged_deploy()
        self.deploy()
        self.assertEqual(self.recreated, [])
        self.assertEqual(set(self.inspected), set(self.services))
        self.assertEqual([url.rsplit(':', 1)[1] for _, url in self.probes], ['13005/ready', '13006/ready'] * 2)
        self.assertEqual(self.link.resolve(), self.dest / 'web')
        self.assertFalse(self.marker.exists())

    def test_single_image_and_shared_compose_env_only_restart_affected_service(self):
        self.configure_unchanged_deploy()
        self.manifest['images']['plot'] = NEW
        self.deploy()
        self.assertEqual(self.recreated, ['plot'])
        self.assertEqual(self.live['plot']['Image'], NEW)
        self.assertEqual(set(self.inspected), set(self.services))

    def test_running_patch_drift_forces_recreation_even_if_file_already_matches(self):
        self.configure_unchanged_deploy()
        self.live['core']['Config']['Env'] = [v for v in self.live['core']['Config']['Env']
                                             if not v.startswith('PAPERBANANA_CODE_SHA=')]
        self.deploy()
        self.assertEqual(self.recreated, ['core'])
        self.assertIn('PAPERBANANA_CODE_SHA=' + self.sha, self.live['core']['Config']['Env'])

    def test_config_only_on_disk_forces_recreation_even_if_running_patch_matches(self):
        self.configure_unchanged_deploy()
        path = self.secrets / 'core.env'
        path.write_text(path.read_text().replace(self.sha, 'e' * 40))
        self.header['expected'] = receiver.state('tuyan')
        self.deploy()
        self.assertEqual(self.recreated, ['core'])
        self.assertIn(self.sha, path.read_text())

    def apply_shared_gateway_patch(self):
        self.r.main({'version': 1, 'id': 'gateway-config-test', 'expected_images': self.header['expected']['images'],
                     'services': {'gateway': {'env': {'GITHUB_OAUTH_ENABLED': 'true'}}}}, apply=True)

    def test_gateway_patch_recreates_both_only_when_inherited(self):
        with mock.patch.object(self.r, 'wait_healthy', wraps=self.r.wait_healthy) as wait:
            self.apply_shared_gateway_patch()
        self.assertEqual(self.recreated, ['gateway', 'cn-gateway'])
        wait.assert_any_call(['gateway', 'cn-gateway'])
        wait.assert_any_call(self.services)

    def test_gateway_patch_preserves_cn_with_effective_override(self):
        with (self.secrets / self.services['cn-gateway'][2]).open('a') as f:
            f.write('GITHUB_OAUTH_ENABLED=false\n')
        self.live['cn-gateway'] = self.configured('cn-gateway')
        self.apply_shared_gateway_patch()
        self.assertEqual(self.recreated, ['gateway'])
        self.assertIn('GITHUB_OAUTH_ENABLED=false', self.live['cn-gateway']['Config']['Env'])

    def test_outer_rollback_recreates_only_affected_service(self):
        self.configure_unchanged_deploy()
        self.manifest['images']['plot'] = NEW
        self.verify.side_effect = RuntimeError('bad revision')
        with self.assertRaisesRegex(RuntimeError, 'bad revision'):
            self.deploy()
        self.assertEqual(self.recreated, ['plot', 'plot'])
        self.assertEqual(receiver.state('tuyan'), self.header['expected'])
        self.assertFalse(self.marker.exists())

    def test_untouched_unhealthy_service_retains_maintenance(self):
        self.configure_unchanged_deploy()
        self.live['plot']['State']['Health']['Status'] = 'unhealthy'
        with self.assertRaisesRegex(RuntimeError, 'health deadline'):
            self.deploy()
        self.assertEqual(self.recreated, [])
        self.assertTrue(self.marker.exists())

    def test_inner_restores_images_but_remains_unhealthy(self):
        self.fail_candidate = True
        self.fault = 'health'
        with self.assertRaisesRegex(RuntimeError, 'health deadline'):
            self.deploy()
        self.verify.assert_not_called()  # inner main never returned
        self.assertTrue(self.restoring)
        self.assertEqual(receiver.state('tuyan')['images'], self.header['expected']['images'])
        self.assertEqual(self.marker.read_text(), 'ci-123-1')

    def test_inner_restores_images_but_second_gateway_is_not_ready(self):
        self.fail_candidate = True
        self.fault = 'ready'
        with self.assertRaisesRegex(RuntimeError, 'gateway readiness'):
            self.deploy()
        self.assertTrue(self.marker.exists())
        # Both the inner rollback and the outer exception path probed both gateways.
        self.assertEqual([url.split(':')[-1] for restoring, url in self.probes if restoring],
                         ['13005/ready', '13006/ready'] * 2)

    def test_inner_healthy_rollback_can_clear_after_outer_recheck(self):
        self.fail_candidate = True
        with self.assertRaisesRegex(RuntimeError, 'health deadline'):
            self.deploy()
        self.assertEqual(receiver.state('tuyan'), self.header['expected'])
        self.assertEqual(self.link.resolve(), self.old)
        self.assertEqual(len(self.probes), 4)
        self.assertFalse(self.marker.exists())

    def test_outer_healthy_rollback_restores_files_images_and_web(self):
        self.verify.side_effect = RuntimeError('bad revision')
        with self.assertRaisesRegex(RuntimeError, 'bad revision'):
            self.deploy()
        self.assertTrue(self.restoring)
        self.assertEqual(receiver.state('tuyan'), self.header['expected'])
        self.assertEqual(sum(restoring for restoring, _ in self.probes), 2)
        self.assertFalse(self.marker.exists())

    def test_healthy_forward_release(self):
        self.deploy()
        self.assertEqual(self.link.resolve(), self.dest / 'web')
        self.assertEqual(receiver.state('tuyan')['images'], dict.fromkeys(self.services, NEW))
        self.assertFalse(self.marker.exists())

    def assert_rollback_keeps_marker(self, fault, message):
        self.verify.side_effect = RuntimeError('bad revision')
        self.fault = fault
        with self.assertRaisesRegex(RuntimeError, message):
            self.deploy()
        self.assertEqual(self.marker.read_text(), 'ci-123-1')

    def test_runtime_drift(self):
        self.assert_rollback_keeps_marker('runtime', 'protected mismatch')

    def test_disk_drift(self):
        self.assert_rollback_keeps_marker('disk', 'configHashes mismatch')

    def test_image_mismatch(self):
        self.assert_rollback_keeps_marker('image', 'images mismatch')

    def test_web_drift(self):
        self.assert_rollback_keeps_marker('web', 'Web target mismatch')

    def test_replaced_owner_during_readiness(self):
        def change_owner(url, timeout):
            response = self.probe(url, timeout)
            if self.link.resolve() != self.old:
                self.marker.write_text('other-release')
            return response
        with mock.patch.object(self.r.urllib.request, 'urlopen', side_effect=change_owner):
            with self.assertRaisesRegex(RuntimeError, 'ownership'):
                self.deploy()
        self.assertEqual(self.marker.read_text(), 'other-release')


class OpenAcadMaintenanceTests(unittest.TestCase):
    def setUp(self):
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        root = pathlib.Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        self.c = {**receiver.CONFIG['openacad'], 'root': str(root), 'web': str(root)}
        self.old, self.dest = root / 'old', root / 'new'
        for directory in (self.old, self.dest, root / 'shared'):
            directory.mkdir()
        self.link = root / 'current'
        self.link.symlink_to(self.old)
        self.marker = root / 'shared/maintenance'
        (self.old / 'compose.yml').write_text('services: {}\n')
        (self.old / 'release.env').write_text(f'OPENACAD_IMAGE={OLD}\nQUEUE=local\n')
        self.runtime = self.old
        self.queue_error = False
        self.unhealthy = False
        stack.enter_context(mock.patch.dict(receiver.CONFIG, openacad=self.c))
        stack.enter_context(mock.patch.object(receiver, 'inspect', side_effect=self.inspect))
        stack.enter_context(mock.patch.object(receiver, 'command', side_effect=self.command))
        self.verify = stack.enter_context(mock.patch.object(receiver, 'verify_web'))
        self.api = stack.enter_context(mock.patch.object(receiver, 'ready', return_value={'status': 'ok'}))
        stack.enter_context(mock.patch.object(receiver.time, 'sleep'))
        self.header = {'run': '123', 'attempt': '1', 'sha': 'c'*40, 'expected': receiver.state('openacad')}

    def inspect(self, container):
        image = OLD if self.runtime == self.old or container == self.c['services']['redis'] else NEW
        config = {'Env': ['QUEUE=local'], 'Labels': {'com.docker.compose.project.working_dir': str(self.runtime)}}
        return {'Config': config, 'Image': image,
                'State': {'Health': {'Status': 'unhealthy' if self.unhealthy else 'healthy'}}}

    def command(self, args):
        if 'exec' in args and self.queue_error:
            raise RuntimeError('drain failed')
        if 'up' in args:
            self.runtime = pathlib.Path(args[args.index('--project-directory') + 1])
        return '0'

    def deploy(self):
        receiver.openacad_deploy(self.c, self.header, {'images': {'worker': NEW}}, self.dest)

    def test_prechange_failure_still_requires_container_health(self):
        self.queue_error = self.unhealthy = True
        with self.assertRaisesRegex(RuntimeError, 'health deadline'):
            self.deploy()
        self.assertTrue(self.marker.exists())

    def test_prechange_failure_still_requires_api_health(self):
        self.queue_error = True
        self.api.return_value = {'status': 'error'}
        with self.assertRaisesRegex(RuntimeError, 'API unhealthy'):
            self.deploy()
        self.assertTrue(self.marker.exists())

    def test_rollback_detects_drift_in_old_release_configuration(self):
        def drift(_c, _header):
            with (self.old / 'release.env').open('a') as f:
                f.write('EXTRA=drift\n')
            raise RuntimeError('bad revision')
        self.verify.side_effect = drift
        with self.assertRaisesRegex(RuntimeError, 'configHashes mismatch'):
            self.deploy()
        self.assertEqual(self.link.resolve(), self.old)
        self.assertEqual(self.marker.read_text(), 'ci-123-1')

    def test_healthy_outer_rollback(self):
        self.verify.side_effect = RuntimeError('bad revision')
        with self.assertRaisesRegex(RuntimeError, 'bad revision'):
            self.deploy()
        self.assertEqual(receiver.state('openacad'), self.header['expected'])
        self.api.assert_called_once()
        self.assertFalse(self.marker.exists())

    def test_healthy_forward_release(self):
        self.deploy()
        self.assertEqual(self.link.resolve(), self.dest)
        self.assertFalse(self.marker.exists())
