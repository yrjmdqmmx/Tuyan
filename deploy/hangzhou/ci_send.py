#!/usr/bin/env python3
"""Stream the release plus short-lived registry auth to the restricted SSH command."""
import argparse,hashlib,json,os,pathlib,re,subprocess
TARGET_RE=re.compile(r'^[A-Za-z0-9._-]+@[A-Za-z0-9._:-]+$')
def resolve_target(env=None):
 env=os.environ if env is None else env
 target=env.get('HANGZHOU_SSH_TARGET','').strip()
 if not TARGET_RE.fullmatch(target):raise SystemExit('HANGZHOU_SSH_TARGET must be configured as user@host')
 return target
def main():
 parser=argparse.ArgumentParser()
 parser.add_argument('--prepull',action='store_true')
 args=parser.parse_args()
 target=resolve_target()
 head={k:os.environ[v] for k,v in {'sha':'GITHUB_SHA','run':'GITHUB_RUN_ID','attempt':'GITHUB_RUN_ATTEMPT','branch':'GITHUB_REF_NAME','repository':'GITHUB_REPOSITORY','token':'GH_TOKEN','username':'GITHUB_ACTOR'}.items()}
 ssh_args=['ssh','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ServerAliveInterval=30',target]
 if args.prepull:
  from package_web import image_manifest
  head['images']=image_manifest(pathlib.Path('images'))
  subprocess.run(ssh_args+['prepull'],input=(json.dumps(head)+'\n').encode(),check=True)
  return
 p=pathlib.Path('release.tar.gz');h=hashlib.sha256(p.read_bytes()).hexdigest()
 head.update(size=p.stat().st_size,sha256=h,expected=json.loads(pathlib.Path('state.json').read_text()))
 with subprocess.Popen(ssh_args+['deploy'],stdin=subprocess.PIPE) as ssh:
  ssh.stdin.write((json.dumps(head)+'\n').encode())
  with p.open('rb') as f:
   for block in iter(lambda:f.read(4*1024*1024),b''):ssh.stdin.write(block)
  ssh.stdin.close()
  if ssh.wait():raise SystemExit('Hangzhou deployment failed; inspect the guarded receiver receipt')
if __name__=='__main__':
 main()
