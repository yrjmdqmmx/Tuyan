// An archive registers its policy dialect separately from its release date.
// Never alter historical journal definitions or persist a rewritten snapshot.
import * as v1 from './journal-catalog-v1.js';
import * as v2 from './journal-catalog-v2.js';
import * as v3 from './journal-catalog-v3.js';
import * as v4 from './journal-catalog-v4.js';
import * as v5 from './journal-catalog-v5.js';
import * as v6 from './journal-catalog-v6.js';
import * as v7 from './journal-catalog-v7.js';
import * as v8 from './journal-catalog-v8.js';
import * as v9 from './journal-catalog-v9.js';
import * as v10 from './journal-catalog-v10.js';
import * as v11 from './journal-catalog-v11.js';
import * as v12 from './journal-catalog-v12.js';
import * as v13 from './journal-catalog-v13.js';
import * as current from './journal-catalog-v14.js';
export {JOURNALS, JOURNAL_SOURCES, JOURNAL_VERSION, VERIFIED_ON} from './journal-catalog-v14.js';

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}
function archive(bundle, policySchemaVersion = bundle.policySchemaVersion ?? 3) {
  return [bundle.JOURNAL_VERSION, {
    journals:bundle.JOURNALS, sources:bundle.JOURNAL_SOURCES, policySchemaVersion,
  }];
}
export const JOURNAL_ARCHIVES = freeze(Object.fromEntries([
  archive(v1, 1), archive(v2, 2), archive(v3), archive(v4), archive(v5), archive(v6),
  archive(v7), archive(v8), archive(v9), archive(v10), archive(v11), archive(v12), archive(v13), archive(current),
]));
