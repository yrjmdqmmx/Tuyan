export function parseList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function parseUserIds(value, name) {
  const ids = parseList(value);
  if (ids.some((id) => !/^[A-Za-z0-9._:-]{3,200}$/.test(id))) {
    throw new Error(`${name} must contain immutable user IDs`);
  }
  return new Set(ids);
}
