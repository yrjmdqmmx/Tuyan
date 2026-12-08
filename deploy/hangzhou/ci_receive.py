#!/usr/bin/env python3
"""Forced-command CI receiver. Installed by an operator; never replaced by a bundle."""
import contextlib, errno, fcntl, hashlib, importlib.util, json, os, pathlib, re, shutil, signal, subprocess, sys, tarfile, tempfile, time, urllib.request
BRANCH='codex/hangzhou-production'
# Capture the SSH parent before preflight/upload, while its identity is still known.
RECEIVER_PARENT=os.getppid()
CONFIG={
 'tuyan': {'repo':'yrjmdqmmx/Tuyan','root':'/opt/paperbanana','web':'/opt/tuyan-entry','services':{'core':'paperbanana-hk-paperbanana-api-1','gateway':'paperbanana-hk-auth-gateway-1','cn-gateway':'tuyan-cn-gateway-auth-gateway-1','benchmark':'paperbanana-hk-benchmark-worker-1','plot':'paperbanana-hk-plot-worker-1'},'images':{'core':'tuyan-hz-core','gateway':'tuyan-hz-gateway','benchmark':'tuyan-hz-benchmark','plot':'tuyan-hz-plot'},'url':'https://tuyansci.cn'},
 'openacad': {'repo':'yrjmdqmmx/OpenAcad','root':'/opt/openacad','web':'/opt/openacad','services':{'api':'openacad-api-1','worker-one':'openacad-worker-one-1','worker-two':'openacad-worker-two-1','redis':'openacad-redis-1'},'images':{'worker':'openacad-hz-worker'},'url':'https://openacad.xyz'},
}
def load_sibling(name):
 p=pathlib.Path(__file__).with_name(name+'.py')
 spec=importlib.util.spec_from_file_location('hz_'+name,p)
 module=importlib.util.module_from_spec(spec)
 spec.loader.exec_module(module)
 return module

web_package=load_sibling('package_web')

def command(args,**kwargs):
 p=subprocess.run(args,capture_output=True,**kwargs)
 if p.returncode: raise RuntimeError('command failed: '+args[0])
 return p.stdout.decode()
def inspect(name):return json.loads(command(['docker','inspect',name]))[0]
def sha(path):
 h=hashlib.sha256()
 with pathlib.Path(path).open('rb') as f:
  for b in iter(lambda:f.read(4*1024*1024),b''):h.update(b)
 return h.hexdigest()
def state(project, *, protected_keys=None):
 c=CONFIG[project];root=pathlib.Path(c['root']);configs=[]
 containers={k:inspect(v) for k,v in c['services'].items()}
 if project=='tuyan':
  configs=list((root/'secrets').glob('*.env'))+[root/'repo/deploy/hk-single-host/.env',root/'ops-releases/icp-domains-20261015/compose.yaml']
 else:
  current=pathlib.Path(containers['api']['Config']['Labels']['com.docker.compose.project.working_dir']);configs=[current/'compose.yml',current/'release.env']
 result={'images':{k:v['Image'] for k,v in containers.items()},'configHashes':{str(p):sha(p) for p in configs},'web':str((pathlib.Path(c['web'])/'current').resolve()),'runtime':str(current) if project=='openacad' else None}
 if project=='tuyan':result['referenceLibrary']=reference_state(pathlib.Path(c['web']))
 if protected_keys is not None:
  result['protected'] = {}
  for name, container in containers.items():
   env = dict(entry.split('=', 1) for entry in container['Config']['Env'])
   result['protected'][name] = {k: v for k, v in env.items() if protected_keys(k)}
 return result
def github(c,token,path):
 req=urllib.request.Request('https://api.github.com/repos/'+c['repo']+'/'+path,headers={'Authorization':'Bearer '+token,'Accept':'application/vnd.github+json','User-Agent':'hangzhou-deploy'})
 with urllib.request.urlopen(req,timeout=30) as r:return json.load(r)
def validate_images(images,c):
 if not isinstance(images,dict) or set(images)!=set(c['images']):raise ValueError('unexpected image set')
 for name,repo in c['images'].items():
  if not isinstance(images[name],str) or not re.fullmatch(re.escape('ghcr.io/yrjmdqmmx/'+repo)+r'@sha256:[a-f0-9]{64}',images[name]):
   raise ValueError('unapproved image')

