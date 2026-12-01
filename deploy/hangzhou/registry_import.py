"""Import pinned GHCR images for the Hangzhou release receiver."""
import base64, contextlib, fcntl, hashlib, ipaddress, json, os, pathlib, re, signal, socket, stat, subprocess, sys, tempfile, time
KEYDIR=pathlib.Path('/opt/paperbanana/operations/hangzhou/registry-tunnel')
PROXY_CONFIG=KEYDIR.parent/'registry-proxy.json'
CACHE=pathlib.Path('/var/cache/hangzhou-ci-oci')
LOCK='/run/lock/hangzhou-registry-import.lock'
# Four proxy-enabled images at 45 minutes each leave 30 minutes of the 210-minute
# job for upload and release. Reconnects, direct fallback and Docker share this cap.
PROXY_IMAGE_SECONDS=45*60
PROXY_ATTEMPTS=5  # Initial connection plus four fresh connections.
PROXY_BACKOFF_SECONDS=15
STALL_SECONDS=180
STALL_BYTES=4*1024**2  # About 23 KiB/s over three heartbeats; catches the 17 KiB/s crawl.
HEARTBEAT=60

class ProxyStalled(RuntimeError):pass
class ProxyUnavailable(RuntimeError):pass
class RetryableProxyTransfer(RuntimeError):pass

def cmd(args,**kw):
 p=subprocess.run(args,capture_output=True,**kw)
 if p.returncode:raise RuntimeError('registry import failed: '+args[0])
 return p.stdout

