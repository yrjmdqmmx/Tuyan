"""Import pinned GHCR images for the Hangzhou release receiver."""
import base64, contextlib, fcntl, hashlib, ipaddress, json, os, pathlib, re, signal, socket, stat, subprocess, sys, tempfile, time
KEYDIR=pathlib.Path('/opt/paperbanana/operations/hangzhou/registry-tunnel')
PROXY_CONFIG=KEYDIR.parent/'registry-proxy.json'
CACHE=pathlib.Path('/var/cache/hangzhou-ci-oci')
LOCK='/run/lock/hangzhou-registry-import.lock'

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
  proxy=registry_proxy()
  if proxy:
   env=dict(direct,HTTPS_PROXY=proxy,https_proxy=proxy,NO_PROXY='localhost,127.0.0.1,::1',no_proxy='localhost,127.0.0.1,::1')
   attempts.append(('proxy',env,1800))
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

def skopeo_copy(args,image,transport,env,timeout,lock):
 start=time.monotonic()
 def progress(status):
  elapsed=time.monotonic()-start
  size=f' partialBytes={partial_bytes()}' if status=='running' and transport!='docker-daemon' else ''
  print(f'registry {image} {transport} {status} elapsed={elapsed:.0f}s{size}',file=sys.stderr,flush=True)
 progress('start')
 # Inherit the flock so even a killed receiver cannot leave an unlocked writer.
 with subprocess.Popen(['skopeo',*args],env=env,start_new_session=True,pass_fds=(lock.fileno(),),
                       stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL) as process:
  try:
   while True:
    remaining=timeout-(time.monotonic()-start)
    if remaining<=0:
     raise subprocess.TimeoutExpired('skopeo',timeout)
    try:
     code=process.wait(timeout=min(60,remaining))
     break
    except subprocess.TimeoutExpired:
     if time.monotonic()-start>=timeout:
      raise subprocess.TimeoutExpired('skopeo',timeout) from None
     progress('running')
  except BaseException as error:
   with contextlib.suppress(ProcessLookupError):
    os.killpg(process.pid,signal.SIGKILL)
   process.wait()
   clean_partial_blobs()
   progress('timeout' if isinstance(error,subprocess.TimeoutExpired) else 'interrupted')
   raise
 if code:
  clean_partial_blobs()
  progress(f'failed(exit={code})')
  raise RuntimeError('registry import failed: skopeo')
 progress('done')

def import_images(images,token,username):
 CACHE.mkdir(mode=0o700,parents=True,exist_ok=True)
 with open(LOCK,'a') as lock:
  fcntl.flock(lock,fcntl.LOCK_EX)
  with tempfile.TemporaryDirectory(prefix='hz-registry-',dir='/run') as td,registry_transport(images) as attempts:
   auth=pathlib.Path(td)/'auth.json';auth.write_text(json.dumps({'auths':{'ghcr.io':{'auth':base64.b64encode((username+':'+token).encode()).decode()}}}));auth.chmod(0o600)
   out={}
   for name,source in images.items():
    if not re.fullmatch(r'ghcr.io/yrjmdqmmx/(?:tuyan-hz-(?:core|gateway|benchmark|plot)|openacad-hz-worker)@sha256:[a-f0-9]{64}',source):raise ValueError('unapproved registry source')
    tag=source.split('@sha256:')[1];local='ghcr.io/yrjmdqmmx/'+source.split('/')[2].split('@')[0]+':hz-import-'+tag
    image=source.split('@')[0].rsplit('/',1)[1]
    clean_partial_blobs()
    args=['--override-arch','amd64','--override-os','linux','copy','--src-tls-verify=true','--src-authfile',str(auth),'docker://'+source,'oci:'+str(CACHE)+':'+tag]
    for transport,env,timeout in attempts:
     try:
      skopeo_copy(args,image,transport,env,timeout,lock)
      break
     except (RuntimeError,subprocess.TimeoutExpired):
      if transport!='proxy':raise
      print(f'registry {image} proxy failed; retrying direct',file=sys.stderr,flush=True)
    expected=config_digest(CACHE,tag)
    found=subprocess.run(['docker','image','inspect',local],capture_output=True)
    if found.returncode:
     skopeo_copy(['copy','oci:'+str(CACHE)+':'+tag,'docker-daemon:'+local],image,'docker-daemon',None,600,lock)
    actual=json.loads(cmd(['docker','image','inspect',local]))[0]
    out[name]=validate_imported(actual,blob(CACHE,expected))
   return out