def validate_header(h,c,*,prepull=False):
 common={'sha','run','attempt','branch','repository','token','username'}
 if not isinstance(h,dict) or set(h)!=common|({'images'} if prepull else {'size','sha256','expected'}):
  raise ValueError('unexpected header')
 if h['branch']!=BRANCH or h['repository']!=c['repo']:raise ValueError('wrong repository or branch')
 patterns={'sha':'[a-f0-9]{40}','run':'[0-9]{1,14}','attempt':'[0-9]{1,3}',
           'token':r'[!-~]{1,16384}','username':r'[a-zA-Z0-9_.\[\]-]{1,100}'}
 if any(not isinstance(h[k],str) or not re.fullmatch(pattern,h[k]) for k,pattern in patterns.items()):
  raise ValueError('invalid provenance or credentials')
 if prepull:
  validate_images(h['images'],c)
 elif type(h['size']) is not int or not 1<=h['size']<=1024**3 or not isinstance(h['sha256'],str) or not re.fullmatch('[a-f0-9]{64}',h['sha256']) or not isinstance(h['expected'],dict):
  raise ValueError('invalid payload size, digest or expectation')

def verify_branch(c,h):
 branch=github(c,h['token'],'git/ref/heads/'+BRANCH)
 if branch['object']['sha']!=h['sha']:raise ValueError('superseded source commit')

def read_header(stream,c,*,prepull=False):
 line=stream.readline(32769)
 if len(line)>32768:raise ValueError('header too large')
 h=json.loads(line)
 validate_header(h,c,prepull=prepull)
 run=github(c,h['token'],'actions/runs/'+h['run'])
 if run['head_sha']!=h['sha'] or run['head_branch']!=BRANCH or run['path']!='.github/workflows/deploy-hangzhou.yml' or run['event'] not in ['push','workflow_dispatch'] or run['status'] not in ['in_progress','queued']:
  raise ValueError('untrusted CI run')
 verify_branch(c,h)
 return h

def extract(archive,dest):
 total=0;seen=set()
 with tarfile.open(archive,'r:gz') as tf:
  for m in tf:
   p=pathlib.PurePosixPath(m.name)
   if m.name in seen or p.is_absolute() or '..' in p.parts or not p.parts or p.parts[0] not in {'web','manifest.json'} or not(m.isdir() or m.isfile()):raise ValueError('unsafe release archive')
   seen.add(m.name);total+=m.size
   if len(seen)>30000 or total>2*1024**3:raise ValueError('release archive too large')
   target=dest/p
   if m.isdir():target.mkdir(parents=True,exist_ok=True,mode=0o755)
   else:
    target.parent.mkdir(parents=True,exist_ok=True,mode=0o755)
    with tf.extractfile(m) as src,target.open('xb') as out:shutil.copyfileobj(src,out)
    target.chmod(0o644)
 for folder in [dest,*dest.rglob('*')]:
  if folder.is_dir():folder.chmod(0o755)
 if not (dest/'web/index.html').is_file() or not (dest/'manifest.json').is_file():raise ValueError('incomplete release')
def atomic_link(target,link):
 tmp=link.with_name(link.name+'.ci-new');tmp.unlink(missing_ok=True);tmp.symlink_to(target);os.replace(tmp,link)
def ready(url):
 with urllib.request.urlopen(url,timeout=30) as r:
  if r.status!=200:raise RuntimeError('public readiness failed')
  return json.load(r)
def reference_generation(entry):
    shared = entry / 'shared'
    pointer = shared / 'reference-library'
    if shared.is_symlink():
        raise ValueError('linked shared root')
    if not pointer.is_symlink():
        if pointer.exists() and (not pointer.is_dir() or any(pointer.iterdir())):
            raise ValueError('unexpected reference cache layout')
        return None
    name = os.readlink(pointer)
    if not re.fullmatch(r'\.reference-library-[a-z0-9_]+', name):
        raise ValueError('invalid reference generation')
    folder = shared / name
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError('invalid reference generation directory')
    return folder


