#!/usr/bin/env python3
"""Apply a reviewed image/config manifest to the existing Hangzhou Compose services.

No git checkout, secret replacement, model call, image pull, database migration,
provider retry or benchmark enablement is performed by this operator command.
"""
import argparse, datetime, fcntl, hashlib, json, os, pathlib, re, shutil, subprocess, sys, time, urllib.request
HANGZHOU_ADDRESS = '172.25.63.224'
ROOT = pathlib.Path('/opt/paperbanana')
COMPOSE = ROOT / 'repo/deploy/hk-single-host'
CN = ROOT / 'ops-releases/icp-domains-20261015'
WEB_CURRENT = pathlib.Path('/opt/tuyan-entry/current')
MARKER = ROOT / 'control/maintenance'
BACKUPS = pathlib.Path('/var/backups')
LOCK = '/run/lock/paperbanana-hk-production.lock'
SERVICES = {
 'core': ('paperbanana-hk-paperbanana-api-1', 'paperbanana-api', 'core.env', 'PAPERBANANA_CORE_IMAGE'),
 'gateway': ('paperbanana-hk-auth-gateway-1', 'auth-gateway', 'gateway.env', 'PAPERBANANA_GATEWAY_IMAGE'),
 'cn-gateway': ('tuyan-cn-gateway-auth-gateway-1', 'auth-gateway', 'tuyan-cn-watcha.env', None),
 'plot': ('paperbanana-hk-plot-worker-1', 'plot-worker', None, 'PAPERBANANA_PLOT_WORKER_IMAGE'),
 'benchmark': ('paperbanana-hk-benchmark-worker-1', 'benchmark-worker', 'bench.env', 'PAPERBANANA_BENCH_WORKER_IMAGE'),
}
OSS_KEYS = {'PAPERBANANA_BUCKET', 'OSS_REGION', 'OSS_INTERNAL_ENDPOINT', 'OSS_PUBLIC_ENDPOINT', 'PAPERBANANA_OSS_SERVER_ENDPOINT_MODE',
 'PAPERBANANA_BENCH_OSS_BUCKET', 'PAPERBANANA_BENCH_OSS_REGION', 'PAPERBANANA_BENCH_OSS_INTERNAL_ENDPOINT', 'PAPERBANANA_BENCH_OSS_PUBLIC_ENDPOINT', 'PAPERBANANA_BENCH_OSS_SERVER_ENDPOINT_MODE'}
ADMISSION_BOUNDS = {'PAPERBANANA_MAX_ACTIVE_JOBS': (1, 64), 'PAPERBANANA_MAX_JOBS_PER_OWNER': (1, 8), 'PAPERBANANA_MAX_JOBS_PER_IP': (1, 40), 'PAPERBANANA_MAX_PENDING_JOBS': (0, 32)}
ADMISSION_KEYS = set(ADMISSION_BOUNDS)
AGENT_HOST_MOUNT = '/var/lib/tuyan-observation/agent:/run/tuyan-ops-host:ro'
AGENT_HOST_FILE = '/run/tuyan-ops-host/hz-latest.json'

HK_ROUTE_KEYS = {'PAPERBANANA_HK_PROXY_URL', 'PAPERBANANA_PROVIDER_HK_HOSTS'}

def validate_agent_tokens(value):
    try:
        if not isinstance(value, str) or len(value) > 4096 or re.search(r'[\n\r\x00$`\\]', value): raise ValueError()
        rows = json.loads(value)
        if not isinstance(rows, list) or not 1 <= len(rows) <= 8: raise ValueError()
        ids, hashes = set(), set()
        for row in rows:
            if not isinstance(row, dict) or set(row) != {'id', 'sha256', 'scopes', 'expiresAt'}: raise ValueError()
            if not re.fullmatch(r'[A-Za-z0-9_-]{1,40}', row['id']) or not re.fullmatch(r'[a-f0-9]{64}', row['sha256']): raise ValueError()
            if row['id'] in ids or row['sha256'] in hashes: raise ValueError()
            if not isinstance(row['scopes'], list) or not 1 <= len(row['scopes']) <= 3 or any(s not in {'overview:read','failures:read','health:read'} for s in row['scopes']): raise ValueError()
            if not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z', row['expiresAt']): raise ValueError()
            datetime.datetime.fromisoformat(row['expiresAt'])
            ids.add(row['id']); hashes.add(row['sha256'])
    except (ValueError, TypeError, KeyError): raise ValueError('invalid operations agent token records') from None

