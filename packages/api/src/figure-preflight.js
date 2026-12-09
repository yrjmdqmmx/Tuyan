import { fetchJson } from './client.js';

export function preflightFigureRequest(apiBase, payload, { signal, accountId } = {}) {
  return fetchJson(apiBase.replace(/\/+$/, '') + '/paperbanana-api', {
    method: 'POST',
    credentials: 'include',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'X-Tuyan-Figure-Export': '1',
      ...(accountId ? { 'X-Workspace-Account': accountId } : {})
    },
    body: JSON.stringify({ ...payload, action: 'preflightFigure' })
  });
}
