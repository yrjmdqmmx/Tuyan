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

export function domesticDownload(request, principal) {
  if (!principal.userId) throw fail(401,'SIGN_IN_REQUIRED');
  const {watermarkMode = 'none', format} = request.body;
  if (watermarkMode === 'explicit') {
    if (!['original','png','jpeg','jpg','tiff','svg'].includes(format)) throw fail(400,'UNSUPPORTED_WATERMARK_FORMAT');
    return {auditedDownload:true, watermarkMode};
  }
  if (watermarkMode !== 'none') throw fail(400,'INVALID_WATERMARK_MODE');
  if (request.body.confirmedNoWatermark !== true) throw fail(400,'DOWNLOAD_CONFIRMATION_REQUIRED');
  // Express applies the deployment's trust proxy policy. Ignore client JSON IPs.
  if (!isIP(request.ip)) throw fail(503,'DOWNLOAD_ADDRESS_UNAVAILABLE');
  return {auditedDownload:true, watermarkMode, confirmedNoWatermark:true};
}

export async function recordDownload(auth, request, principal, result) {
  if (result.status < 200 || result.status >= 300 || result.data?.code) return result;
  const { identity, file } = result.data || {};
  // An older Core may ignore the new option. Never serve its clean file here.
  if (request.body.watermarkMode === 'explicit') {
    if (!file?.base64 || result.data.watermarkMode !== 'explicit') throw fail(503,'EXPLICIT_MARK_UNAVAILABLE');
    delete result.data.identity;
    return result;
  }
  if (!file?.base64 || !identity?.jobId || !identity.produceId || !identity.assetId || !auth.downloadAudit)
    throw fail(503,'DOWNLOAD_AUDIT_UNAVAILABLE');
  try {
    await auth.downloadAudit({
      userId:String(principal.userId), jobId:identity.jobId, produceId:identity.produceId, assetId:identity.assetId,
      watermarkMode:'none', confirmedNoWatermark:true, ip:request.ip,
    });
  } catch {
    throw fail(503,'DOWNLOAD_AUDIT_UNAVAILABLE');
  }
  delete result.data.identity;
  return result;
}