def reference_state(entry):
    folder = reference_generation(entry)
    if folder is None:
        return None
    try:
        manifest = folder / 'manifest.json'
        if manifest.is_symlink() or not manifest.is_file():
            return None
        files = json.loads(manifest.read_text())
        if not files or web_package.reference_files(folder) != files:
            return None
    except (ValueError, OSError):
        return None
    return {'sha256': web_package.manifest_digest(files), 'count': len(files)}


def link_original(source, target):
    if source.is_symlink() or not source.is_file() or source.stat().st_mode & 0o777 != 0o644:
        raise ValueError('unsafe reference original')
    if target.exists() or target.is_symlink():
        raise ValueError('reference original already present')
    try:
        os.link(source, target)
    except OSError as error:
        if error.errno != errno.EXDEV:
            raise
        shutil.copy2(source, target)


def seed_references(entry, originals):
    files = web_package.reference_files(originals)
    old = reference_generation(entry)
    if not files and old is None:
        return
    shared = entry / 'shared'
    shared.mkdir(mode=0o755, exist_ok=True)
    stage = pathlib.Path(tempfile.mkdtemp(dir=shared, prefix='.reference-library-'))
    pointer = shared / 'reference-library'
    # Staging and pointer replacement share a filesystem. Previous releases keep their inodes.
    temporary = stage.with_name(stage.name + '.link')
    try:
        for name in files:
            link_original(originals / name, stage / name)
        manifest = stage / 'manifest.json'
        manifest.write_text(json.dumps(files, sort_keys=True))
        manifest.chmod(0o644)
        stage.chmod(0o755)
        temporary.symlink_to(stage.name)
        if pointer.is_dir() and not pointer.is_symlink():
            pointer.rmdir()  # An empty operator-prepared directory has no advertised generation.
        os.replace(temporary, pointer)
    finally:
        temporary.unlink(missing_ok=True)
        if not pointer.is_symlink() or os.readlink(pointer) != stage.name:
            shutil.rmtree(stage)
    if old is not None:
        shutil.rmtree(old)


def prepare_references(entry, originals, manifest, expected):
    if 'referenceLibrary' not in manifest:
        return
    ref = manifest['referenceLibrary']
    if not isinstance(ref, dict) or set(ref) != {'mode', 'sha256', 'files'} or ref['mode'] != 'shared':
        raise ValueError('invalid shared reference manifest')
    files = ref['files']
    web_package.validate_files(files)
    digest = web_package.manifest_digest(files)
    if not files or ref['sha256'] != digest or expected.get('referenceLibrary') != {'sha256': digest, 'count': len(files)}:
        raise ValueError('shared reference manifest mismatch')
    folder = reference_generation(entry)
    if folder is None or web_package.reference_files(folder) != files:
        raise ValueError('shared reference integrity mismatch')
    if originals.is_symlink() or any(originals.glob('*.png')):
        raise ValueError('unexpected originals in shared release')
    originals.mkdir(mode=0o755, parents=True, exist_ok=True)
    originals.chmod(0o755)
    for name in files:
        link_original(folder / name, originals / name)


def preserve_previous_assets(previous_web,dest):
 """Carry forward only the immediately preceding release's own hashed assets to prevent 404s on open tabs."""
 target_assets=dest/'web'/'assets'
 if not target_assets.is_dir() or target_assets.is_symlink():return []
 own=sorted(p.name for p in target_assets.iterdir() if p.is_file() and not p.is_symlink() and re.fullmatch(r'[A-Za-z0-9._-]+',p.name))
 manifest=dest/'own-assets.json';manifest.write_text(json.dumps(own)+'\n');manifest.chmod(0o644)
 prev_assets=previous_web/'assets'
 if not prev_assets.is_dir() or prev_assets.is_symlink():return []
 prev_manifest=previous_web.parent/'own-assets.json'
 if prev_manifest.is_file() and not prev_manifest.is_symlink():
  try:
   raw=json.loads(prev_manifest.read_text())
   candidates=[n for n in raw if isinstance(n,str) and re.fullmatch(r'[A-Za-z0-9._-]+',n)] if isinstance(raw,list) else []
  except Exception:candidates=[]
 else:
  candidates=sorted(p.name for p in prev_assets.iterdir() if p.is_file() and not p.is_symlink() and re.fullmatch(r'[A-Za-z0-9._-]+',p.name))
 copied=[];total_bytes=0;max_files=256;max_bytes=64*1024*1024
 for name in candidates:
  if len(copied)>=max_files:break
  src=prev_assets/name;dst=target_assets/name
  if dst.exists() or dst.is_symlink() or src.is_symlink() or not src.is_file():continue
  size=src.stat().st_size
  if total_bytes+size>max_bytes:continue
  shutil.copy2(src,dst);dst.chmod(0o644);copied.append(name);total_bytes+=size
 return copied

