import { isDeepStrictEqual } from 'node:util';
import { customCredentialEntry, resolveLibraryRoute } from './model-library.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

function requestMap(value) {
  if (value != null && (typeof value !== 'object' || Array.isArray(value)))
    throw fail(400, '无效的渠道配置。');
  return value;
}

export async function applyFigureCredentials({ action, body, userId, origin, origins, libraryStore }) {
  if (!Object.hasOwn(body, 'credentialSource')) return;
  const source = body.credentialSource;
  delete body.credentialSource;
  if (!userId) throw fail(401, 'SIGN_IN_REQUIRED');
  if (!origin || !origins.has(origin)) throw fail(403, 'INVALID_ORIGIN');
  const library = await libraryStore?.get(userId);
  if (!library || !Number.isSafeInteger(source?.libraryRevision) || source.libraryRevision !== library.revision)
    throw fail(409, '模型库已更新或不可用，请刷新配置后再提交。');

  let connection;
  if (action === 'decomposeImageLayers' && body.mode === 'ai-rgba-layers') {
    if (source.falConnectionId === undefined) return;
    connection = library.connections.find(c => c.id === source.falConnectionId && c.provider === 'fal' && c.scope === 'account' && !c.disabled);
    if (!connection) throw fail(400, '所选 fal 账号连接已失效，请重新选择。');
  } else {
    const usesMain = action === 'patchSvgElements' || (action === 'decomposeImageLayers' && ['text-extract', 'diagram-vectorize'].includes(body.mode));
    if (!usesMain || source.main === undefined) return;
    const selected = resolveLibraryRoute(library, source.main, 'main');
    const { route } = selected;
    if ([body.mainRoute, body.modelRoutes?.main].some(value => value !== undefined && !isDeepStrictEqual(value, route)))
      throw fail(409, '模型能力或连接已改变，请重新确认配置。');
    body.mainRoute = route;
    connection = selected.connection;
    if (connection.provider === 'minimax')
      body.providerRegions = { ...requestMap(body.providerRegions), minimax: connection.region };
    // The caller supplies browser keys. Core resolves TokenDance from the authenticated transport.
    if (connection.provider === 'tokendance' || connection.scope === 'browser') return;
    if (connection.scope !== 'account') throw fail(400, '连接保存范围无效。');
  }

  const apiKeys = requestMap(body.apiKeys);
  const key = await libraryStore.resolve(userId, connection.id, library.revision);
  if (typeof key !== 'string' || !key.trim()) throw fail(400, '当前连接缺少账号密钥。');
  const credential = connection.provider === 'custom'
    ? JSON.stringify({ [connection.id]: customCredentialEntry(connection, key) })
    : key;
  body.apiKeys = { ...apiKeys, [connection.provider]: credential };
}
