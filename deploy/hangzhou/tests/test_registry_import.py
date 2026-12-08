import contextlib,io,importlib.util,pathlib,tempfile,json,hashlib,unittest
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

 def test_absent_config_uses_direct(self):
  with mock.patch.dict(r.os.environ,{'HTTPS_PROXY':'http://unused','no_proxy':'example.org'}):
   [(transport,env,timeout)]=r.registry_transport(self.tuyan)
   self.assertEqual((transport,timeout),('direct',7200))
   self.assertFalse(any(k.lower() in {'http_proxy','https_proxy','all_proxy','no_proxy'} for k in env))

 def test_openacad_uses_direct_only_ignoring_config_and_ambient_proxies(self):
  images={'worker':'ghcr.io/yrjmdqmmx/openacad-hz-worker@sha256:'+'a'*64}
  ambient={'HTTPS_PROXY':'unused','http_proxy':'unused','ALL_PROXY':'unused','no_proxy':'*','PATH':'fixture'}
  with mock.patch.dict(r.os.environ,ambient,clear=True),mock.patch.object(r,'registry_proxy') as proxy:
   self.assertEqual(r.registry_transport(images),[('direct',{'PATH':'fixture'},900)])
   proxy.assert_not_called()

 def test_rejects_invalid_batches_before_any_pull(self):
  worker='ghcr.io/yrjmdqmmx/openacad-hz-worker'
  for images in ({},{'worker':None},{'worker':worker+':latest'},{'worker':worker+'@sha256:abcd'},
                 {**self.tuyan,'worker':worker+'@sha256:'+'a'*64},
                 {'worker':worker.replace('ghcr.io','ghcrXio')+'@sha256:'+'a'*64},
                 {**self.tuyan,'other':'ghcr.io/yrjmdqmmx/unapproved@sha256:'+'b'*64}):
   with self.subTest(images=images),mock.patch.object(r,'pull_image') as pull,mock.patch.object(r,'registry_proxy') as proxy:
    with self.assertRaisesRegex(ValueError,'unapproved registry source'):
     r.import_images(images,'fixture','fixture')
    pull.assert_not_called()
    proxy.assert_not_called()

 def test_valid_proxy_only_overrides_https_and_bypasses_loopback(self):
  url='http://10.77.0.2:3128'
  self.proxy.write_text(json.dumps({'httpsProxy':url}))
  self.proxy.chmod(0o640)
  with self.config_owner(0),mock.patch.dict(r.os.environ,{'ALL_PROXY':'bad','http_proxy':'bad','NO_PROXY':'*'}):
   images={name:'ghcr.io/yrjmdqmmx/tuyan-hz-'+name+'@sha256:'+'a'*64 for name in ('core','gateway','benchmark','plot')}
   (name,env,timeout),direct=r.registry_transport(images)
   self.assertEqual((name,timeout,direct[0],direct[2]),('proxy',r.PROXY_IMAGE_SECONDS,'direct',7200))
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

 def test_invalid_proxy_config_uses_direct_without_disclosing_contents(self):
  self.proxy.write_text('fixture-private')
  with self.config_owner(0),contextlib.redirect_stderr(io.StringIO()) as log:
   self.assertEqual([p[0] for p in r.registry_transport(self.tuyan)],['direct'])
  self.assertIn('configuration unusable',log.getvalue())
  self.assertNotIn('fixture-private',log.getvalue())

 def test_import_reconnects_on_proxy_and_falls_back_only_for_unavailable_proxy(self):
  make_temp=tempfile.TemporaryDirectory
  td=lambda **kwargs:make_temp(dir=self.root)
  for failure,retry,backoff in [(None,None,0),(r.ProxyStalled(),'proxy',0),
                                (r.RetryableProxyTransfer(),'proxy',r.PROXY_BACKOFF_SECONDS),
                                (r.ProxyUnavailable(),'direct',0)]:
   with self.subTest(failure=failure),contextlib.ExitStack() as stack:
    r.CACHE.mkdir(exist_ok=True)
    partial=r.CACHE/'oci-put-blob-old';partial.touch()
    calls=[]
    clock=[0]
    def run(args,image,transport,env,timeout,lock,check):
     self.assertFalse(partial.exists())
     calls.append((transport,timeout,args[-1]))
     if transport!='docker-daemon':
      self.assertIn('--src-tls-verify=true',args)
      auth=pathlib.Path(args[args.index('--src-authfile')+1])
      self.assertEqual(auth.stat().st_mode & 0o777,0o600)
      self.assertEqual(set(json.loads(auth.read_text())['auths']),{'ghcr.io'})
     if len(calls)==1 and failure:
      clock[0]+=240
      raise failure
    def sleep(seconds):clock[0]+=seconds
    stack.enter_context(mock.patch.object(r.time,'sleep',side_effect=sleep))
    stack.enter_context(mock.patch.object(r.time,'monotonic',side_effect=lambda:clock[0]))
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
    expected=[('proxy',2700)]+([(retry,2460-backoff)] if retry else [])+[('docker-daemon',600)]
    self.assertEqual([(name,timeout) for name,timeout,_ in calls],expected)
    if failure:
     self.assertEqual(calls[0][2],calls[1][2])
    self.assertEqual('retrying direct' in log.getvalue(),retry=='direct')
    self.assertNotIn('fixture-token',log.getvalue())

 def test_proxy_retry_and_time_limits_never_try_direct(self):
  for error,seconds,count,expected in [(r.ProxyStalled(),180,5,r.ProxyStalled),
                                       (r.ProxyStalled(),2700,1,TimeoutError),
                                       (r.subprocess.TimeoutExpired('skopeo',2700),2700,1,r.subprocess.TimeoutExpired),
                                       (RuntimeError('registry denied'),1,1,RuntimeError)]:
   with self.subTest(error=error,seconds=seconds):
    clock=[0]
    def fail(*args):
     clock[0]+=seconds
     raise error
    with mock.patch.object(r,'skopeo_copy',side_effect=fail) as copy, \
         mock.patch.object(r.time,'monotonic',side_effect=lambda:clock[0]),contextlib.redirect_stderr(io.StringIO()):
     with self.assertRaises(expected):
      r.pull_image([],'image',[('proxy',{},2700),('direct',{},7200)],2700,None,lambda:None)
    self.assertEqual([call.args[2] for call in copy.call_args_list],['proxy']*count)

 def test_transient_errors_share_attempt_limit_and_deadline_with_stalls(self):
  attempts=[('proxy',{},2700),('direct',{},7200)]
  for deadline,failures,expected_error,message,elapsed in [
    (2700,[r.RetryableProxyTransfer()]*r.PROXY_ATTEMPTS,r.RetryableProxyTransfer,
     'retry limit reached',r.PROXY_BACKOFF_SECONDS*(r.PROXY_ATTEMPTS-1)),
    (2700,[r.ProxyStalled()]*(r.PROXY_ATTEMPTS-1)+[r.RetryableProxyTransfer()],
     r.RetryableProxyTransfer,'retry limit reached',0),
    (2.5,[r.RetryableProxyTransfer()],TimeoutError,'image time limit reached',2.5)]:
   with self.subTest(deadline=deadline,failures=failures):
    clock=[0]
    def sleep(seconds):clock[0]+=seconds
    with mock.patch.object(r.time,'monotonic',side_effect=lambda:clock[0]),mock.patch.object(r.time,'sleep',side_effect=sleep), \
         mock.patch.object(r,'skopeo_copy',side_effect=failures) as copy,contextlib.redirect_stderr(io.StringIO()):
     with self.assertRaisesRegex(expected_error,message):
      r.pull_image([],'image',attempts,deadline,None,lambda:None)
    self.assertEqual([call.args[2] for call in copy.call_args_list],['proxy']*len(failures))
    self.assertEqual(clock[0],elapsed)

 def test_cancellation_interrupts_transient_backoff(self):
  clock=[0]
  def sleep(seconds):clock[0]+=seconds
  def check():
   if clock[0]>=1:raise InterruptedError('cancelled')
  with mock.patch.object(r.time,'monotonic',side_effect=lambda:clock[0]),mock.patch.object(r.time,'sleep',side_effect=sleep), \
       mock.patch.object(r,'skopeo_copy',side_effect=r.RetryableProxyTransfer) as copy,contextlib.redirect_stderr(io.StringIO()):
   with self.assertRaises(InterruptedError):
    r.pull_image([],'image',[('proxy',{},2700),('direct',{},7200)],2700,None,check)
  self.assertEqual(clock[0],1)
  copy.assert_called_once()

 def test_busy_inherited_lock_fails_before_touching_cache(self):
  r.CACHE.mkdir()
  partial=r.CACHE/'oci-put-blob-active';partial.touch()
  with open(r.LOCK,'a') as original:
   r.fcntl.flock(original,r.fcntl.LOCK_EX)
   inherited=r.os.fdopen(r.os.dup(original.fileno()),'a')
  flock=r.fcntl.flock
  def acquire(handle,flags):
   self.assertEqual(flags,r.fcntl.LOCK_EX|r.fcntl.LOCK_NB)
   flock(handle,flags)
  with inherited,mock.patch.object(r.fcntl,'flock',side_effect=acquire),mock.patch.object(r.os,'killpg') as kill:
   with self.assertRaisesRegex(RuntimeError,'lock busy.*fuser.*orphan skopeo'):
    r.import_images(self.tuyan,'fixture','fixture')
   kill.assert_not_called()
   self.assertTrue(partial.is_file())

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

 @contextlib.contextmanager
 def simulated_writer(self,tick,stderr=b''):
  r.CACHE.mkdir(exist_ok=True)
  clock=[0]
  with mock.patch.object(r.subprocess,'Popen') as popen,mock.patch.object(r.os,'set_blocking'),mock.patch.object(r.time,'monotonic',side_effect=lambda:clock[0]), \
       mock.patch.object(r.os,'killpg') as kill,open(r.LOCK,'a') as lock,contextlib.redirect_stderr(io.StringIO()) as output:
   process=popen.return_value.__enter__.return_value
   process.returncode=None
   process.stderr.read.side_effect=io.BytesIO(stderr).read
   def wait(timeout=None):
    if timeout is None:
     self.assertTrue(kill.called)
     return -9
    clock[0]+=timeout
    process.returncode=tick(clock[0])
    if process.returncode is None:raise r.subprocess.TimeoutExpired('skopeo',timeout)
    return process.returncode
   process.wait.side_effect=wait
   def copy(transport='proxy',check=lambda:None,timeout=3600):
    r.skopeo_copy(['fixture-private'],'tuyan-hz-core',transport,{'HTTPS_PROXY':'http://10.77.0.2:3128'},timeout,lock,check)
   yield copy,kill,output
   self.assertTrue(popen.call_args.kwargs['start_new_session'])
   self.assertEqual(popen.call_args.kwargs['pass_fds'],(lock.fileno(),))
   self.assertEqual(popen.call_args.kwargs['stdin'],r.subprocess.PIPE)

 def test_direct_failure_names_image_and_transport_without_subprocess_arguments(self):
  with self.simulated_writer(lambda now:1) as (copy,kill,output):
   with self.assertRaisesRegex(RuntimeError,'tuyan-hz-core via direct .*skopeo exit 1') as caught:
    copy('direct')
   self.assertNotIn('fixture-private',str(caught.exception)+output.getvalue())
   kill.assert_not_called()

 def test_heartbeat_counts_inflight_bytes_and_omits_subprocess_arguments(self):
  with self.simulated_writer(lambda now:0 if now>=65 else None) as (copy,kill,output):
   (r.CACHE/'oci-put-blob-part').write_bytes(b'partial')
   copy('direct')
  self.assertIn('direct running elapsed=60s partialBytes=7',output.getvalue())
  self.assertIn('direct done elapsed=65s',output.getvalue())
  self.assertNotIn('fixture-private',output.getvalue())

 def test_crawl_stalls_but_commit_and_meaningful_growth_reset_the_window(self):
  partial=r.CACHE/'oci-put-blob-part'
  committed=r.CACHE/'blobs/sha256'/('a'*64)
  def tick(now):
   if now==1:
    with partial.open('wb') as f:f.truncate(44*1024**2)
   if now==240:partial.rename(committed)  # Fall from 44 MiB to zero at a stall boundary.
   if now in (300,360,420):
    with partial.open('ab') as f:f.truncate(2*r.STALL_BYTES if now==420 else r.STALL_BYTES//2)
   if now in (480,540,600):
    with partial.open('ab') as f:f.truncate(2*r.STALL_BYTES+(now-420)*17*1024)
  with self.simulated_writer(tick) as (copy,kill,output):
   committed.parent.mkdir(parents=True)
   (committed.parent/('b'*64)).touch()  # Already cached before the attempt.
   with self.assertRaises(r.ProxyStalled):copy()
   kill.assert_called_once()
   self.assertIn('elapsed=240s partialBytes=0 committedBlobs=2 sinceProgress=0s',output.getvalue())
   self.assertIn('elapsed=420s partialBytes=8388608 committedBlobs=2 sinceProgress=0s',output.getvalue())
   self.assertIn('stalled elapsed=600s',output.getvalue())
   self.assertTrue(committed.is_file());self.assertFalse(partial.exists())

 def test_even_progressing_proxy_hits_the_image_deadline(self):
  def grow(now):
   if now%60==0:
    with (r.CACHE/'oci-put-blob-part').open('ab') as f:f.truncate(int(now//60)*r.STALL_BYTES)
  with self.simulated_writer(grow) as (copy,kill,output):
   with self.assertRaises(r.subprocess.TimeoutExpired):copy(timeout=245)
   kill.assert_called_once()
   self.assertIn('timeout elapsed=245s',output.getvalue())

 def test_proxy_failure_classification_uses_only_sanitized_exit_information(self):
  for detail,expected in [
    (b'proxyconnect tcp: dial tcp 10.77.0.2:3128: connect: connection refused',r.ProxyUnavailable),
    (b'dial tcp 10.77.0.2:3128: connect: network is unreachable',r.ProxyUnavailable),
    (b'CONNECT tunnel failed, response 403',r.ProxyUnavailable),
    (b'Received HTTP code 403 from proxy after CONNECT',r.ProxyUnavailable),
    (b'proxyconnect tcp: Forbidden',r.ProxyUnavailable),
    (b'407 Proxy Authentication Required',r.ProxyUnavailable),
    (br'Get \"https://ghcr.io/v2/\": Forbidden"',r.ProxyUnavailable),
    (b'fetching blob: 403 Forbidden',RuntimeError),(b'401 unauthorized',RuntimeError),
    (b'MANIFEST_UNKNOWN: missing manifest',RuntimeError),(b'manifest unknown',RuntimeError),
    (b'denied: insufficient scope',RuntimeError),(b'Digest did not match, expected sha256:abc',RuntimeError),
    (b'digest mismatch',RuntimeError),(b'invalid reference format',RuntimeError),
    (b'writing blob: no space left on device',RuntimeError),
    (b'dial tcp 192.0.2.10:443: connect: connection refused',r.RetryableProxyTransfer),
    (b'reading blob: connection reset by peer',r.RetryableProxyTransfer),
    (b'Get "https://ghcr.io/denied?token=fixture-private": unexpected EOF',r.RetryableProxyTransfer),
    (b'net/http: TLS handshake timeout',r.RetryableProxyTransfer),
    (b'CONNECT tunnel failed, response 502',r.RetryableProxyTransfer),
    (b'registry returned HTTP 503',r.RetryableProxyTransfer),
    (b'unrecognized copy error',r.RetryableProxyTransfer)]:
   with self.subTest(detail=detail),self.simulated_writer(lambda now:1,b'fixture-private '*2000+b'\n'+detail) as (copy,kill,output):
    with self.assertRaises(RuntimeError) as caught:copy()
    self.assertIs(type(caught.exception),expected)
    category={r.ProxyUnavailable:'unavailable',RuntimeError:'permanent',r.RetryableProxyTransfer:'retryable'}[expected]
    self.assertIn('proxy '+category+' elapsed=',output.getvalue())
    self.assertNotIn('fixture-private',str(caught.exception)+output.getvalue())
    self.assertNotIn(detail.decode(),output.getvalue())
    kill.assert_not_called()

 def test_receiver_signals_and_lost_parent_kill_and_reap_before_cleanup(self):
  for sig in (r.signal.SIGHUP,r.signal.SIGTERM,r.signal.SIGINT,None):
   parent=[200]
   partial=r.CACHE/'oci-put-blob-part'
   old=r.signal.getsignal(sig) if sig else None
   def interrupt(now):
    partial.touch()
    if sig:r.signal.raise_signal(sig)
    else:parent[0]=1
   with self.subTest(sig=sig),self.simulated_writer(interrupt) as (copy,kill,output), \
        mock.patch.object(r.os,'getppid',side_effect=lambda:parent[0]):
    with self.assertRaisesRegex(InterruptedError,sig.name if sig else 'parent exited'):
     with r.import_cancellation(200) as check:copy(check=check)
    self.assertEqual(kill.call_args.args[1],r.signal.SIGKILL)
    self.assertFalse(partial.exists())
    if sig:self.assertEqual(r.signal.getsignal(sig),old)

 def test_watchdog_pipe_eof_kills_its_own_private_group(self):
  with mock.patch.object(r.os,'getsid',return_value=r.os.getpid()),mock.patch.object(r.os,'fork',return_value=0), \
       mock.patch.object(r.os,'close') as close,mock.patch.object(r.os,'read',return_value=b'') as read, \
       mock.patch.object(r.os,'killpg',side_effect=SystemExit) as kill:
   with self.assertRaises(SystemExit):r.exec_guarded_skopeo(17,[])
  close.assert_any_call(17)
  read.assert_called_once_with(0,1)
  kill.assert_called_once_with(0,r.signal.SIGKILL)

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
   r.skopeo_copy([str(childlock),str(partial)],'fixture','proxy',dict(r.os.environ,PATH=str(self.root)),1,lock,lambda:None)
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
 def test_cache_requires_both_verified_oci_and_matching_daemon(self):
  tag='a'*64
  config={'architecture':'amd64','os':'linux','config':{'Cmd':['core']},'rootfs':{'diff_ids':['sha256:'+'b'*64]}}
  actual={'Id':'sha256:'+'c'*64,'Architecture':'amd64','Os':'linux','Config':config['config'],'RootFS':{'Layers':config['rootfs']['diff_ids']}}
  def write_blob(value):
   data=json.dumps(value).encode();digest='sha256:'+hashlib.sha256(data).hexdigest()
   path=r.CACHE/'blobs/sha256'/digest[7:];path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(data)
   return digest
  def seed(*_args):
   digest=write_blob(config)
   manifest=write_blob({'config':{'digest':digest}})
   (r.CACHE/'index.json').write_text(json.dumps({'manifests':[{'digest':manifest,'annotations':{'org.opencontainers.image.ref.name':tag}}]}))
   return r.CACHE/'blobs/sha256'/digest[7:]
  make_temp=tempfile.TemporaryDirectory
  for failure in ('none','missing','corrupt','bad-index','wrong-daemon','no-daemon'):
   with self.subTest(failure=failure),contextlib.ExitStack() as stack:
    path=seed()
    if failure=='missing':path.unlink()
    if failure=='corrupt':path.write_text('{}')
    if failure=='bad-index':(r.CACHE/'index.json').write_text('[]')
    current=mock.Mock(stdout=json.dumps([actual]),returncode=0)
    if failure=='wrong-daemon':current.stdout=json.dumps([{**actual,'Config':{}}])
    if failure=='no-daemon':current.returncode=1
    def refresh(*_args):current.stdout=json.dumps([actual]);current.returncode=0
    inspect=stack.enter_context(mock.patch.object(r.subprocess,'run',return_value=current))
    pull=stack.enter_context(mock.patch.object(r,'pull_image',side_effect=seed))
    copy=stack.enter_context(mock.patch.object(r,'skopeo_copy',side_effect=refresh))
    stack.enter_context(mock.patch.object(r.tempfile,'TemporaryDirectory',side_effect=lambda **kw:make_temp(dir=self.root)))
    log=stack.enter_context(contextlib.redirect_stderr(io.StringIO()))
    self.assertEqual(r.import_images(self.tuyan,'fixture','fixture'),{'core':actual['Id']})
    self.assertEqual(pull.call_count,int(failure!='none'))
    self.assertEqual(copy.call_count,int(failure in ('wrong-daemon','no-daemon')))
    self.assertTrue(all(call.args[0]==['docker','image','inspect','ghcr.io/yrjmdqmmx/tuyan-hz-core:hz-import-'+tag] for call in inspect.call_args_list))
    self.assertEqual('cached digest=sha256:'+tag in log.getvalue(),failure=='none')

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