def verify_web(c,h):
 b=ready(c['url']+'/version.json?release='+h['sha'])
 if b.get('revision')!=h['sha']:raise RuntimeError('web revision mismatch')
def load_release():
 return load_sibling('release')
@contextlib.contextmanager
def registry(token,username):
 with tempfile.TemporaryDirectory(prefix='hz-registry-',dir='/run') as tmp:
  command(['docker','--config',tmp,'login','ghcr.io','--username',username,'--password-stdin'],input=token.encode())
  yield tmp

def tuy_deploy(c,h,m,dest):
 r=load_release();ident='ci-'+h['run']+'-'+h['attempt'];marker=r.MARKER;previous=pathlib.Path(h['expected']['web']);web_link=pathlib.Path(c['web'])/'current'
 if marker.exists():raise RuntimeError('existing maintenance')
 changes={k:{'image':v} for k,v in m['images'].items()};changes['cn-gateway']={'image':m['images']['gateway']}
 for k in ['core','benchmark']:changes[k]['env']={'PAPERBANANA_CODE_SHA':h['sha']}
 manifest={'version':1,'id':ident,'expected_images':h['expected']['images'],'services':changes}
 def read_state():
  return state('tuyan', protected_keys=r.protected_key)
 baseline = {**h['expected'], 'protected': read_state()['protected']}
 def finish(expected, target):
  r.finish_maintenance(marker, ident, web_link, target, expected, read_state, r.check_gateways)

 target = dest/'web'
 backend_applied = False
 try:
  planned_hashes = r.main(manifest, apply=True, keep=True)
  backend_applied = True
  with open(r.LOCK, 'a') as lock:
   fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
   r.require_owner(marker, ident)
   atomic_link(target, web_link)
   verify_web(c, h)
   candidate = {**baseline, 'images': {k: v['image'] for k, v in changes.items()},
                'configHashes': {**baseline['configHashes'], **planned_hashes}}
   finish(candidate, target)
 except BaseException:
  if not marker.exists():
   raise
  with open(r.LOCK, 'a') as lock:
   fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
   r.require_owner(marker, ident)
   if backend_applied:
    atomic_link(previous, web_link)
    backup=r.BACKUPS/('hangzhou-'+ident);restore=json.loads((backup/'restore-map.json').read_text())
    for path,n in restore.items():shutil.copy2(backup/n,path)
    receipt=json.loads((backup/'receipt.json').read_text())
    for name in receipt.get('restartTargets',['plot','core','benchmark','gateway','cn-gateway']):
     r.run(r.compose(name)+['up','-d','--no-deps','--force-recreate',r.SERVICES[name][1]])
   # The inner releaser may have restored every image before failing readiness.
   # Re-prove the baseline even when r.main raised and no outer restore was needed.
   finish(baseline, previous)
  raise

