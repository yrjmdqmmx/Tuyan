// Read-only overlay for stored snapshots predating rule-level exclusions.
// Do not patch archived definitions: their serialized bytes must stay stable.
export const legacyRuleMetadata = Object.freeze({
  'frontiers-format': Object.freeze({excludeStages:Object.freeze(['production'])}),
});
