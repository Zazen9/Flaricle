/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

/* eslint-env worker */

let databaseName;
let factory;
let database;
let storage;
let cache;
let lastFactory;
let nested;
const key = new URL("marker", self.location.href).href;

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openDatabase(idb) {
  const request = idb.open(databaseName);
  request.onupgradeneeded = () => request.result.createObjectStore("markers");
  return result(request);
}

function readMarker(db) {
  return result(db.transaction("markers").objectStore("markers").get(key));
}

async function cacheMarker(handle) {
  const response = await handle.match(key);
  return response ? response.text() : undefined;
}

async function operate({ command, storeName, marker }) {
  switch (command) {
    case "open":
      databaseName = storeName;
      factory = indexedDB;
      lastFactory = factory;
      storage = caches;
      database = await openDatabase(factory);
      cache = await storage.open(databaseName);
      if (marker !== undefined) {
        if (
          (await readMarker(database)) !== undefined ||
          (await cache.match(key))
        ) {
          throw new Error(
            "Worker storage already contains a marker before seeding"
          );
        }
        const tx = database.transaction("markers", "readwrite");
        await new Promise((resolve, reject) => {
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
          tx.objectStore("markers").put(marker, key);
        });
        await cache.put(key, new Response(marker));
      }
      return null;
    case "updated":
      return indexedDB !== lastFactory;
    case "read": {
      lastFactory = indexedDB;
      const retainedFactoryDB = await openDatabase(factory);
      try {
        const freshDB = await openDatabase(indexedDB);
        try {
          return await Promise.all([
            readMarker(database),
            readMarker(retainedFactoryDB),
            readMarker(freshDB),
            cacheMarker(cache),
            cacheMarker(await storage.open(databaseName)),
            cacheMarker(await caches.open(databaseName)),
          ]);
        } finally {
          freshDB.close();
        }
      } finally {
        retainedFactoryDB.close();
      }
    }
    case "close":
      database?.close();
      return null;
    default:
      throw new Error("Unknown command " + command);
  }
}

self.onmessage = async ({ data }) => {
  try {
    const values = [await operate(data)];
    if (data.nest && data.command === "open") {
      nested = new Worker(self.location.href);
    }
    if (nested) {
      const reply = await new Promise((resolve, reject) => {
        nested.onmessage = event => resolve(event.data);
        nested.onerror = event => reject(new Error(event.message));
        nested.postMessage({ command: data.command, storeName: databaseName });
      });
      if (reply.error) {
        throw new Error(reply.error);
      }
      values.push(...reply.values);
      if (data.command === "close") {
        nested.terminate();
      }
    }
    self.postMessage({ values });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