def openacad_deploy(c,h,m,dest):
 root=pathlib.Path(c['root']);old_web=pathlib.Path(h['expected']['web']);old=pathlib.Path(h['expected']['runtime'])
 shutil.copy2(old/'compose.yml',dest/'compose.yml')
 text=(old/'release.env').read_text();new,n=re.subn(r'(?m)^OPENACAD_IMAGE=.*$', 'OPENACAD_IMAGE='+m['images']['worker'],text)
 if n!=1:raise ValueError('unexpected OpenAcad environment')
 (dest/'release.env').write_text(new);(dest/'release.env').chmod(0o600)
 (dest/'REVISION').write_text(h['sha']);(dest/'BACKEND_REVISION').write_text(h['sha'])
 marker=root/'shared/maintenance';ident='ci-'+h['run']+'-'+h['attempt'];changed=False
 if marker.exists():raise RuntimeError('existing OpenAcad maintenance')
 def co(directory,args):return command(['docker','compose','--project-name','openacad','--project-directory',str(directory),'--env-file',str(directory/'release.env'),'-f',str(directory/'compose.yml'),*args])
 def healthy():
  for _ in range(60):
   if all(inspect(c['services'][k])['State'].get('Health',{}).get('Status')=='healthy' for k in ['api','worker-one','worker-two']):return
   time.sleep(2)
  raise RuntimeError('OpenAcad health deadline')
 r = load_release()
 finish_maintenance = r.finish_maintenance
 # release.env drives the Compose runtime. Protect its live values as well as
 # the source hashes, allowing only the reviewed worker image substitution.
 env_names = set(re.findall(r'(?m)^([A-Za-z_][A-Za-z0-9_]*)=', text)) - {'OPENACAD_IMAGE'}
 def read_state():
  return state('openacad', protected_keys=env_names.__contains__)
 baseline = {**h['expected'], 'protected': read_state()['protected']}
 services = ('api', 'worker-one', 'worker-two')
 candidate = {**baseline, 'runtime': str(dest),
              'images': {**baseline['images'], **{k: m['images']['worker'] for k in services}},
              'configHashes': {str(dest/'compose.yml'): baseline['configHashes'][str(old/'compose.yml')],
                               str(dest/'release.env'): hashlib.sha256(new.encode()).hexdigest()}}
 def check_health():
  healthy()
  if ready(c['url']+'/api/health').get('status') != 'ok':
   raise RuntimeError('OpenAcad API unhealthy; maintenance retained')
 def finish(expected, target):
  finish_maintenance(marker, ident, root/'current', target, expected, read_state, check_health)
 with marker.open('x') as f:
  f.write(ident)
 marker.chmod(0o644)
 try:
  for _ in range(70):
   count=co(old,['exec','-T','api','python','-c','from app.jobs import connection,queue; q=queue(connection()); print(q.count+q.started_job_registry.count)']).strip()
   if count=='0':break
   time.sleep(5)
  else:raise RuntimeError('OpenAcad queue not drained')
  co(dest,['config','--quiet']);changed=True
  co(dest,['up','-d','--no-deps',*services]);healthy()
  atomic_link(dest,root/'current');verify_web(c,h)
  finish(candidate, dest)
 except BaseException:
  r.require_owner(marker, ident)
  if changed:
   atomic_link(old_web,root/'current')
   co(old,['up','-d','--no-deps',*services])
  finish(baseline, old_web)
  raise

