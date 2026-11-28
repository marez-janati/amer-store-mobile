/* =============================================================================
   AMER STORE mobile - appels au PC
   -----------------------------------------------------------------------------
   Le PC est joignable par un tunnel HTTPS (ngrok, Cloudflare...) ou, en
   developpement, directement. Le jeton d'appareil est envoye en "Bearer" :
   aucun cookie, donc aucun probleme de domaine croise.
   ============================================================================= */

import * as db from "./db.js";

export class ApiError extends Error {
  constructor(message, status = 0, payload = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

const state = { base: "", token: "" };

export async function loadSession() {
  state.base = (await db.kvGet("api_base", "")) || "";
  state.token = (await db.kvGet("token", "")) || "";
  return { ...state };
}

export function base() { return state.base; }
export function isPaired() { return Boolean(state.base && state.token); }

/** Normalise une adresse de PC : https://... sans slash final. */
export function cleanBase(url) {
  let value = String(url || "").trim();
  if (!value) return "";
  if (!/^https?:\/\//i.test(value)) value = "https://" + value;
  return value.replace(/\/+$/, "");
}

function headers(extra) {
  const result = Object.assign(
    {
      Accept: "application/json",
      // Le plan gratuit ngrok affiche une page d'avertissement aux navigateurs :
      // cet en-tete la contourne (nos appels ne sont pas des pages HTML).
      "ngrok-skip-browser-warning": "true",
    },
    extra || {}
  );
  if (state.token) result.Authorization = "Bearer " + state.token;
  return result;
}

export async function request(path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeout || 12000);
  try {
    const response = await fetch(state.base + path, {
      method: options.method || "GET",
      headers: headers(options.headers),
      body: options.body,
      signal: controller.signal,
      mode: "cors",
      cache: "no-store",
    });
    const text = await response.text();
    let payload = null;
    if (text) {
      try { payload = JSON.parse(text); }
      catch (_) { payload = { detail: text.slice(0, 300) }; }
    }
    if (!response.ok) {
      throw new ApiError(
        (payload && payload.detail) || "Erreur " + response.status,
        response.status,
        payload
      );
    }
    return payload;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error.name === "AbortError") throw new ApiError("Le PC ne repond pas (delai depasse).", 0);
    throw new ApiError("PC injoignable. Verifiez le reseau et le tunnel.", 0);
  } finally {
    clearTimeout(timeout);
  }
}

/** Test de joignabilite, sans authentification. */
export async function ping(customBase) {
  const target = cleanBase(customBase || state.base);
  if (!target) throw new ApiError("Adresse du PC manquante.", 0);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(target + "/m/api/ping", {
      headers: { Accept: "application/json", "ngrok-skip-browser-warning": "true" },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) throw new ApiError("Le PC repond mais refuse la connexion (" + response.status + ").", response.status);
    return await response.json();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError("PC injoignable.", 0);
  } finally {
    clearTimeout(timeout);
  }
}

/** Associe ce telephone au PC avec le code affiche dans Parametres. */
export async function pair(baseUrl, code, deviceName) {
  const target = cleanBase(baseUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(target + "/m/api/pair", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "ngrok-skip-browser-warning": "true",
      },
      body: JSON.stringify({ code: String(code || "").trim().toUpperCase(), device_name: deviceName }),
      signal: controller.signal,
      cache: "no-store",
    });
    const text = await response.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : null; } catch (_) { payload = { detail: text }; }
    if (!response.ok) {
      throw new ApiError((payload && payload.detail) || "Association refusee.", response.status, payload);
    }
    state.base = target;
    state.token = payload.token;
    await db.kvSet("api_base", target);
    await db.kvSet("token", payload.token);
    await db.kvSet("device", payload.device || { name: deviceName });
    return payload;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error.name === "AbortError") throw new ApiError("Le PC ne repond pas.", 0);
    throw new ApiError("PC injoignable. Verifiez l'adresse et le tunnel.", 0);
  } finally {
    clearTimeout(timeout);
  }
}

export async function forget() {
  state.base = "";
  state.token = "";
  await db.kvDel("api_base");
  await db.kvDel("token");
  await db.kvDel("device");
}

export async function bootstrap() {
  return request("/m/api/bootstrap");
}

export async function lookup(barcode) {
  return request("/m/api/lookup?barcode=" + encodeURIComponent(barcode));
}

/**
 * Le telephone sert de lecteur code-barres : le code part dans le panier du PC
 * (meme chemin que le lecteur du magasin).
 */
export async function scanToCart(code) {
  return request("/m/api/scan", {
    method: "POST",
    body: JSON.stringify({ code: String(code || "").trim() }),
    headers: { "Content-Type": "application/json" },
    timeout: 20000,
  });
}

export async function createProduct(draft, photo, idempotencyKey) {
  const form = new FormData();
  form.append("data", JSON.stringify(draft));
  if (photo) form.append("image", photo, "produit.jpg");
  return request("/m/api/products", {
    method: "POST",
    body: form,
    headers: { "Idempotency-Key": idempotencyKey },
    timeout: 60000,
  });
}

export async function updateProduct(productId, patch) {
  return request("/m/api/products/" + productId, {
    method: "PATCH",
    body: JSON.stringify(patch),
    headers: { "Content-Type": "application/json" },
    timeout: 20000,
  });
}
