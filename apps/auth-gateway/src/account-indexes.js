// No implicit legacy migration: whitespace/collisions must be reviewed before
// creating the unique index. The index also closes concurrent-signup races.
export function normalizeAccountInput(input) {
  return typeof input.email === 'string' ? { ...input, email: input.email.trim().toLowerCase() } : input;
}
export async function ensureAccountIndexes(db) {
  const users = db.collection('user');
  const rows = await users.find({}, { projection: { email: 1 } }).toArray();
  const seen = new Set();
  for (const row of rows) {
    const email = String(row.email || '');
    const normalized = email.trim().toLowerCase();
    if (!normalized || email !== normalized || seen.has(normalized)) {
      throw new Error('AUTH_EMAIL_INDEX_REVIEW_REQUIRED');
    }
    seen.add(normalized);
  }
  await users.createIndex({ email: 1 }, { name: 'auth_email_unique_v1', unique: true, collation: { locale: 'en', strength: 2 } });
  await users.createIndex({ createdAt: -1, _id: -1 });
  await db.collection('sessionReadRateLimit').createIndex({ expiresAt: 1 }, { name: 'session_read_rate_expiry', expireAfterSeconds: 0 });
  await db.collection('workspaceExecutions').createIndex({ userId: 1, jobId: 1 });
  await db.collection('workspaceTaskDeletions').createIndex({ userId: 1 });
  await db.collection('workspaceResults').createIndex({ library: 1, base64: 1 }, {
    partialFilterExpression: { library: true, base64: { $exists: true } },
  });
  await db.collection('account').createIndex({ userId: 1 });
  await db.collection('session').createIndex({ userId: 1, createdAt: -1 });
  await db.collection('accountVerificationTokens').createIndex({ expiresAt: 1 }, { name: 'account_verification_expiry', expireAfterSeconds: 0 });
  await db.collection('accountEmailChanges').createIndex({ expiresAt: 1 }, { name: 'account_email_change_expiry', expireAfterSeconds: 0 });
  await db.collection('accountDeletionOperations').createIndex({ status: 1, nextAttemptAt: 1 }, { name: 'account_deletion_recovery' });
}