@contextlib.contextmanager
def tunnel():
 with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
 args=['ssh','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','IdentitiesOnly=yes','-o','ExitOnForwardFailure=yes','-o','ConnectTimeout=10','-o','ServerAliveInterval=15','-o','HostKeyAlias=47.243.4.247','-o','UserKnownHostsFile='+str(KEYDIR/'known_hosts'),'-i',str(KEYDIR/'id_ed25519'),'-N','-D','127.0.0.1:'+str(port),'root@10.78.0.1']
 p=subprocess.Popen(args,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:
  for _ in range(150):
   if p.poll() is not None:raise RuntimeError('registry SSH tunnel failed')
   try:
    with socket.create_connection(('127.0.0.1',port),timeout=.2):break
   except OSError:time.sleep(.1)
  else:raise RuntimeError('registry SSH tunnel deadline')
  env=dict(os.environ);env.pop('HTTP_PROXY',None);env.pop('http_proxy',None);env.pop('ALL_PROXY',None);env.pop('all_proxy',None)
  env.update(HTTPS_PROXY='socks5://127.0.0.1:'+str(port),https_proxy='socks5://127.0.0.1:'+str(port),NO_PROXY='localhost,127.0.0.1,::1',no_proxy='localhost,127.0.0.1,::1')
  yield env
 finally:
  p.terminate()
  try:p.wait(timeout=5)
  except subprocess.TimeoutExpired:p.kill();p.wait()

def blob(layout,digest):
 if not re.fullmatch(r'sha256:[a-f0-9]{64}',digest):raise ValueError('invalid OCI digest')
 data=(layout/'blobs/sha256'/digest.split(':')[1]).read_bytes()
 if 'sha256:'+hashlib.sha256(data).hexdigest()!=digest:raise ValueError('OCI blob hash mismatch')
 return json.loads(data)

def config_digest(layout,tag):
 index=json.loads((layout/'index.json').read_text())
 entries=[x for x in index['manifests'] if x.get('annotations',{}).get('org.opencontainers.image.ref.name')==tag]
 if len(entries)!=1:raise ValueError('ambiguous OCI image')
 manifest=blob(layout,entries[0]['digest']);digest=manifest['config']['digest'];config=blob(layout,digest)
 if config['architecture']!='amd64' or config['os']!='linux':raise ValueError('wrong OCI platform')
 return digest

def validate_imported(actual,config):
 # Docker's containerd image store uses a manifest ID; classic storage uses the
 # config ID. Validate every runtime setting and uncompressed layer instead.
 if (not re.fullmatch(r'sha256:[a-f0-9]{64}',actual.get('Id',''))
     or actual.get('Architecture')!=config['architecture'] or actual.get('Os')!=config['os']
     or actual.get('Config')!=config['config']
     or actual.get('RootFS',{}).get('Layers')!=config['rootfs']['diff_ids']):
  raise ValueError('imported image runtime or layer identity mismatch')
 return actual['Id']

def registry_proxy():
 # The operator controls the parent directory. Check the opened inode before reading.
 try:
  fd=os.open(PROXY_CONFIG,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
 except FileNotFoundError:
  return None
 try:
  info=os.fstat(fd)
  if not stat.S_ISREG(info.st_mode) or info.st_uid!=0 or info.st_mode & 0o022 or info.st_size>4096:
   raise ValueError('unsafe registry proxy configuration')
  # Preserve field pairs to reject duplicate keys as well as extra fields.
  fields=json.loads(os.read(fd,4097),object_pairs_hook=tuple)
 finally:
  os.close(fd)
 if not isinstance(fields,tuple) or len(fields)!=1 or fields[0][0]!='httpsProxy':
  raise ValueError('invalid registry proxy configuration')
 url=fields[0][1]
 match=re.fullmatch(r'http://([0-9.]{7,15}):([1-9][0-9]{0,4})',url) if isinstance(url,str) else None
 if not match or int(match[2])>65535:
  raise ValueError('invalid registry proxy endpoint')
 try:
  address=ipaddress.IPv4Address(match[1])
 except ValueError:
  raise ValueError('invalid registry proxy address') from None
 if address not in ipaddress.IPv4Network('10.77.0.0/24'):
  raise ValueError('registry proxy outside WireGuard network')
 return url

@contextlib.contextmanager
def registry_transport(images):
 if images and all(re.fullmatch(r'ghcr.io/yrjmdqmmx/tuyan-hz-(?:core|gateway|benchmark|plot)@sha256:[a-f0-9]{64}',source) for source in images.values()):
  direct={key:value for key,value in os.environ.items() if key.lower() not in {'http_proxy','https_proxy','all_proxy','no_proxy'}}
  attempts=[]
  try:proxy=registry_proxy()
  except (OSError,ValueError,RecursionError):
   print('registry proxy configuration unusable; using direct',file=sys.stderr,flush=True)
   proxy=None
  if proxy:
   env=dict(direct,HTTPS_PROXY=proxy,https_proxy=proxy,NO_PROXY='localhost,127.0.0.1,::1',no_proxy='localhost,127.0.0.1,::1')
   attempts.append(('proxy',env,PROXY_IMAGE_SECONDS))
  attempts.append(('direct',direct,7200))
  yield attempts
 else:
  with tunnel() as env:
   yield [('tunnel',env,900)]

def clean_partial_blobs():
 # Caller holds LOCK. Never traverse a link or remove an unrecognized entry.
 if CACHE.is_symlink() or not CACHE.is_dir():
  raise ValueError('invalid OCI cache root')
 for path in CACHE.glob('oci-put-blob*'):
  if not stat.S_ISREG(path.lstat().st_mode):
   raise ValueError('invalid OCI temporary file')
  path.unlink()

def partial_bytes():
 size=0
 for path in CACHE.glob('oci-put-blob*'):
  try:
   info=path.lstat()
  except FileNotFoundError:
   continue  # Skopeo committed a blob while we sampled it.
  if stat.S_ISREG(info.st_mode):
   size+=info.st_size
 return size

def committed_blobs():
 # The exclusive import lock excludes GC, so the digest count can only grow.
 return sum(1 for path in (CACHE/'blobs/sha256').glob('*') if re.fullmatch('[0-9a-f]{64}',path.name))

def proxy_unavailable(error,proxy):
 endpoint=re.escape(proxy.removeprefix('http://').encode())
 if re.search(rb'\bdial tcp '+endpoint+rb': (?:connect: )?(?:connection refused|(?:network|host) is unreachable|no route to host|i/o timeout)\b',error):
  return True
 if re.search(rb'\bproxy authentication required\b|\b(?:403|407) from proxy after connect\b',error):
  return True
 if re.search(rb'\b(?:proxyconnect tcp|(?:proxy )?connect(?: tunnel)?(?: failed)?)[,: ]+(?:response |http/\d\.\d )?(?:403|407|forbidden)\b',error):
  return True
 # Go net/http exposes Squid's non-200 CONNECT reason as a URL transport error.
 # A registry response instead reports an HTTP status, denial or manifest error.
 return bool(re.search(rb'\b(?:get|head) "https://[^"\s]+": forbidden(?:["\r]|$)',error))

def permanent_copy_error(error):
 # Signed URL paths and query fields are not registry diagnostics.
 error=re.sub(rb'https?://[^\s"]+',b'',error)
 return bool(re.search(
  rb'\b(?:manifest[ _]unknown|unauthorized|denied|forbidden|authentication required|'
  rb'(?:http(?:/\d(?:\.\d)?)?|status(?: code)?)[: ]+(?:401|403)|'
  rb'digest (?:mismatch|did not match|does not match)|does not match (?:the )?expected digest|'
  rb'invalid (?:image )?reference|no space left on device)\b',error))

def exec_guarded_skopeo(lock_fd,args):
 # This fresh, single-threaded session leader execs skopeo: the receiver can
 # still wait for the actual writer. One extra process watches the receiver's
 # private pipe. EOF (even SIGKILL during spawn) kills the whole group,
 # including forked helpers that may have inherited the flock.
 if os.getpid()!=os.getsid(0):raise RuntimeError('registry copy requires a private session')
 if os.fork()==0:
  os.close(lock_fd);os.close(1);os.close(2)
  try:os.read(0,1)
  finally:os.killpg(0,signal.SIGKILL)
 with open(os.devnull,'rb') as null:os.dup2(null.fileno(),0)
 os.execvp('skopeo',['skopeo',*args])

@contextlib.contextmanager
def import_cancellation(parent):
 # Record signals even during Popen and cleanup. Raising asynchronously there
 # can lose the child handle or interrupt the kill/wait sequence.
 caught=None
 def record(signum,frame):
  nonlocal caught
  caught=signal.Signals(signum).name
 def check():
  if caught:raise InterruptedError('registry import interrupted by '+caught)
  if os.getppid()!=parent or parent==1:raise InterruptedError('registry receiver parent exited')
 with contextlib.ExitStack() as stack:
  for sig in (signal.SIGHUP,signal.SIGTERM,signal.SIGINT):
   stack.callback(signal.signal,sig,signal.signal(sig,record))
  check()
  yield check
 check()

def skopeo_copy(args,image,transport,env,timeout,lock,check):
 start=last_progress=time.monotonic()
 next_sample=start+HEARTBEAT
 proxy=transport=='proxy'
 committed=committed_blobs() if proxy else 0
 baseline=partial_bytes() if proxy else 0
 def progress(status,detail=''):
  print(f'registry {image} {transport} {status} elapsed={time.monotonic()-start:.0f}s{detail}',file=sys.stderr,flush=True)
 check()
 progress('start')
 fd=lock.fileno()
 with subprocess.Popen([sys.executable,'-I',__file__,'--guarded-skopeo',str(fd),*args],env=env,
                       start_new_session=True,pass_fds=(fd,),stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,
                       stderr=subprocess.PIPE if proxy else subprocess.DEVNULL,bufsize=0) as process:
  tail=b''
  try:
   if proxy:os.set_blocking(process.stderr.fileno(),False)
   while True:
    check()
    # Drain without waiting on an empty pipe. Read again after exit for bytes
    # flushed with the fatal diagnostic; only its bounded tail stays in memory.
    chunk=process.stderr.read(65536) if proxy else None
    if chunk:tail=(tail+chunk)[-16384:]
    if process.returncode is not None and not chunk:break
    now=time.monotonic()
    remaining=start+timeout-now
    if remaining<=0:
     raise subprocess.TimeoutExpired('skopeo',timeout)
    if now>=next_sample:
     detail=''
     if transport!='docker-daemon':
      size=partial_bytes()
      detail=f' partialBytes={size}'
      if proxy:
       count=committed_blobs()
       if count>committed:
        size=partial_bytes()  # Rebase after the rename, even if it raced our first sample.
       if count>committed or size-baseline>=STALL_BYTES:
        last_progress,baseline=now,size
       committed=count
       detail=f' partialBytes={size} committedBlobs={count} sinceProgress={now-last_progress:.0f}s'
     progress('running',detail)
     if proxy and now-last_progress>=STALL_SECONDS:raise ProxyStalled('proxy copy stalled')
     next_sample=now+HEARTBEAT
    if chunk:continue
    try:process.wait(timeout=min(1,remaining))  # Prompt cancellation, including SSH parent exit.
    except subprocess.TimeoutExpired:continue
    process.stdin.close()  # EOF retires the watchdog after normal exit, too.
  except BaseException as error:
   if process.returncode is None:
    with contextlib.suppress(ProcessLookupError):os.killpg(process.pid,signal.SIGKILL)
   process.wait()
   clean_partial_blobs()
   status='timeout' if isinstance(error,subprocess.TimeoutExpired) else 'interrupted'
   progress('stalled' if isinstance(error,ProxyStalled) else status)
   raise
 code=process.returncode
 if code:
  clean_partial_blobs()
  if proxy:
   # Inspect only the last diagnostic in memory. Log only its category.
   error=tail.lower().replace(b'\\"',b'"').strip().rsplit(b'\n',1)[-1]
   if code>0 and proxy_unavailable(error,env['HTTPS_PROXY']):
    progress('unavailable')
    raise ProxyUnavailable('proxy connection unavailable')
   if permanent_copy_error(error):
    progress('permanent')
    raise RuntimeError('permanent registry copy failure')
   progress('retryable')
   raise RetryableProxyTransfer('retryable proxy transfer failure')
  progress(f'failed(exit={code})')
  raise RuntimeError('registry import failed: skopeo')
 progress('done')

def time_left(deadline):
 remaining=deadline-time.monotonic()
 if remaining<=0:raise TimeoutError('registry image time limit reached')
 return remaining

def pull_image(args,image,attempts,deadline,lock,check):
 for transport,env,timeout in attempts:
  if transport!='proxy':
   return skopeo_copy(args,image,transport,env,min(timeout,time_left(deadline)),lock,check)
  for attempt in range(1,PROXY_ATTEMPTS+1):
   remaining=time_left(deadline)
   print(f'registry {image} proxy attempt={attempt}/{PROXY_ATTEMPTS} imageRemaining={remaining:.0f}s',file=sys.stderr,flush=True)
   try:return skopeo_copy(args,image,transport,env,min(timeout,remaining),lock,check)
   except ProxyStalled:
    if attempt==PROXY_ATTEMPTS:raise ProxyStalled('proxy stall retry limit reached') from None
   except RetryableProxyTransfer:
    if attempt==PROXY_ATTEMPTS:
     raise RetryableProxyTransfer(f'proxy transfer retry limit reached after {attempt} attempts') from None
    retry_at=min(deadline,time.monotonic()+PROXY_BACKOFF_SECONDS)
    while True:
     check()
     delay=retry_at-time.monotonic()
     if delay<=0:break
     time.sleep(min(1,delay))
   except ProxyUnavailable:
    print(f'registry {image} proxy unavailable; retrying direct',file=sys.stderr,flush=True)
    break

def import_images(images,token,username,parent=None):
 CACHE.mkdir(mode=0o700,parents=True,exist_ok=True)
 with import_cancellation(os.getppid() if parent is None else parent) as check,open(LOCK,'a') as lock:
  try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  except BlockingIOError:
   raise RuntimeError(f'registry import lock busy; inspect fuser -v {LOCK} and holder PPID for an active import, retention or orphan skopeo') from None
  with tempfile.TemporaryDirectory(prefix='hz-registry-',dir='/run') as td,registry_transport(images) as attempts:
   auth=pathlib.Path(td)/'auth.json';auth.write_text(json.dumps({'auths':{'ghcr.io':{'auth':base64.b64encode((username+':'+token).encode()).decode()}}}));auth.chmod(0o600)
   out={}
   for name,source in images.items():
    # Preserve the original direct-only and OpenAcad pull + local import limits.
    first,_,seconds=attempts[0]
    deadline=time.monotonic()+seconds+(0 if first=='proxy' else 600)
    if not re.fullmatch(r'ghcr.io/yrjmdqmmx/(?:tuyan-hz-(?:core|gateway|benchmark|plot)|openacad-hz-worker)@sha256:[a-f0-9]{64}',source):raise ValueError('unapproved registry source')
    tag=source.split('@sha256:')[1];local='ghcr.io/yrjmdqmmx/'+source.split('/')[2].split('@')[0]+':hz-import-'+tag
    image=source.split('@')[0].rsplit('/',1)[1]
    clean_partial_blobs()
    args=['--override-arch','amd64','--override-os','linux','copy','--src-tls-verify=true','--src-authfile',str(auth),'docker://'+source,'oci:'+str(CACHE)+':'+tag]
    pull_image(args,image,attempts,deadline,lock,check)
    check()
    expected=config_digest(CACHE,tag)
    found=subprocess.run(['docker','image','inspect',local],capture_output=True,timeout=time_left(deadline))
    if found.returncode:
     skopeo_copy(['copy','oci:'+str(CACHE)+':'+tag,'docker-daemon:'+local],image,'docker-daemon',None,min(600,time_left(deadline)),lock,check)
    actual=json.loads(cmd(['docker','image','inspect',local],timeout=time_left(deadline)))[0]
    out[name]=validate_imported(actual,blob(CACHE,expected))
    time_left(deadline)
   return out

if __name__=='__main__' and sys.argv[1:2]==['--guarded-skopeo']:
 exec_guarded_skopeo(int(sys.argv[2]),sys.argv[3:])