def with_agent_host_mount(text):
    # Only the existing CN Gateway and one fixed read-only aggregate directory.
    line = '      - ' + AGENT_HOST_MOUNT
    if line in text.splitlines(): return text
    inline = '    volumes: [/opt/paperbanana/control:/opt/paperbanana/control:ro]'
    if text.count(inline) == 1 and text.count('  auth-gateway:\n') == 1 and '/run/tuyan-ops-host' not in text:
        return text.replace(inline, '    volumes:\n' + line + '\n      - /opt/paperbanana/control:/opt/paperbanana/control:ro', 1)
    if '/run/tuyan-ops-host' in text or text.count('  auth-gateway:\n') != 1 or text.count('    volumes:\n') != 1:
        raise ValueError('unexpected CN Gateway aggregate mount layout')
    return text.replace('    volumes:\n', '    volumes:\n' + line + '\n', 1)
IDENTITY_PATTERNS = {
 'GITHUB_OAUTH_ENABLED': r'true|false', 'GOOGLE_OAUTH_ENABLED': r'true|false',
 'GITHUB_CLIENT_ID': r'[A-Za-z0-9]{10,100}', 'GITHUB_CLIENT_SECRET': r'[A-Za-z0-9_-]{20,256}',
 'GOOGLE_CLIENT_ID': r'[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com',
 'GOOGLE_CLIENT_SECRET': r'[A-Za-z0-9_-]{20,256}',
 'AUTH_IDENTITY_PROXY_URL': r'http://(?:10\.78\.0\.1|10\.77\.0\.2):3129',
 'AUTH_SMS_ENABLED': r'false', 'AUTH_SMS_DELIVERY_ENABLED': r'false', 'WECHAT_OAUTH_ENABLED': r'false',
}


# Public rollout must be explicit and self-contained. The gateway additionally
# parses all PEMs, verifies key types and checks the reviewed model tariffs.
ALIPAY_FIELDS = {'PLUS_ALIPAY_APP_ID', 'PLUS_ALIPAY_SELLER_ID', 'PLUS_ALIPAY_PRIVATE_KEY_B64', 'PLUS_ALIPAY_PUBLIC_KEY_B64'}
WECHAT_FIELDS = {'PLUS_WECHATPAY_MCH_ID', 'PLUS_WECHATPAY_APP_ID', 'PLUS_WECHATPAY_SERIAL', 'PLUS_WECHATPAY_PRIVATE_KEY_B64', 'PLUS_WECHATPAY_API_V3_KEY'}