def _deploy(project,stream):
 c=CONFIG[project]
 h=read_header(stream,c)
 with tempfile.TemporaryDirectory(prefix='hz-upload-',dir='/var/tmp') as td:
  tmp=pathlib.Path(td);archive=tmp/'web.tar.gz';remaining=h['size']
  with archive.open('wb') as f:
   while remaining:
    b=stream.read(min(4*1024*1024,remaining))
    if not b:raise ValueError('truncated release')
    f.write(b);remaining-=len(b)
  if stream.read(1):raise ValueError('trailing payload')
  if sha(archive)!=h['sha256']:raise ValueError('payload hash mismatch')
  unpack=tmp/'unpack';unpack.mkdir();extract(archive,unpack)
  m=json.loads((unpack/'manifest.json').read_text())
  keys={'sha','images'}
  if 'referenceLibrary' in m and project=='tuyan':keys.add('referenceLibrary')
  if set(m)!=keys or m['sha']!=h['sha']:raise ValueError('manifest mismatch')
  validate_images(m['images'],c)
  # Registry transport is selected per project, separately from model routing.
  from registry_import import import_images
  registry_sources=dict(m['images'])
  m['images']=import_images(registry_sources,h['token'],h['username'],parent=RECEIVER_PARENT)
  with open('/run/lock/hangzhou-ci-production.lock','a') as lock:
   fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
   if state(project)!=h['expected']:raise ValueError('production changed after CI preflight')
   verify_branch(c,h)
   dest=pathlib.Path(c['web'])/'releases'/('ci-'+h['run']+'-'+h['attempt']+'-'+h['sha'][:12]);dest.mkdir(mode=0o755);dest.chmod(0o755)
   shutil.copytree(unpack/'web',dest/'web');shutil.copy2(unpack/'manifest.json',dest/'manifest.json')
   if project=='tuyan':
    prepare_references(pathlib.Path(c['web']),dest/'web/reference-library',m,h['expected'])
    preserve_previous_assets(pathlib.Path(h['expected']['web']),dest)
    tuy_deploy(c,h,m,dest)
    if 'referenceLibrary' not in m:
     try:seed_references(pathlib.Path(c['web']),dest/'web/reference-library')
     except Exception as error:print(f'reference cache seed skipped: {type(error).__name__}: {error}',file=sys.stderr,flush=True)
   else:openacad_deploy(c,h,m,dest)
   receipt={'project':project,'source':h['sha'],'run':h['run'],'status':'healthy','target':'Hangzhou','modelCalls':0,'registrySources':registry_sources,'images':{k:inspect(v)['Image'] for k,v in c['services'].items()},'web':str(dest/'web'),'completedAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())}
   (dest/'receipt.json').write_text(json.dumps(receipt,indent=2));print(json.dumps(receipt),flush=True)

def load_retention():
 return load_sibling('retention')

def prepull(project,stream):
 if project!='tuyan':raise ValueError('prepull only enabled for Tuyan')
 c=CONFIG[project]
 h=read_header(stream,c,prepull=True)
 if stream.read(1):raise ValueError('unexpected prepull payload')
 retention=load_retention()
 def lock_timeout(_signum,_frame):
  raise TimeoutError('prepull lease wait exceeded')
 with contextlib.ExitStack() as stack:
  previous=signal.signal(signal.SIGALRM,lock_timeout)
  try:
   signal.alarm(30)
   stack.enter_context(retention.locks(retention.LOCKS[:1],blocking=True))
  finally:
   signal.alarm(0)
   signal.signal(signal.SIGALRM,previous)
  verify_branch(c,h)
  retention.require_space()
  from registry_import import import_images
  images=import_images(h['images'],h['token'],h['username'],parent=RECEIVER_PARENT,
                       batch_deadline=time.monotonic()+180)
  print(json.dumps({'project':project,'source':h['sha'],'prepull':'ok','images':images}),flush=True)

def deploy(project,stream):
 retention=load_retention()
 # One lease covers download, import, publish and retention across both projects.
 with retention.locks(retention.LOCKS[:1],blocking=True):
  retention.require_space()
  _deploy(project,stream)
  try:
   result=retention.cleanup(apply=True,lease_held=True)
   audit=pathlib.Path(__file__).with_name('retention-receipts');audit.mkdir(mode=0o700,exist_ok=True)
   (audit/(str(time.time_ns())+'.json')).write_text(json.dumps(result,indent=2))
   print(json.dumps({'retention':{'status':'partial' if result['imageFailures'] else 'ok','removedImages':len(result['removedImages']),'removedReleases':len(result['removedReleases']),'availableBytes':result['after']['availableBytes']}}),flush=True)
  except Exception as error:
   # Retention is after the healthy receipt; failure must not roll back a healthy release.
   print(json.dumps({'retention':{'status':'failed','errorType':type(error).__name__,'message':retention.error_message(error)}}),file=sys.stderr,flush=True)

def main():
 os.umask(0o077);project=sys.argv[1]
 if project not in CONFIG or os.geteuid()!=0 or '172.25.63.224' not in command(['hostname','-I']).split():raise ValueError('wrong host')
 cmd=os.environ.get('SSH_ORIGINAL_COMMAND','')
 if cmd=='status':print(json.dumps(state(project)))
 elif cmd=='deploy':deploy(project,sys.stdin.buffer)
 elif cmd=='prepull':prepull(project,sys.stdin.buffer)
 else:raise ValueError('only status/deploy/prepull commands permitted')
if __name__=='__main__':
 try:main()
 except Exception as e:print('Hangzhou deployment stopped: '+type(e).__name__+': '+str(e),file=sys.stderr);sys.exit(1)
