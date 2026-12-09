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
 def prepull_header(self):
  h=self.header()
  for k in ('size','sha256','expected'):del h[k]
  h['images']={name:'ghcr.io/yrjmdqmmx/'+repo+'@sha256:'+'b'*64 for name,repo in r.CONFIG['tuyan']['images'].items()}
  return h

 def test_prepull_proves_ci_source_under_lease_without_deployment_side_effects(self):
  h=self.prepull_header()
  maintenance=mock.Mock(LOCKS=['lease','other']);events=[]
  @contextlib.contextmanager
  def lock(paths,blocking):
   self.assertEqual((paths,blocking),(['lease'],True));events.append('locked')
   yield
   events.append('released')
  maintenance.locks.side_effect=lock
  maintenance.require_space.side_effect=lambda:events.append('space')
  importer=mock.Mock()
  def pull(images,token,username,**kwargs):
   self.assertEqual((images,token,username),(h['images'],h['token'],h['username']))
   self.assertEqual(kwargs['parent'],r.RECEIVER_PARENT)
   self.assertLessEqual(kwargs['batch_deadline'],r.time.monotonic()+180)
   events.append('import');return dict.fromkeys(images,'fixture-id')
  importer.import_images.side_effect=pull
  run={'head_sha':h['sha'],'head_branch':r.BRANCH,'path':'.github/workflows/deploy-hangzhou.yml','event':'push','status':'in_progress'}
  def github(_c,_token,path):
   events.append(path)
   return run if path.startswith('actions/') else {'object':{'sha':h['sha']}}
  with contextlib.ExitStack() as stack:
   stack.enter_context(mock.patch.dict(r.sys.modules,registry_import=importer))
   stack.enter_context(mock.patch.object(r,'github',side_effect=github))
   stack.enter_context(mock.patch.object(r,'load_retention',return_value=maintenance))
   for name in ('state','tuy_deploy','_deploy','load_release','atomic_link','command'):
    stack.enter_context(mock.patch.object(r,name,side_effect=AssertionError(name)))
   log=stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
   r.prepull('tuyan',io.BytesIO(json.dumps(h).encode()+b'\n'))
   self.assertEqual(json.loads(log.getvalue())['prepull'],'ok')
   maintenance.cleanup.assert_not_called()
  ref='git/ref/heads/'+r.BRANCH
  self.assertEqual(events,['actions/runs/123',ref,'locked',ref,'space','import','released'])

 def test_prepull_rejects_invalid_header_project_images_or_run(self):
  h=self.prepull_header()
  run={'head_sha':h['sha'],'head_branch':r.BRANCH,'path':'.github/workflows/deploy-hangzhou.yml','event':'workflow_dispatch','status':'queued'}
  branch={'object':{'sha':h['sha']}}
  def attempt(header,run_info=run,ref=branch,project='tuyan',trailing=b''):
   with mock.patch.object(r,'github',side_effect=[run_info,ref]),mock.patch.object(r,'load_retention') as retention:
    with self.assertRaises(ValueError):r.prepull(project,io.BytesIO(json.dumps(header).encode()+b'\n'+trailing))
    retention.assert_not_called()
  for change in ({'token':''},{'branch':'main'},{'attempt':'0x1'},{'repository':'owner/other'},{'username':'bad\nname'},
                 {'extra':True},{'images':{}},{'images':{**h['images'],'plot':h['images']['gateway']}},
                 {'images':{**h['images'],'plot':h['images']['plot'].replace('ghcr.io','ghcrXio')}}):
   with self.subTest(fields=list(change)):attempt({**h,**change})
  for change in ({'head_sha':'c'*40},{'head_branch':'main'},{'path':'other.yml'},{'event':'pull_request'},{'status':'completed'}):
   with self.subTest(fields=list(change)):attempt(h,{**run,**change})
  attempt(h,ref={'object':{'sha':'c'*40}})
  attempt(h,project='openacad')
  attempt(h,trailing=b'web')

 def test_prepull_rechecks_branch_after_wait_and_respects_space_check(self):
  h=self.prepull_header()
  branch={'object':{'sha':h['sha']}}
  run={'head_sha':h['sha'],'head_branch':r.BRANCH,'path':'.github/workflows/deploy-hangzhou.yml','event':'workflow_dispatch','status':'queued'}
  for superseded in (True,False):
   maintenance=mock.Mock(LOCKS=['lease']);maintenance.locks.return_value=contextlib.nullcontext()
   maintenance.require_space.side_effect=ValueError('insufficient space')
   importer=mock.Mock()
   final={'object':{'sha':'b'*40}} if superseded else branch
   with mock.patch.object(r,'github',side_effect=[run,branch,final]),mock.patch.object(r,'load_retention',return_value=maintenance),mock.patch.dict(r.sys.modules,registry_import=importer):
    with self.assertRaisesRegex(ValueError,'superseded' if superseded else 'space'):
     r.prepull('tuyan',io.BytesIO(json.dumps(h).encode()+b'\n'))
   self.assertEqual(maintenance.require_space.call_count,int(not superseded))
   importer.import_images.assert_not_called()

 def test_sender_prepull_uses_only_pinned_manifest_and_header_stream(self):
  spec=importlib.util.spec_from_file_location('sender',pathlib.Path(r.__file__).with_name('ci_send.py'))
  sender=importlib.util.module_from_spec(spec);spec.loader.exec_module(sender)
  h=self.prepull_header()
  env={name:h[key] for name,key in [('GITHUB_SHA','sha'),('GITHUB_RUN_ID','run'),('GITHUB_RUN_ATTEMPT','attempt'),('GITHUB_REF_NAME','branch'),('GITHUB_REPOSITORY','repository'),('GH_TOKEN','token'),('GITHUB_ACTOR','username')]}
  with mock.patch.dict(sender.os.environ,{**env,'HANGZHOU_SSH_TARGET':'ci@fixture'}),mock.patch.object(r.sys,'argv',['ci_send.py','--prepull']),mock.patch.dict(r.sys.modules,package_web=r.web_package),mock.patch.object(r.web_package,'image_manifest',return_value=h['images']),mock.patch.object(sender.subprocess,'run') as send:
   sender.main()
  args,kwargs=send.call_args
  self.assertEqual(args[0][-2:],['ci@fixture','prepull'])
  self.assertEqual(json.loads(kwargs['input']),h)
  self.assertTrue(kwargs['check'])

 def test_reference_cache_links_only_validated_originals_and_replaces_generations(self):
  with tempfile.TemporaryDirectory() as td:
   root=pathlib.Path(td)
   full=root/'releases/full/web/reference-library';full.mkdir(parents=True)
   (full/'previews').mkdir();(full/'previews/a.webp').write_bytes(b'preview')
   original=full/'a.png';original.write_bytes(b'first');original.chmod(0o644)
   self.assertIsNone(r.reference_state(root))
   r.prepare_references(root,full,{}, {})
   self.assertIsNone(r.reference_state(root))
   r.seed_references(root,full)
   cache=root/'shared/reference-library'
   self.assertEqual({p.name for p in cache.iterdir()},{'manifest.json','a.png'})
   state={'referenceLibrary':r.reference_state(root)}
   ref={'mode':'shared','files':{'a.png':r.sha(original)},'sha256':state['referenceLibrary']['sha256']}
   shared=root/'releases/shared/web/reference-library'
   r.prepare_references(root,shared,{'referenceLibrary':ref},state)
   self.assertTrue((shared/'a.png').samefile(cache/'a.png'))
   self.assertEqual((shared/'a.png').stat().st_mode & 0o777,0o644)
   copied=root/'releases/copy/web/reference-library'
   with mock.patch.object(r.os,'link',side_effect=OSError(r.errno.EXDEV,'cross-device')):
    r.prepare_references(root,copied,{'referenceLibrary':ref},state)
   self.assertFalse((copied/'a.png').samefile(cache/'a.png'))
   self.assertEqual(r.sha(copied/'a.png'),r.sha(original))
   changed=root/'releases/changed/web/reference-library';changed.mkdir(parents=True)
   (changed/'b.png').write_bytes(b'next');(changed/'b.png').chmod(0o644)
   r.prepare_references(root,changed,{},state)
   self.assertEqual(r.reference_state(root),state['referenceLibrary'])
   r.seed_references(root,changed)
   self.assertEqual({p.name for p in cache.iterdir()},{'manifest.json','b.png'})
   self.assertEqual((shared/'a.png').read_bytes(),b'first')
   self.assertNotEqual(r.reference_state(root),state['referenceLibrary'])
   with self.assertRaisesRegex(ValueError,'outside approved directory'):
    r.load_retention().assert_deletable_release(cache,{'tuyan':root},[])

 def test_shared_manifest_and_cache_tampering_fail_before_web_switch(self):
  with tempfile.TemporaryDirectory() as td:
   root=pathlib.Path(td);full=root/'full';full.mkdir()
   original=full/'a.png';original.write_bytes(b'expected');original.chmod(0o644)
   r.seed_references(root,full)
   expected={'referenceLibrary':r.reference_state(root)}
   ref={'mode':'shared','files':{'a.png':r.sha(original)},'sha256':expected['referenceLibrary']['sha256']}
   dest=root/'candidate'
   def reject(manifest):
    with self.assertRaises(ValueError):r.prepare_references(root,dest,{'referenceLibrary':manifest},expected)
    self.assertFalse(dest.exists())
   for change in ({'mode':'other'},{'extra':True},{'sha256':'b'*64},{'files':{'../a.png':r.sha(original)}},{'files':{}}):
    reject({**ref,**change})
   cache=root/'shared/reference-library/a.png'
   cache.write_bytes(b'tampered');reject(ref)
   self.assertIsNone(r.reference_state(root))
   cache.unlink();reject(ref)
   cache.symlink_to(original);reject(ref)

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
  self.assertEqual(checked,7)
  # Keep server-level CSP unset so proxied auth-gateway HTML callbacks (e.g. watcha-mini nonced CSP) are not intersected with script-src 'self'.
  server_prefix=conf.split('location = /api/ecosystem/render',1)[0]
  self.assertNotIn('add_header Content-Security-Policy ',server_prefix)
  for header in required[:-1]:self.assertIn(f'add_header {header} ',server_prefix)
  self.assertIn('location = /ecosystem-preview.html {',conf)
  self.assertIn("frame-src 'self'",conf)
  self.assertIn("frame-ancestors 'self'",conf)
 def test_tuyansci_public_asset_cache_and_gateway_keepalive(self):
  import re
  conf=(pathlib.Path(__file__).parents[1]/'nginx/tuyansci.cn.conf').read_text()
  self.assertRegex(conf,r'upstream tuyan_gateway\s*\{\s*server 127\.0\.0\.1:13006;\s*keepalive 32;')
  for location in ['^~ /api/', '= /paperbanana-api', '= /health', '= /ready', '= /mcp', '= /api/ecosystem/render']:
   block=conf.split(f'location {location} {{',1)[1].split('}',1)[0]
   for directive in ['proxy_pass http://tuyan_gateway;', 'proxy_http_version 1.1;', 'proxy_set_header Connection "";']:
    self.assertIn(directive,block)
  rule,block=re.search(r'location ~ (\^/\([^ ]+\)/) \{([^}]+)',conf).groups()
  for prefix in ['reference-library','figure-type-previews','journal-covers','journal-library','brand']:
   self.assertRegex('/'+prefix+'/sample',rule)
  logo=conf.split('location = /logo.svg {',1)[1].split('}',1)[0]
  for asset in [block,logo]:
   self.assertIn('public, max-age=86400',asset)
   self.assertIn('try_files $uri =404;',asset)
   self.assertIn('add_header Content-Security-Policy ',asset)
  self.assertIn('gzip_static on;',conf)
  self.assertIn('ssl_session_cache shared:tuyan_tls:10m;',conf)
  self.assertIn('ssl_session_timeout 1d;',conf)
  self.assertEqual(conf.count('listen 443 ssl http2;'),2)
if __name__=='__main__':unittest.main()
