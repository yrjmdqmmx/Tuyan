import { isIP } from 'node:net';

// Six consecutive calendar months can exceed 180 days. The collection is
// append-only to the application. Only MongoDB expires records, after 186 days.
export const DOWNLOAD_RETENTION_SECONDS = 186 * 86400;
const fail = (status, message) => Object.assign(Error(message), { status });

export async function createDownloadAudit(db) {
  const collection = db.collection('downloadAuditLogs');
  await collection.createIndex({ createdAt: 1 }, { expireAfterSeconds: DOWNLOAD_RETENTION_SECONDS });
  await collection.createIndex({ userId: 1 });
  return async entry => {
    const timestamp = new Date();
    await collection.insertOne({ ...entry, timestamp, createdAt: timestamp }, { writeConcern: { w: 'majority' } });
  };
}

export function requireDownloadConfirmation(request, principal) {
  if (!principal.userId) throw fail(401,'SIGN_IN_REQUIRED');
  if (request.body.confirmedNoWatermark !== true) throw fail(400,'DOWNLOAD_CONFIRMATION_REQUIRED');
  // Express applies the deployment's trust proxy policy. Ignore client JSON IPs.
  if (!isIP(request.ip)) throw fail(503,'DOWNLOAD_ADDRESS_UNAVAILABLE');
}

export async function recordDownload(auth, request, principal, result) {
  if (result.status < 200 || result.status >= 300 || result.data?.code) return result;
  const { identity, file } = result.data || {};
  if (!file?.base64 || !identity?.jobId || !identity.produceId || !identity.assetId || !auth.downloadAudit)
    throw fail(503,'DOWNLOAD_AUDIT_UNAVAILABLE');
  const {action,resultId} = request.body;
  const assetId = action === 'exportFigure' && typeof resultId === 'string' && /^[a-f0-9]{64}$/.test(resultId)
    ? resultId : identity.assetId;
  try {
    await auth.downloadAudit({
      userId:String(principal.userId), jobId:identity.jobId, produceId:identity.produceId, assetId,
      watermarkMode:'none', confirmedNoWatermark:true, ip:request.ip,
    });
  } catch {
    throw fail(503,'DOWNLOAD_AUDIT_UNAVAILABLE');
  }
  delete result.data.identity;
  return result;
}