def validate_plus_rollout(env):
    public = env.get('PLUS_ADMIN_ONLY') == 'false'
    direct = False
    for provider, fields in [('ALIPAY', ALIPAY_FIELDS), ('WECHATPAY', WECHAT_FIELDS)]:
        if env.get('PLUS_' + provider + '_ENABLED') != 'true': continue
        if not all(env.get(key) for key in fields): raise ValueError('incomplete direct payment configuration')
        if provider == 'ALIPAY' and env.get('PLUS_PAYMENT_RETURN_URL') != 'https://tuyansci.cn/?view=account&section=account':
            raise ValueError('invalid Alipay return URL')
        if provider == 'WECHATPAY' and not (env.get('PLUS_WECHATPAY_PLATFORM_CERT_B64') or
                env.get('PLUS_WECHATPAY_PUBLIC_KEY_ID') and env.get('PLUS_WECHATPAY_PUBLIC_KEY_B64')):
            raise ValueError('WeChat Pay verification key required')
        direct = True
    if direct and env.get('PLUS_NEW_PURCHASES_ENABLED') == 'true' and not (
            env.get('PLUS_LIVE_COMMERCE_READY') == 'true' and env.get('PLUS_NEW_TASKS_ENABLED') == 'true'
            and env.get('PLUS_EXECUTION_MODE') == 'managed' and env.get('PLUS_MODEL_EXECUTION_ENABLED') == 'true'):
        raise ValueError('direct sales require reviewed commerce and managed tasks')
    if direct and env.get('PLUS_ADMIN_PILOT_PLAN'): raise ValueError('pilot cannot use direct payments')
    if public and not (direct and env.get('PLUS_ENABLED') == 'true' and env.get('PLUS_PAYMENT_ENVIRONMENT') == 'live'
                       and env.get('PLUS_LIVE_COMMERCE_READY') == 'true' and 'PLUS_ADMIN_PILOT_PLAN' in env
                       and env.get('PLUS_ADMIN_PILOT_PLAN') is None and env.get('PLUS_NEW_PURCHASES_ENABLED') in ('true','false')
                       and env.get('PLUS_EXECUTION_MODE') == 'managed' and env.get('PLUS_MODEL_EXECUTION_ENABLED') == 'true'):
        raise ValueError('public Plus requires an explicit reviewed rollout')

PLUS_PATTERNS = {
 'PLUS_ENABLED': r'true|false', 'PLUS_ADMIN_ONLY': r'true|false',
 **{key: r'true|false' for key in ['PLUS_ALIPAY_ENABLED','PLUS_WECHATPAY_ENABLED','PLUS_WECHATPAY_JSAPI_ENABLED']},
 **{key: r'[a-zA-Z0-9+/]{300,6000}={0,2}' for key in ['PLUS_ALIPAY_PRIVATE_KEY_B64','PLUS_ALIPAY_PUBLIC_KEY_B64','PLUS_WECHATPAY_PRIVATE_KEY_B64','PLUS_WECHATPAY_PUBLIC_KEY_B64','PLUS_WECHATPAY_PLATFORM_CERT_B64']},
 'PLUS_ALIPAY_APP_ID': r'[0-9]{16}', 'PLUS_ALIPAY_SELLER_ID': r'[0-9]{16}',
 'PLUS_WECHATPAY_MCH_ID': r'[0-9]{8,15}', 'PLUS_WECHATPAY_APP_ID': r'wx[a-zA-Z0-9]{16}',
 'PLUS_WECHATPAY_SERIAL': r'[A-F0-9]{16,64}', 'PLUS_WECHATPAY_API_V3_KEY': r'[a-zA-Z0-9]{32}',
 'PLUS_WECHATPAY_PUBLIC_KEY_ID': r'PUB_KEY_ID_[0-9]{1,64}',
 'PLUS_ADMIN_PILOT_PLAN': r'plus|pro|max|ultra',
 'PLUS_PAYMENT_ENVIRONMENT': r'live', 'PLUS_EXECUTION_MODE': r'disabled|managed',
 **{key: r'true|false' for key in ['PLUS_MODEL_EXECUTION_ENABLED', 'PLUS_NEW_PURCHASES_ENABLED', 'PLUS_NEW_TASKS_ENABLED', 'PLUS_BACKGROUND_RECONCILIATION_ENABLED', 'PLUS_LIVE_COMMERCE_READY']},
 'PLUS_BAILIAN_API_KEY': r'[A-Za-z0-9_.-]{20,512}',
 'PLUS_ARK_API_KEY': r'[A-Za-z0-9_.-]{20,512}',
 'PLUS_ZENMUX_API_KEY': r'[A-Za-z0-9_.-]{20,512}',
 'PLUS_RUNWARE_API_KEY': r'[A-Za-z0-9_.-]{20,512}',
 'PLUS_WATCHA_LIVE_API_KEY': r'[A-Za-z0-9_-]{20,512}',
 'PLUS_WATCHA_APPLICATION_ID': r'app_[a-z0-9]{16,80}',
 'PLUS_WATCHA_LIVE_SKU_ID': r'sku_[a-z0-9]{16,80}',
 'PLUS_WATCHA_LIVE_ENTITLEMENT_ID': r'ent_[a-z0-9]{16,80}',
 'PLUS_PAYMENT_RETURN_URL': r'https://(?:tuyansci\.cn|www\.paperbanana\.asia)/\?view=account&section=account',
 'PLUS_PRICING_FILE': r'/app/apps/auth-gateway/billing/plus-[a-z0-9-]{8,80}\.json',
}

