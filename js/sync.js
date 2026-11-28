/* =============================================================================
   AMER STORE mobile - file d'envoi
   -----------------------------------------------------------------------------
   Chaque produit est enregistre d'abord sur le telephone (IndexedDB), puis
   envoye au PC. La cle d'idempotence est l'identifiant local : un renvoi
   apres une coupure ne cree jamais de doublon cote PC.
   ============================================================================= */

import * as api from "./api.js";
import * as db from "./db.js";

let running = false;
let timer = null;

export function isRunning() { return running; }

export async function enqueue(draft, photo) {
  const item = {
    id: crypto.randomUUID(),
    data: draft,
    photo: photo || null,
    status: "pending",
    error: "",
    duplicate: null,
    tries: 0,
    created_at: Date.now(),
  };
  await db.outboxPut(item);
  return item;
}

async function bumpSentCounter(count) {
  const today = new Date().toISOString().slice(0, 10);
  const counter = await db.kvGet("sent", { date: "", n: 0 });
  await db.kvSet("sent", { date: today, n: (counter.date === today ? counter.n : 0) + count });
}

/**
 * Envoie tout ce qui est en attente. Retourne la liste des produits crees.
 * onProgress({ index, total, item }) permet d'afficher l'avancement.
 */
export async function flush(onProgress) {
  if (running) return { sent: [], blocked: false };
  running = true;
  const sent = [];
  let blocked = false;
  try {
    const items = (await db.outboxAll()).filter((item) => item.status !== "duplicate");
    let index = 0;
    for (const item of items) {
      index += 1;
      if (onProgress) onProgress({ index, total: items.length, item });
      try {
        const payload = await api.createProduct(item.data, item.photo, item.id);
        const product = (payload && payload.product) || payload;
        if (product && product.id) await db.productsPut(product);
        await db.outboxDel(item.id);
        sent.push(product);
      } catch (error) {
        if (error.status === 409) {
          await db.outboxPut(Object.assign({}, item, {
            status: "duplicate",
            error: "Ce code-barres existe deja sur le PC.",
            duplicate: (error.payload && error.payload.product) || null,
          }));
        } else if (error.status === 401) {
          await db.outboxPut(Object.assign({}, item, {
            status: "error",
            error: "Telephone non associe (ou associe a un autre PC). Reassociez-le.",
          }));
          blocked = true;
          break;
        } else if (error.status === 0) {
          await db.outboxPut(Object.assign({}, item, {
            status: "error",
            error: error.message,
            tries: (item.tries || 0) + 1,
          }));
          blocked = true;
          break;
        } else {
          await db.outboxPut(Object.assign({}, item, {
            status: "error",
            error: error.message,
            tries: (item.tries || 0) + 1,
          }));
        }
      }
    }
  } finally {
    running = false;
  }
  if (sent.length) await bumpSentCounter(sent.length);
  return { sent, blocked };
}

export async function retry(itemId) {
  const items = await db.outboxAll();
  const item = items.find((entry) => entry.id === itemId);
  if (!item) return;
  await db.outboxPut(Object.assign({}, item, { status: "pending", error: "" }));
}

export async function remove(itemId) {
  await db.outboxDel(itemId);
}

/** Transforme un brouillon "code deja utilise" en ajout de stock sur le PC. */
export async function applyDuplicate(itemId) {
  const items = await db.outboxAll();
  const item = items.find((entry) => entry.id === itemId);
  if (!item) return null;
  const target = item.duplicate;
  if (!target || !target.id) throw new Error("Produit existant inconnu.");
  const quantity = Number(item.data.stock) || 0;
  const payload = quantity > 0
    ? { stock_add: quantity, price: Number(item.data.price) || undefined }
    : { price: Number(item.data.price) || undefined };
  const result = await api.updateProduct(target.id, payload);
  await db.productsPut((result && result.product) || result);
  await db.outboxDel(itemId);
  return (result && result.product) || result;
}

/** Relance automatiquement quand le telephone revient en ligne. */
export function startAuto(onProgress, onTick) {
  stopAuto();
  const trigger = async () => {
    if (!api.isPaired()) return;
    const result = await flush(onProgress);
    if (onTick) onTick(result);
  };
  window.addEventListener("online", trigger);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) trigger();
  });
  timer = window.setInterval(() => {
    if (!document.hidden) trigger();
  }, 25000);
  window.__amerTrigger = trigger;
}

export function stopAuto() {
  if (timer) window.clearInterval(timer);
  timer = null;
}
