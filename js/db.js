/* =============================================================================
   AMER STORE mobile - stockage local (IndexedDB)
   -----------------------------------------------------------------------------
   Trois magasins :
     kv        reglages de l'appareil (adresse du PC, jeton, nom, cache)
     outbox    produits en attente d'envoi (avec la photo, en Blob)
     products  catalogue recu du PC (recherche hors ligne)
   ============================================================================= */

const NAME = "amer-mobile";
const VERSION = 1;

let opening = null;

function openDatabase() {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { keyPath: "id" });
      if (!db.objectStoreNames.contains("products")) db.createObjectStore("products", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

async function store(name, mode = "readonly") {
  const db = await openDatabase();
  return db.transaction(name, mode).objectStore(name);
}

function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/* ------------------------------------------------------------------- kv --- */
export async function kvGet(key, fallback = null) {
  const value = await done((await store("kv")).get(key));
  return value === undefined ? fallback : value;
}

export async function kvSet(key, value) {
  await done((await store("kv", "readwrite")).put(value, key));
}

export async function kvDel(key) {
  await done((await store("kv", "readwrite")).delete(key));
}

/* --------------------------------------------------------------- outbox --- */
export async function outboxAll() {
  const items = await done((await store("outbox")).getAll());
  return items.sort((a, b) => a.created_at - b.created_at);
}

export async function outboxPut(item) {
  await done((await store("outbox", "readwrite")).put(item));
}

export async function outboxDel(id) {
  await done((await store("outbox", "readwrite")).delete(id));
}

/* ------------------------------------------------------------- catalogue --- */
export async function productsAll() {
  const items = await done((await store("products")).getAll());
  return items.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "fr"));
}

export async function productsReplace(list) {
  const objectStore = await store("products", "readwrite");
  await done(objectStore.clear());
  for (const product of list || []) objectStore.put(product);
}

export async function productsPut(product) {
  if (!product || !product.id) return;
  await done((await store("products", "readwrite")).put(product));
}