def pending_upload_filter(cutoff):
    # Upload receipts are retained for account cleanup after their signed URLs
    # expire. Only live preparations block a release; unknown states/deadlines
    # remain conservative blockers. Allow five minutes for an in-flight PUT.
    return {'$or': [
        {'status': {'$nin': ['prepared', 'finalized', 'aborted']}},
        {'status': 'prepared', '$or': [
            {'expiresAt': {'$gt': cutoff}},
            {'expiresAt': {'$not': {'$type': 'date'}}},
        ]},
    ]}

def run(args):
    p = subprocess.run(args, capture_output=True, text=True)
    if p.returncode: raise RuntimeError('command failed: ' + args[0])  # Never echo credential-bearing output.
    return p.stdout

def inspect(name): return json.loads(run(['docker', 'inspect', name]))[0]
def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()

def patch_env(text, changes):
    seen = set(); lines = []
    for line in text.splitlines():
        key = line.split('=', 1)[0]
        if key in changes:
            if key in seen: raise ValueError('duplicate environment key')
            seen.add(key)
            if changes[key] is None: continue
            line = key + '=' + changes[key]
        lines.append(line)
    lines.extend(k + '=' + v for k, v in changes.items() if k not in seen and v is not None)
    return '\n'.join(lines) + '\n'

