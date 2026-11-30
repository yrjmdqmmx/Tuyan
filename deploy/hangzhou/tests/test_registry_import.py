import importlib.util,pathlib,tempfile,json,hashlib,unittest
spec=importlib.util.spec_from_file_location('registry',pathlib.Path(__file__).parents[1]/'registry_import.py');r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
from unittest import mock
class RegistryImportTests(unittest.TestCase):
 def setUp(self):
  directory=tempfile.TemporaryDirectory()
  self.addCleanup(directory.cleanup)
  self.root=pathlib.Path(directory.name)
  self.proxy=self.root/'registry-proxy.json'
  self.patch_constant('PROXY_CONFIG',self.proxy)
  self.patch_constant('LOCK',str(self.root/'import.lock'))
  self.patch_constant('CACHE',self.root/'cache')
  self.tuyan={'core':'ghcr.io/yrjmdqmmx/tuyan-hz-core@sha256:'+'a'*64}

 def patch_constant(self,name,value):
  patch=mock.patch.object(r,name,value)
  patch.start()
  self.addCleanup(patch.stop)

 def config_owner(self,uid):
  # Exercise real open/fstat, type, permissions and reads on non-root test hosts.
  fstat=r.os.fstat
  def metadata(fd):
   info=list(fstat(fd));info[4]=uid
   return r.os.stat_result(info)
  return mock.patch.object(r.os,'fstat',side_effect=metadata)

 def test_absent_config_uses_direct_and_openacad_ignores_proxy_config(self):
  with mock.patch.dict(r.os.environ,{'HTTPS_PROXY':'http://unused','no_proxy':'example.org'}):
   with r.registry_transport(self.tuyan) as attempts:
    [(transport,env,timeout)]=attempts
    self.assertEqual((transport,timeout),('direct',7200))
    self.assertFalse(any(k.lower() in {'http_proxy','https_proxy','all_proxy','no_proxy'} for k in env))
   with mock.patch.object(r,'tunnel',return_value=r.contextlib.nullcontext({'tunnel':'env'})),mock.patch.object(r,'registry_proxy',side_effect=AssertionError):
    with r.registry_transport({'worker':'ghcr.io/yrjmdqmmx/openacad-hz-worker@sha256:'+'a'*64}) as attempts:
     self.assertEqual(attempts,[('tunnel',{'tunnel':'env'},900)])

 def test_valid_proxy_only_overrides_https_and_bypasses_loopback(self):
  url='http://10.77.0.2:3128'
  self.proxy.write_text(json.dumps({'httpsProxy':url}))
  self.proxy.chmod(0o640)
  with self.config_owner(0),mock.patch.dict(r.os.environ,{'ALL_PROXY':'bad','http_proxy':'bad','NO_PROXY':'*'}):
   with r.registry_transport(self.tuyan) as attempts:
    (name,env,timeout),direct=attempts
    self.assertEqual((name,timeout,direct[0],direct[2]),('proxy',1800,'direct',7200))
    self.assertEqual(env['HTTPS_PROXY'],url);self.assertEqual(env['https_proxy'],url)
    self.assertEqual(env['no_proxy'],env['NO_PROXY'])
    self.assertEqual(env['no_proxy'],'localhost,127.0.0.1,::1')
    self.assertNotIn('ALL_PROXY',env);self.assertNotIn('http_proxy',env)

 def test_proxy_rejects_malformed_or_out_of_scope_config(self):
  invalid=['https://10.77.0.2:3128','http://host:3128','http://10.78.0.2:3128','http://user@10.77.0.2:3128',
           'http://10.77.0.2:3128/','http://10.77.0.2:3128?','http://10.77.0.2:3128#frag','http://10.77.0.2',
           'http://10.77.0.2:0','http://10.77.0.2:65536','http://10.77.0.256:1',None]
  configs=[json.dumps({'httpsProxy':url}) for url in invalid]
  configs+=['[]','{','{}','{"httpsProxy":1,"other":2}','{"httpsProxy":"invalid","httpsProxy":"http://10.77.0.2:3128"}']
  with self.config_owner(0):
   for doc in configs:
    with self.subTest(doc=doc):
     self.proxy.write_text(doc);self.proxy.chmod(0o600)
     with self.assertRaises(ValueError):r.registry_proxy()

 def test_proxy_rejects_wrong_owner_insecure_modes_and_links(self):
  self.proxy.write_text('{"httpsProxy":"http://10.77.0.2:3128"}')
  for uid,mode in [(1234,0o600),(0,0o620),(0,0o602)]:
   self.proxy.chmod(mode)
   with self.subTest(uid=uid,mode=mode),self.config_owner(uid),self.assertRaisesRegex(ValueError,'unsafe'):
    r.registry_proxy()
  target=self.proxy.rename(self.root/'target')
  self.proxy.symlink_to(target)
  with self.assertRaises(OSError):r.registry_proxy()
  target.unlink()
  with self.assertRaises(OSError):r.registry_proxy()

 def test_import_retries_only_failed_proxy_pulls_and_reuses_the_same_layout(self):
  import contextlib,io
  make_temp=tempfile.TemporaryDirectory
  td=lambda **kwargs:make_temp(dir=self.root)
  for failure in [None,RuntimeError('copy failed'),r.subprocess.TimeoutExpired('skopeo',1800)]:
   with self.subTest(failure=failure),contextlib.ExitStack() as stack:
    r.CACHE.mkdir(exist_ok=True)
    partial=r.CACHE/'oci-put-blob-old';partial.touch()
    calls=[]
    def run(args,image,transport,env,timeout,lock):
     self.assertFalse(partial.exists())
     calls.append((transport,timeout,args[-1]))
     if transport!='docker-daemon':
      self.assertIn('--src-tls-verify=true',args)
      auth=pathlib.Path(args[args.index('--src-authfile')+1])
      self.assertEqual(auth.stat().st_mode & 0o777,0o600)
      self.assertEqual(set(json.loads(auth.read_text())['auths']),{'ghcr.io'})
     if transport=='proxy' and failure:raise failure
    stack.enter_context(mock.patch.object(r,'registry_proxy',return_value='http://10.77.0.2:3128'))
    stack.enter_context(mock.patch.object(r.tempfile,'TemporaryDirectory',side_effect=td))
    stack.enter_context(mock.patch.object(r,'skopeo_copy',side_effect=run))
    stack.enter_context(mock.patch.object(r,'config_digest',return_value='fixture'))
    stack.enter_context(mock.patch.object(r.subprocess,'run',return_value=mock.Mock(returncode=1)))
    stack.enter_context(mock.patch.object(r,'cmd',return_value=b'[{}]'))
    stack.enter_context(mock.patch.object(r,'blob',return_value={}))
    stack.enter_context(mock.patch.object(r,'validate_imported',return_value='verified'))
    log=stack.enter_context(contextlib.redirect_stderr(io.StringIO()))
    self.assertEqual(r.import_images(self.tuyan,'fixture-token','fixture-user'),{'core':'verified'})
    expected=[('proxy',1800)]+([('direct',7200)] if failure else [])+[('docker-daemon',600)]
    self.assertEqual([(name,timeout) for name,timeout,_ in calls],expected)
    if failure:
     self.assertEqual(calls[0][2],calls[1][2])
     self.assertIn('retrying direct',log.getvalue())
    self.assertNotIn('fixture-token',log.getvalue())

 def test_temp_cleanup_avoids_links_directories_and_nested_blobs(self):
  r.CACHE.mkdir()
  blobdir=r.CACHE/'blobs';blobdir.mkdir()
  nested=blobdir/'oci-put-blob-save';nested.write_text('blob')
  (r.CACHE/'oci-put-blob-1').touch()
  r.clean_partial_blobs()
  self.assertEqual(list(r.CACHE.iterdir()),[blobdir])
  path=r.CACHE/'oci-put-blob-invalid';path.symlink_to(nested)
  with self.assertRaises(ValueError):r.clean_partial_blobs()
  self.assertTrue(path.is_symlink());self.assertEqual(nested.read_text(),'blob')
  path.unlink();path.mkdir()
  with self.assertRaises(ValueError):r.clean_partial_blobs()

 def test_heartbeat_counts_inflight_bytes_and_omits_subprocess_arguments(self):
  import contextlib,io
  r.CACHE.mkdir()
  (r.CACHE/'oci-put-blob-part').write_bytes(b'partial')
  with mock.patch.object(r.subprocess,'Popen') as popen,mock.patch.object(r.time,'monotonic',side_effect=[0,0,0,60,60,60,65]), \
       open(r.LOCK,'a') as lock,contextlib.redirect_stderr(io.StringIO()) as output:
   process=popen.return_value.__enter__.return_value
   process.wait.side_effect=[r.subprocess.TimeoutExpired('skopeo',60),0]
   r.skopeo_copy(['fixture-private'],'tuyan-hz-core','direct',{},120,lock)
  self.assertIn('direct running elapsed=60s partialBytes=7',output.getvalue())
  self.assertIn('direct done elapsed=65s',output.getvalue())
  self.assertNotIn('fixture-private',output.getvalue())

 def test_timeout_kills_writer_and_descendant_before_temp_cleanup(self):
  import sys
  r.CACHE.mkdir()
  fake=self.root/'skopeo'
  # The child keeps its own flock until it dies. A parent-only kill leaves it locked.
  fake.write_text('#!'+sys.executable+chr(10)+"""import fcntl,os,sys,time
if os.fork()==0:
 with open(sys.argv[1],'w') as lock:
  fcntl.flock(lock,fcntl.LOCK_EX)
  open(sys.argv[2],'w').close()
  time.sleep(10)
else:
 time.sleep(10)
""")
  fake.chmod(0o700)
  childlock=self.root/'child.lock';partial=r.CACHE/'oci-put-blob-part'
  with open(r.LOCK,'a') as lock,self.assertRaises(r.subprocess.TimeoutExpired):
   r.skopeo_copy([str(childlock),str(partial)],'fixture','proxy',dict(r.os.environ,PATH=str(self.root)),1,lock)
  self.assertFalse(partial.exists())
  with childlock.open() as handle:
   deadline=r.time.monotonic()+1
   while True:
    try:
     r.fcntl.flock(handle,r.fcntl.LOCK_EX|r.fcntl.LOCK_NB)
     break
    except BlockingIOError:
     if r.time.monotonic()>=deadline:self.fail('descendant survived timeout')
     r.time.sleep(.01)

 def fixture(self,root,arch='amd64'):
  def save(value):
   data=json.dumps(value).encode();digest='sha256:'+hashlib.sha256(data).hexdigest();p=root/'blobs/sha256'/digest.split(':')[1];p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data);return digest
  config=save({'architecture':arch,'os':'linux'});manifest=save({'config':{'digest':config}})
  (root/'index.json').write_text(json.dumps({'manifests':[{'digest':manifest,'annotations':{'org.opencontainers.image.ref.name':'fixture'}}]}));return config
 def test_exact_config_identity(self):
  with tempfile.TemporaryDirectory() as td:
   root=pathlib.Path(td);expected=self.fixture(root);self.assertEqual(r.config_digest(root,'fixture'),expected)
 def test_corrupt_blob_rejected(self):
  with tempfile.TemporaryDirectory() as td:
   root=pathlib.Path(td);digest=self.fixture(root);(root/'blobs/sha256'/digest.split(':')[1]).write_text('{}')
   with self.assertRaisesRegex(ValueError,'hash mismatch'):r.config_digest(root,'fixture')
 def test_wrong_platform_rejected(self):
  with tempfile.TemporaryDirectory() as td:
   root=pathlib.Path(td);self.fixture(root,'arm64')
   with self.assertRaisesRegex(ValueError,'platform'):r.config_digest(root,'fixture')
 def test_missing_tag_and_bad_digest_rejected(self):
  with tempfile.TemporaryDirectory() as td:
   root=pathlib.Path(td);self.fixture(root)
   with self.assertRaises(ValueError):r.config_digest(root,'missing')
   with self.assertRaises(ValueError):r.blob(root,'sha256:../../escape')

 def test_docker_storage_backends_validate_identical_runtime_and_layers(self):
  config={'architecture':'amd64','os':'linux','config':{'Cmd':['/app/server'],'Env':['SAFE=1']},'rootfs':{'diff_ids':['sha256:'+'a'*64]}}
  actual={'Id':'sha256:'+'b'*64,'Architecture':'amd64','Os':'linux','Config':config['config'],'RootFS':{'Layers':config['rootfs']['diff_ids']}}
  self.assertEqual(r.validate_imported(actual,config),actual['Id'])
  for key,value in [('Config',{'Cmd':['wrong']}),('RootFS',{'Layers':[]}),('Architecture','arm64')]:
   with self.assertRaisesRegex(ValueError,'identity'):r.validate_imported({**actual,key:value},config)
