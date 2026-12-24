import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { MongoClient } from 'mongodb';
import { createPlusOps } from '../src/plus-ops.js';

export async function run(settle = false) {
  let mongoClient;
  try {
    const { values: args } = parseArgs({
      options: {
        env: { type: 'string' },
        actor: { type: 'string' },
        'confirm-namespace': { type: 'string' },
        ...(settle
          ? {
              apply: { type: 'boolean' },
              'dry-run': { type: 'boolean' },
              approval: { type: 'string' },
              'evidence-id': { type: 'string' },
              input: { type: 'string' },
            }
          : { details: { type: 'boolean' } }),
      },
    });
    const environment = args.env,
      namespace = args['confirm-namespace'];
    const uri = process.env.PLUS_OPS_MONGO_URI,
      name = process.env.PLUS_OPS_DB;
    if (
      !['live', 'sandbox'].includes(environment) ||
      !args.actor ||
      !uri ||
      !name ||
      (settle &&
        (!namespace || !args['evidence-id'] || !args.input || (args.apply && (args['dry-run'] || !args.approval))))
    )
      throw Error();
    mongoClient = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
    const ops = createPlusOps({
      db: mongoClient.db(name),
      mongoClient,
      environment,
      logger: { info: (line) => console.error(line) },
    });
    const result = settle
      ? await ops.reconcile(args.actor, {
          ...JSON.parse(await readFile(args.input, 'utf8')),
          confirmNamespace: namespace,
          evidenceId: args['evidence-id'],
          approval: args.approval,
          apply: args.apply === true,
        })
      : await ops.inspect(args.actor, namespace, { details: args.details === true });
    console.log(JSON.stringify(result, null, 2));
  } catch {
    console.error('PLUS_OPS_REFUSED_OR_UNAVAILABLE');
    process.exitCode = 1;
  } finally {
    await mongoClient?.close();
  }
}