def validate(m):
    if m.get('version') != 1 or not re.fullmatch(r'[a-z0-9-]{8,80}', m.get('id', '')): raise ValueError('invalid manifest')
    if not m.get('services') or set(m['services']) - SERVICES.keys(): raise ValueError('unknown service')
    if set(m.get('expected_images', {})) != SERVICES.keys(): raise ValueError('all five current images are required')
    for image in m['expected_images'].values():
        if not re.fullmatch(r'sha256:[a-f0-9]{64}', image): raise ValueError('expected immutable image ID')
    for name, change in m['services'].items():
        if set(change) - {'image', 'env'}: raise ValueError('unknown change')
        if 'image' in change and not re.fullmatch(r'(?:[a-z0-9./:_-]+@)?sha256:[a-f0-9]{64}', change['image']): raise ValueError('image must be immutable')
        env = change.get('env', {})
        validate_plus_rollout(env)
        if env.get('PLUS_ADMIN_PILOT_PLAN') is not None and (
            env.get('PLUS_ENABLED') == 'false' or env.get('PLUS_NEW_PURCHASES_ENABLED') == 'true'
        ):
            raise ValueError('administrator Plus pilot requires enabled Plus and paused purchases')
        if HK_ROUTE_KEYS.intersection(env):
            if name != 'core' or not all(key in env and env[key] is None for key in HK_ROUTE_KEYS):
                raise ValueError('remove both Hong Kong route settings together on Core')
        for key, value in env.items():
            if key in HK_ROUTE_KEYS: continue
            if key == 'TOKENDANCE_CALLBACK_URL':
                if name != 'core' or value != 'https://tuyansci.cn/': raise ValueError('invalid production TokenDance callback')
                continue
            if key.startswith('TUYAN_OPS_'):
                if name != 'cn-gateway': raise ValueError('operations agent is limited to the CN Gateway')
                if key == 'TUYAN_OPS_AGENT_ENABLED' and value in {'true','false'}: continue
                if key == 'TUYAN_OPS_HOST_SNAPSHOT_FILE' and value == AGENT_HOST_FILE: continue
                if key == 'TUYAN_OPS_AGENT_TOKENS': validate_agent_tokens(value); continue
                raise ValueError('invalid operations agent configuration')
            if key == 'PAPERBANANA_PLUS_PREPARED':
                if name != 'core' or value not in {'true', 'false'}: raise ValueError('invalid Core Plus preparation switch')
                continue
            if key in PLUS_PATTERNS:
                if key == 'PLUS_ADMIN_PILOT_PLAN' and name in {'gateway', 'cn-gateway'} and value is None:
                    continue  # Remove the optional grant from the environment.
                if name not in {'gateway', 'cn-gateway'} or not isinstance(value, str) or not re.fullmatch(PLUS_PATTERNS[key], value): raise ValueError('invalid administrator Plus configuration')
                continue
            if key in IDENTITY_PATTERNS:
                if name not in {'gateway', 'cn-gateway'} or not isinstance(value, str) or not re.fullmatch(IDENTITY_PATTERNS[key], value): raise ValueError('invalid identity configuration')
                continue
            if name == 'plot' or key not in OSS_KEYS | ADMISSION_KEYS | {'PAPERBANANA_CODE_SHA', 'PAPERBANANA_IMAGE_LIBRARY_ENABLED', 'PAPERBANANA_OPERATIONS_ENABLED', 'PAPERBANANA_OPERATIONS_TOKEN'} or not isinstance(value, str) or re.search(r'[\s\x00$`"\x27\\]', value): raise ValueError('unsupported environment patch')
            if key == 'PAPERBANANA_CODE_SHA':
                if name not in {'core', 'benchmark'} or not re.fullmatch('[a-f0-9]{40}', value): raise ValueError('invalid code provenance')
            elif key == 'PAPERBANANA_IMAGE_LIBRARY_ENABLED':
                if name not in {'core', 'gateway', 'cn-gateway'} or value not in {'true', 'false'}: raise ValueError('invalid image library switch')
            elif key == 'PAPERBANANA_OPERATIONS_ENABLED':
                if name != 'core' or value not in {'true', 'false'}: raise ValueError('invalid operations switch')
            elif key == 'PAPERBANANA_OPERATIONS_TOKEN':
                if name not in {'core', 'cn-gateway'} or not re.fullmatch('[a-f0-9]{64}', value): raise ValueError('invalid dedicated operations token')
            elif key in ADMISSION_KEYS:
                low, high = ADMISSION_BOUNDS[key]
                if name != 'core' or not re.fullmatch(r'0|[1-9][0-9]*', value) or not low <= int(value) <= high: raise ValueError('invalid bounded admission limit')
            elif key.endswith('_BUCKET') or key == 'PAPERBANANA_BUCKET':
                if not re.fullmatch(r'paperbanana-(prod|bench)-hz-[0-9]{8}', value): raise ValueError('expected Hangzhou bucket')
            elif key.endswith('_REGION') and value != 'oss-cn-hangzhou': raise ValueError('expected Hangzhou region')
            elif key.endswith('_INTERNAL_ENDPOINT') and value != 'https://oss-cn-hangzhou-internal.aliyuncs.com': raise ValueError('expected internal Hangzhou endpoint')
            elif key.endswith('_PUBLIC_ENDPOINT') and value != 'https://oss-cn-hangzhou.aliyuncs.com': raise ValueError('expected public Hangzhou endpoint')
            elif key.endswith('_SERVER_ENDPOINT_MODE') and value != 'internal': raise ValueError('expected internal server traffic')

def compose(name):
    if name == 'cn-gateway': return ['docker','compose','--project-name','tuyan-cn-gateway','--project-directory',str(CN),'-f',str(CN/'compose.yaml')]
    return ['docker','compose','--project-name','paperbanana-hk','--project-directory',str(COMPOSE),'--env-file',str(COMPOSE/'.env'),'-f',str(COMPOSE/'compose.yaml')]

def recreate(name):
    run(compose(name) + ['up', '-d', '--no-deps', '--force-recreate', SERVICES[name][1]])

def wait_healthy(names):
    for _ in range(120):
        if all(inspect(SERVICES[n][0])['State'].get('Health',{}).get('Status') == 'healthy' for n in names): return
        time.sleep(1)
    raise RuntimeError('service health deadline exceeded')

