import importlib.util,pathlib,unittest,tempfile,tarfile,io,json,contextlib
from unittest import mock
spec=importlib.util.spec_from_file_location('receiver',pathlib.Path(__file__).parents[1]/'ci_receive.py');r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
class ReceiverTests(unittest.TestCase):
 def header(self):return dict(sha='a'*40,run='123',attempt='1',branch=r.BRANCH,repository='yrjmdqmmx/Tuyan',token='fixture',username='fixture',size=20,sha256='b'*64,expected={})
 def test_rejects_wrong_branch_and_repository(self):
  for key,value in [('branch','main'),('repository','attacker/Tuyan'),('size',1024**3+1),('sha','$(id)')]:
   h=self.header();h[key]=value
   with self.assertRaises(ValueError):r.validate_header(h,r.CONFIG['tuyan'])
 def test_valid_header(self):r.validate_header(self.header(),r.CONFIG['tuyan'])
 def test_archive_rejects_traversal_links_and_config(self):
  for name,kind in [('../escape',tarfile.REGTYPE),('/tmp/escape',tarfile.REGTYPE),('web/link',tarfile.SYMTYPE),('web/dev',tarfile.CHRTYPE),('secret.env',tarfile.REGTYPE)]:
   with tempfile.TemporaryDirectory() as td:
    root=pathlib.Path(td);archive=root/'archive.tar.gz';dest=root/'dest';dest.mkdir()
    with tarfile.open(archive,'w:gz') as tf:
     m=tarfile.TarInfo(name);m.type=kind;tf.addfile(m,io.BytesIO(b''))
    with self.assertRaises(ValueError):r.extract(archive,dest)
 def test_archive_requires_web_and_manifest_and_readable_dirs(self):
  with tempfile.TemporaryDirectory() as td:
   root=pathlib.Path(td);archive=root/'archive.tar.gz';dest=root/'dest';dest.mkdir()
   with tarfile.open(archive,'w:gz') as tf:
    for name,data in [('web/index.html',b'<h1>fixture</h1>'),('manifest.json',b'{}')]:
     m=tarfile.TarInfo(name);m.size=len(data);tf.addfile(m,io.BytesIO(data))
   r.extract(archive,dest);self.assertEqual((dest/'web').stat().st_mode&0o777,0o755)
 def test_atomic_switch_preserves_previous_target(self):
  with tempfile.TemporaryDirectory() as td:
   root=pathlib.Path(td);a=root/'a';b=root/'b';a.mkdir();b.mkdir();link=root/'current';link.symlink_to(a)
   r.atomic_link(b,link);self.assertEqual(link.resolve(),b.resolve());self.assertTrue(a.exists())
 def test_failed_deployment_never_runs_retention(self):
  maintenance=mock.Mock();maintenance.LOCKS=['fixture'];maintenance.locks.return_value=contextlib.nullcontext()
  with mock.patch.object(r,'load_retention',return_value=maintenance),mock.patch.object(r,'_deploy',side_effect=RuntimeError('fixture failure')):
   with self.assertRaises(RuntimeError):r.deploy('tuyan',io.BytesIO())
  maintenance.require_space.assert_called_once();maintenance.cleanup.assert_not_called()
 def test_retention_failure_does_not_turn_a_healthy_deployment_into_rollback(self):
  maintenance=r.load_retention()
  with mock.patch.object(r,'load_retention',return_value=maintenance),mock.patch.object(r,'_deploy') as deploy, \
       mock.patch.object(maintenance,'locks',return_value=contextlib.nullcontext()),mock.patch.object(maintenance,'require_space'), \
       mock.patch.object(maintenance,'cleanup') as cleanup:
   for error,message in [(ValueError('unexpected OCI cache entries'),'unexpected OCI cache entries'),
                         (FileNotFoundError(2,'private detail','/outside/fixture-private'),'No such file or directory'),
                         (ValueError('Invalid isoformat string: fixture-private'),'Invalid retention metadata'),
                         (json.JSONDecodeError('fixture-private','{}',1),'Invalid JSON at line 1, column 2')]:
    with self.subTest(error=type(error).__name__),contextlib.redirect_stderr(io.StringIO()) as log:
     cleanup.side_effect=error
     r.deploy('tuyan',io.BytesIO())
     self.assertEqual(json.loads(log.getvalue())['retention'],{'status':'failed','errorType':type(error).__name__,'message':message})
     cleanup.assert_called_with(apply=True,lease_held=True)
   self.assertEqual(deploy.call_count,4)
 def test_preserve_previous_assets_keeps_exactly_one_previous_release_and_skips_symlinks(self):
  with tempfile.TemporaryDirectory() as td:
   root=pathlib.Path(td)
   r1=root/'r1';(r1/'web/assets').mkdir(parents=True)
   (r1/'web/assets/app-v1.js').write_text('v1')
   (r1/'web/assets/shared.js').write_text('old-shared')
   (r1/'web/assets/evil.js').symlink_to('/etc/hosts')
   r2=root/'r2';(r2/'web/assets').mkdir(parents=True)
   (r2/'web/assets/app-v2.js').write_text('v2')
   (r2/'web/assets/shared.js').write_text('new-shared')
   copied2=r.preserve_previous_assets(r1/'web',r2)
   self.assertEqual(copied2,['app-v1.js'])
   self.assertEqual((r2/'web/assets/app-v1.js').read_text(),'v1')
   self.assertEqual((r2/'web/assets/shared.js').read_text(),'new-shared')
   self.assertFalse((r2/'web/assets/evil.js').exists())
   self.assertEqual(json.loads((r2/'own-assets.json').read_text()),['app-v2.js','shared.js'])
   r3=root/'r3';(r3/'web/assets').mkdir(parents=True)
   (r3/'web/assets/app-v3.js').write_text('v3')
   copied3=r.preserve_previous_assets(r2/'web',r3)
   self.assertEqual(copied3,['app-v2.js','shared.js'])
   self.assertFalse((r3/'web/assets/app-v1.js').exists())
 def test_ci_send_requires_valid_ssh_target_env(self):
  send_spec=importlib.util.spec_from_file_location('ci_send',pathlib.Path(__file__).parents[1]/'ci_send.py')
  ci_send=importlib.util.module_from_spec(send_spec);send_spec.loader.exec_module(ci_send)
  with self.assertRaises(SystemExit):ci_send.resolve_target({})
  with self.assertRaises(SystemExit):ci_send.resolve_target({'HANGZHOU_SSH_TARGET':'bad target'})
  self.assertEqual(ci_send.resolve_target({'HANGZHOU_SSH_TARGET':'deploy@example.invalid'}),'deploy@example.invalid')
 def test_tuyansci_nginx_locations_with_add_header_preserve_security_headers(self):
  import re
  conf=(pathlib.Path(__file__).parents[1]/'nginx/tuyansci.cn.conf').read_text()
  required=('Strict-Transport-Security','X-Content-Type-Options','X-Frame-Options','Referrer-Policy','Content-Security-Policy')
  for header in required:self.assertIn(f'add_header {header} ',conf)
  blocks=re.findall(r'location\s+[^{]+\{([^}]*)\}',conf,re.S)
  self.assertGreaterEqual(len(blocks),4)
  checked=0
  for block in blocks:
   if 'add_header ' in block:
    checked+=1
    for header in required:self.assertIn(f'add_header {header} ',block)
  self.assertEqual(checked,5)
  # Keep server-level CSP unset so proxied auth-gateway HTML callbacks (e.g. watcha-mini nonced CSP) are not intersected with script-src 'self'.
  server_prefix=conf.split('location = /api/ecosystem/render',1)[0]
  self.assertNotIn('add_header Content-Security-Policy ',server_prefix)
  for header in required[:-1]:self.assertIn(f'add_header {header} ',server_prefix)
  self.assertIn('location = /ecosystem-preview.html {',conf)
  self.assertIn("frame-src 'self'",conf)
  self.assertIn("frame-ancestors 'self'",conf)
if __name__=='__main__':unittest.main()
