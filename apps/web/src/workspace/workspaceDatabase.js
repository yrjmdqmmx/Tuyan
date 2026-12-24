// A blocked IDBOpenDBRequest can still succeed after the caller has retried.
// Close that late connection too, or it can block the next schema upgrade.
export function workspaceDatabase(indexed, name, store, keyPath, unavailable, blocked) {
  let database;
  return function open() {
    if (!indexed) return Promise.reject(Error(unavailable));
    database ||= new Promise((resolve, reject) => {
      const request = indexed.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(store, { keyPath });
      request.onerror = () => reject(request.error);
      request.onblocked = () => {
        request.onsuccess = () => request.result.close();
        reject(Error(blocked));
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          database = null;
        };
        resolve(db);
      };
    }).catch(error => {
      database = null;
      throw error;
    });
    return database;
  };
}