def require_owner(marker, owner):
    if marker.is_symlink() or not marker.is_file() or marker.read_text().strip() != owner:
        raise RuntimeError('maintenance ownership changed')


def finish_maintenance(marker, owner, web_link, expected_web, expected, read_state, check_health, *, keep=False, write_receipt=None):
    """Call under the release lock, for both the candidate and the restored release."""
    require_owner(marker, owner)
    check_health()
    actual = read_state()
    for key in ('images', 'protected', 'configHashes'):
        if actual[key] != expected[key]:
            raise RuntimeError(f'{key} mismatch; maintenance retained')
    if actual.get('runtime') != expected.get('runtime'):
        raise RuntimeError('runtime directory mismatch; maintenance retained')
    if (not web_link.is_symlink() or not expected_web.is_dir()
            or web_link.resolve(strict=True) != expected_web):
        raise RuntimeError('Web target mismatch; maintenance retained')
    if write_receipt is not None:
        write_receipt()
    require_owner(marker, owner)
    if not keep:
        marker.unlink()


def protected_key(key):
    return ('PROXY' in key or 'PROVIDER_' in key or 'OSS_' in key
            or key in {'PAPERBANANA_BUCKET', 'PAPERBANANA_BENCH_ENABLED'})


def runtime_state(containers):
    protected = {}
    for name, container in containers.items():
        env = dict(entry.split('=', 1) for entry in container['Config']['Env'])
        protected[name] = {k: v for k, v in env.items() if protected_key(k)}
    return {'images': {n: c['Image'] for n, c in containers.items()}, 'protected': protected}


def check_gateways():
    wait_healthy(SERVICES)
    for port in (13005, 13006):
        with urllib.request.urlopen(f'http://127.0.0.1:{port}/ready', timeout=30) as response:
            if response.status != 200 or json.load(response).get('ok') is not True:
                raise RuntimeError('gateway readiness failed; maintenance retained')


def main(m, apply=False, keep=False):
    validate(m)
    if os.geteuid() != 0: raise ValueError('root required on Hangzhou')
    addresses = run(['hostname', '-I']).split()
    if HANGZHOU_ADDRESS not in addresses: raise ValueError('not the verified Hangzhou host')
    lock = open(LOCK, 'a')
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    try:
        before = {name: inspect(info[0]) for name,info in SERVICES.items()}
        if HK_ROUTE_KEYS.intersection(m['services'].get('core', {}).get('env', {})):
            current = dict(entry.split('=', 1) for entry in before['core']['Config']['Env'])
            if current.get('PAPERBANANA_PROVIDER_EGRESS_MODE') != 'sg-required' or current.get('PAPERBANANA_SG_PROXY_URL', '').rstrip('/') != 'http://10.77.0.2:3128':
                raise ValueError('Singapore model egress must be configured before removing Hong Kong')
        for name, image in m['expected_images'].items():
            if before[name]['Image'] != image: raise ValueError('production changed; inspect again')
        bench_env = dict(v.split('=',1) for v in before['benchmark']['Config']['Env'])
        if bench_env.get('PAPERBANANA_BENCH_ENABLED') != 'false': raise ValueError('benchmark executor must remain disabled')
        paths = {ROOT/'secrets'/s[2] for s in SERVICES.values() if s[2]} | {COMPOSE/'.env', CN/'compose.yaml'}
        original = {p: p.read_bytes().decode('utf-8') for p in paths}
        baseline = runtime_state(before)
        candidate_state = runtime_state(before)
        files = {}; changes = m['services']; touched = set(changes)
        restart_targets = set()
        for name, change in changes.items():
            container, service, envfile, imagevar = SERVICES[name]
            for k, v in change.get('env', {}).items():
                if protected_key(k):
                    if v is None:
                        candidate_state['protected'][name].pop(k, None)
                    else:
                        candidate_state['protected'][name][k] = v
            if change.get('env'):
                p = ROOT/'secrets'/envfile; files[p] = patch_env(original[p], change['env'])
                live_env = dict(v.split('=', 1) for v in before[name]['Config']['Env'])
                if files[p] != original[p] or any(live_env.get(k) != v for k, v in change['env'].items()):
                    restart_targets.add(name)
                if name == 'gateway':
                    touched.add('cn-gateway')  # shared base environment
            if 'image' in change:
                candidate = json.loads(run(['docker','image','inspect',change['image']]))[0]
                if candidate['Id'] != change['image'] and change['image'] not in candidate.get('RepoDigests',[]): raise ValueError('image identity mismatch')
                candidate_state['images'][name] = candidate['Id']
                if candidate['Id'] != before[name]['Image']:
                    restart_targets.add(name)
                if name in {'core', 'benchmark'}:
                    sha = change.get('env',{}).get('PAPERBANANA_CODE_SHA')
                    if not sha: raise ValueError('explicit code SHA required with Core/worker image')
                    actual = json.loads(run(['docker','run','--rm','--network','none','--entrypoint','cat',change['image'],'/app/build-provenance.json']))
                    if actual.get('codeSha') != sha: raise ValueError('image provenance differs from code SHA')
                if imagevar:
                    p = COMPOSE/'.env'
                    prior = files.get(p, original[p])
                    files[p] = patch_env(prior, {imagevar: change['image']})
                    if files[p] != prior:
                        restart_targets.add(name)
                else:
                    p = CN/'compose.yaml'; text = original[p]
                    text, n = re.subn(r'(?m)^    image: .+$', '    image: '+change['image'], text)
                    if n != 1: raise ValueError('unexpected new-domain Compose layout')
                    files[p] = text
                    if text != original[p]:
                        restart_targets.add(name)
            if change.get('env', {}).get('TUYAN_OPS_HOST_SNAPSHOT_FILE') == AGENT_HOST_FILE:
                p = CN/'compose.yaml'
                source = pathlib.Path(AGENT_HOST_MOUNT.split(':')[0])
                if not source.is_dir() or source.is_symlink() or source.stat().st_uid != 1000: raise ValueError('aggregate snapshot directory must be prepared for the Gateway reader')
                files[p] = with_agent_host_mount(files.get(p, original[p]))
                if files[p] != original[p]:
                    restart_targets.add(name)
        # Do not expose env values or full Compose output in terminal receipts.
        print(json.dumps({'id':m['id'],'services':sorted(touched),'files':[str(p) for p in files],'apply':apply}), flush=True)
        if not apply: return
        inherited = changes.get('gateway', {}).get('env', {})
        def cn_environment():
            config = json.loads(run(compose('cn-gateway') + ['config', '--format', 'json']))
            return config['services']['auth-gateway']['environment']
        previous_cn_env = cn_environment() if inherited else {}
        expected_web = WEB_CURRENT.resolve(strict=True)
        if not WEB_CURRENT.is_symlink() or not expected_web.is_dir():
            raise ValueError('invalid Web current target')
        if MARKER.exists(): require_owner(MARKER, m['id'])
        baseline['configHashes'] = {p: hashlib.sha256(text.encode()).hexdigest() for p, text in original.items()}
        candidate_state['configHashes'] = {**baseline['configHashes'],
                                           **{p: hashlib.sha256(t.encode()).hexdigest() for p, t in files.items()}}

        def read_state():
            snapshot = runtime_state({n: inspect(info[0]) for n, info in SERVICES.items()})
            snapshot['configHashes'] = {p: digest(p) for p in paths}
            return snapshot

        def finish(expected, *, write_receipt=None):
            finish_maintenance(MARKER, m['id'], WEB_CURRENT, expected_web, expected,
                               read_state, check_gateways, keep=keep, write_receipt=write_receipt)

        backup = BACKUPS/('hangzhou-'+m['id'])
        backup.mkdir(mode=0o700,exist_ok=False)
        for p in files:
            if digest(p) != baseline['configHashes'][p]: raise ValueError('configuration changed during preflight')
        modified = {p: text for p, text in files.items() if text != original[p]}
        for i,p in enumerate(modified): shutil.copy2(p,backup/str(i))
        (backup/'restore-map.json').write_text(json.dumps({str(p):str(i) for i,p in enumerate(modified)},indent=2))
        (backup/'manifest.json').write_text(json.dumps(m,indent=2))
        if not MARKER.exists():
            fd=os.open(MARKER,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o640)
            os.write(fd,m['id'].encode());os.close(fd);os.chown(MARKER,0,1000)
        changed=False
        attempted = []
        try:
            upload_filter=json.dumps(pending_upload_filter('__CUTOFF__')).replace('"__CUTOFF__"','new Date(Date.now()-5*60*1000)')
            query="const fs=require('fs');const m=new Mongo('mongodb://paperbanana_root:'+encodeURIComponent(fs.readFileSync('/run/secrets/mongo_root_password','utf8').trim())+'@127.0.0.1:27017/admin?replicaSet=rs0');const d=m.getDB('paperbanana_business');if(d.paperbanana_jobs.countDocuments({status:{$in:['queued','running','processing']}})||d.paperbanana_reference_upload_state.countDocuments("+upload_filter+"))quit(3);print('idle');"
            run(['docker','exec','paperbanana-hk-mongodb-1','mongosh','--quiet','--nodb','--eval',query])
            for p in files:
                if digest(p) != baseline['configHashes'][p]: raise ValueError('configuration changed during preflight')
            changed=True
            for p,text in modified.items():
                tmp=p.with_name(p.name+'.hangzhou-new');tmp.write_text(text);shutil.copystat(p,tmp);os.chown(tmp,p.stat().st_uid,p.stat().st_gid);os.replace(tmp,p)
            for name in touched: run(compose(name)+['config','--quiet'])
            # CN inherits gateway.env but can override individual keys in Compose.
            if inherited:
                effective = cn_environment()
                cn_live = dict(v.split('=', 1) for v in before['cn-gateway']['Config']['Env'])
                for k in inherited:
                    if previous_cn_env.get(k) != effective.get(k) or cn_live.get(k) != effective.get(k):
                        restart_targets.add('cn-gateway')
                    if not protected_key(k): continue
                    if k in effective:
                        candidate_state['protected']['cn-gateway'][k] = effective[k]
                    else:
                        candidate_state['protected']['cn-gateway'].pop(k, None)
            for group in (('plot',), ('core',), ('benchmark',), ('gateway', 'cn-gateway')):
                pending = [name for name in group if name in restart_targets]
                for name in pending:
                    # Compose may have changed the container even when its command fails.
                    attempted.append(name)
                    recreate(name)
                if pending:
                    wait_healthy(pending)
            for name in touched:
                actual=dict(v.split('=',1) for v in inspect(SERVICES[name][0])['Config']['Env'])
                for k,v in changes.get(name,{}).get('env',{}).items():
                    if actual.get(k)!=v: raise RuntimeError('environment not applied')
            def write_receipt():
                receipt={'id':m['id'],'status':'healthy','time':datetime.datetime.now(datetime.timezone.utc).isoformat(),'services':sorted(touched),'restartTargets':attempted,'backup':str(backup),'model_calls':0,'maintenance_held':keep}
                (backup/'receipt.json').write_text(json.dumps(receipt,indent=2))
                print(json.dumps(receipt),flush=True)

            finish(candidate_state, write_receipt=write_receipt)
        except BaseException:
            require_owner(MARKER, m['id'])
            if changed:
                for i,p in enumerate(modified): shutil.copy2(backup/str(i),p)
                for name in attempted:
                    recreate(name)
            finish(baseline)
            raise
        # The receiver retains its preflight hashes for every untouched file.
        return {str(p): candidate_state['configHashes'][p] for p in files}
    finally:
        lock.close()

if __name__ == '__main__':
    os.umask(0o077)
    parser=argparse.ArgumentParser();parser.add_argument('manifest');parser.add_argument('--apply',action='store_true');parser.add_argument('--keep-maintenance',action='store_true');args=parser.parse_args()
    try: main(json.loads(pathlib.Path(args.manifest).read_text()),args.apply,args.keep_maintenance)
    except Exception as e: print('Release stopped: '+str(e),file=sys.stderr);sys.exit(1)
