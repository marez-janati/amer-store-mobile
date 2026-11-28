/* =============================================================================
   AMER STORE mobile - interface
   -----------------------------------------------------------------------------
   Ecrans : association (QR du PC), accueil, nouveau produit, file d'envoi,
   reglages. Aucune dependance : le fichier est charge directement par le
   navigateur du telephone.
   ============================================================================= */

import * as db from "./db.js";
import * as api from "./api.js";
import * as sync from "./sync.js";
import * as scan from "./scan.js";

const state = {
  route: "pair",
  meta: null,
  products: [],
  drafts: [],
  sentToday: 0,
  online: null,
  pairing: { base: "", code: "" },
  photo: null,
  photoUrl: "",
  installEvent: null,
  busy: false,
  reachable: null,
  priceResult: null,
  appUrl: "",
  // Ecran « Scanner un article » : dernier article envoye au panier du PC.
  scanCard: null,
  scanCount: 0,
};

const $ = (selector, root = document) => root.querySelector(selector);

function esc(value) {
  return String(value === null || value === undefined ? "" : value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char]));
}

function money(value) {
  const decimals = state.meta && state.meta.decimals !== undefined ? Number(state.meta.decimals) : 3;
  const currency = (state.meta && state.meta.currency) || "DT";
  const number = Number(value || 0);
  return number.toFixed(decimals) + " " + currency;
}

function toast(message, kind = "") {
  const box = $("#toasts");
  if (!box) return;
  const element = document.createElement("div");
  element.className = "toast " + kind;
  element.textContent = message;
  box.appendChild(element);
  window.setTimeout(() => {
    element.style.opacity = "0";
    window.setTimeout(() => element.remove(), 260);
  }, 3200);
}

/* ------------------------------------------------------------ association -- */
async function deviceName() {
  let name = await db.kvGet("device_name", "");
  if (!name) {
    name = "Telephone " + Math.random().toString(36).slice(2, 6).toUpperCase();
    await db.kvSet("device_name", name);
  }
  return name;
}

function parsePairPayload(raw) {
  try {
    const url = new URL(raw, location.href);
    const params = new URLSearchParams(String(url.hash || "").replace(/^#/, ""));
    const base = params.get("h");
    const code = params.get("c");
    if (base && code) return { base: api.cleanBase(base), code: code.toUpperCase() };
  } catch (_) { /* pas un lien d'association */ }
  return null;
}

async function pairNow() {
  const base = api.cleanBase(state.pairing.base || ($("#p-base") ? $("#p-base").value : ""));
  const code = String(state.pairing.code || ($("#p-code") ? $("#p-code").value : "")).trim().toUpperCase();
  if (!base) { toast("Adresse du PC manquante.", "warn"); return; }
  if (!code) { toast("Code d'association manquant.", "warn"); return; }
  setBusy(true, "Association…");
  try {
    const info = await api.pair(base, code, await deviceName());
    history.replaceState(null, "", location.pathname + location.search);
    toast("Associé à " + ((info.shop && info.shop.name) || "AMER STORE"), "ok");
    await pullBootstrap();
    await refreshLocal();
    state.route = "home";
    state.online = true;
    render();
    sync.startAuto(progress, afterSync);
    flushNow();
  } catch (error) {
    toast(error.message || "Association impossible.", "err");
  } finally {
    setBusy(false);
  }
}

async function pullBootstrap() {
  try {
    const data = await api.bootstrap();
    await db.kvSet("meta", {
      shop: data.shop || {},
      currency: data.currency || "DT",
      decimals: data.decimals === undefined ? 3 : data.decimals,
      categories: data.categories || [],
      version: data.version || "",
      device: data.device || null,
      synced_at: Date.now(),
    });
    state.meta = await db.kvGet("meta", null);
    await db.productsReplace(data.products || []);
  } catch (error) {
    if (error.status !== 401) toast("Catalogue non mis a jour : " + error.message, "warn");
  }
}

/* ----------------------------------------------------------------- donnees -- */
async function refreshLocal() {
  state.products = await db.productsAll();
  state.drafts = await db.outboxAll();
  const today = new Date().toISOString().slice(0, 10);
  const counter = await db.kvGet("sent", { date: "", n: 0 });
  state.sentToday = counter.date === today ? counter.n : 0;
}

function setBusy(busy, note) {
  state.busy = busy;
  const chip = $("#net-text");
  if (note && chip) chip.textContent = note;
  if (busy) document.body.classList.add("busy");
  else document.body.classList.remove("busy");
}

function setChip(text, kind) {
  const chip = $("#net-chip");
  const label = $("#net-text");
  if (label) label.textContent = text;
  if (chip) {
    chip.classList.remove("on", "off");
    if (kind) chip.classList.add(kind);
  }
}

function progress(info) {
  setChip("envoi " + info.index + "/" + info.total, null);
}

function afterSync(result) {
  state.online = true;
  if (result && result.blocked) setChip("hors ligne", "off");
  else setChip("en ligne", "on");
  if (result && result.sent && result.sent.length) {
    const last = result.sent[result.sent.length - 1];
    toast("« " + last.name + " » enregistré sur le PC", "ok");
  }
  refreshLocal().then(() => {
    if (state.route === "home" || state.route === "drafts") render();
  });
}

async function flushNow() {
  if (!api.isPaired()) return;
  try {
    const result = await sync.flush(progress);
    afterSync(result);
  } catch (error) {
    setChip("hors ligne", "off");
  }
}

async function checkOnline() {
  if (!api.isPaired()) return;
  await desktopReady(true);
}

/* ------------------------------------------------------------------ ecrans -- */
function header() {
  const shop = (state.meta && state.meta.shop && state.meta.shop.name) || "AMER STORE";
  const device = (state.meta && state.meta.device && state.meta.device.name) || "telephone";
  const chipClass = state.online === false ? "off" : state.online ? "on" : "";
  const chipText = state.online === false ? "hors ligne" : state.online ? "en ligne" : "…";
  return `
  <div class="head">
    <div class="brand-mark">AM</div>
    <div class="grow">
      <div class="brand-name">${esc(shop)}</div>
      <div class="brand-sub">${esc(device)}</div>
    </div>
    <span class="chip ${chipClass}" id="net-chip"><span class="dot"></span><span id="net-text">${chipText}</span></span>
  </div>`;
}

function nav() {
  const pending = state.drafts.filter((item) => item.status !== "sent").length;
  const item = (route, glyph, label, badge) => `
    <button data-go="${route}" class="${state.route === route ? "active" : ""}">
      <span class="g" style="position:relative">${glyph}${badge ? `<span class="badge-count">${badge}</span>` : ""}</span>
      <span>${label}</span>
    </button>`;
  return `<nav class="nav">
    ${item("home", "⌂", "Accueil", 0)}
    ${item("scan", "📷", "Scanner", 0)}
    ${item("drafts", "⇪", "Envoyer", pending)}
    ${item("settings", "⚙", "Réglages", 0)}
  </nav>`;
}

function viewPair() {
  return `
  <div class="head">
    <div class="brand-mark">AM</div>
    <div class="grow">
      <div class="brand-name">AMER STORE</div>
      <div class="brand-sub">téléphone ↔ caisse</div>
    </div>
  </div>

  <div class="card">
    <h1>Associer le téléphone</h1>
    <p class="muted small">Sur le PC : ouvrez l'onglet <b>Téléphone</b> (le QR y est déjà affiché), puis scannez-le avec ce téléphone.</p>
    <button class="btn primary block" id="btn-scanqr">📷 Scanner le QR du PC</button>
  </div>

  <div class="card flat">
    <h2>Saisie manuelle</h2>
    <div class="field">
      <label for="p-base">Adresse du PC</label>
      <input id="p-base" value="${esc(state.pairing.base)}" placeholder="https://votre-tunnel.ngrok-free.app" autocomplete="off" spellcheck="false" inputmode="url">
    </div>
    <div class="field">
      <label for="p-code">Code affiché sur le PC</label>
      <input id="p-code" value="${esc(state.pairing.code)}" placeholder="ABC123" autocomplete="off" spellcheck="false" style="text-transform:uppercase;letter-spacing:5px;font-weight:800">
      <span class="hint">Le code change toutes les 2 minutes.</span>
    </div>
    <button class="btn block" id="btn-pair">Associer ce téléphone</button>
  </div>

  <p class="tiny muted center">Aucun compte, aucun service en ligne : les produits vont directement sur votre PC.</p>`;
}

function viewHome() {
  return `
  ${header()}

  ${state.online === false ? offlineCard() : ""}

  ${problemsHome()}

  <div class="hero">
    <button class="big-tile scan" data-go="scan">
      <span class="tile-ico">📷</span>
      <span class="tile-text">
        <span class="tile-title">Scanner un article</span>
        <span class="tile-sub">L'article va dans le panier du PC</span>
      </span>
    </button>
    <button class="big-tile add" data-go="new">
      <span class="tile-ico">＋</span>
      <span class="tile-text">
        <span class="tile-title">Ajouter un produit</span>
        <span class="tile-sub">Nom, prix et photo</span>
      </span>
    </button>
  </div>

  <div class="btn-row" style="margin-top:10px">
    <button class="btn grow" data-go="price">🔎 Vérifier un prix</button>
    <button class="btn grow" id="btn-refresh">Actualiser</button>
  </div>

  <div class="card">
    <div class="kv"><span>Envoyés aujourd'hui</span><span>${state.sentToday}</span></div>
    <div class="kv"><span>Produits sur le téléphone</span><span>${state.products.length}</span></div>
    <div class="kv"><span>PC</span><span>${state.online === false ? "ne répond pas" : state.online ? "joignable" : "vérification…"}</span></div>
  </div>

  <div class="card">
    <div class="field" style="margin-bottom:8px">
      <input id="q" placeholder="Rechercher un produit (nom ou code)…" autocomplete="off">
    </div>
    <div id="plist" class="list"></div>
  </div>`;
}

function offlineCard() {
  return `
  <div class="card warn-card">
    <b>Le PC ne répond pas</b>
    <p class="small" style="margin:6px 0 10px">Vérifiez que l'application AMER STORE est ouverte sur le PC (même réduite dans la barre des tâches) et que le téléphone a du réseau. Les produits déjà enregistrés sur le téléphone sont gardés.</p>
    <button class="btn sm block" id="btn-retry">Réessayer</button>
  </div>`;
}


/* ------------------------------------------------ scanner vers le panier -- */
/* Le telephone remplace le lecteur du magasin : chaque code envoye arrive
   dans la file de l'agent, exactement comme un scan du lecteur USB. */
function viewScan() {
  const card = state.scanCard;
  const count = state.scanCount;
  return `
  ${header()}
  <h1>Scanner un article</h1>
  <p class="muted small">Chaque code scanné ajoute l'article au panier du PC.</p>

  ${card && card.ok ? `
  <div class="card ok-card">
    <div class="ok-ico">✅</div>
    <div class="ok-title">${esc(card.product.name || "")}</div>
    <div class="ok-price">${money(card.product.price)}</div>
    <p class="small" style="margin:6px 0 0">Ajouté au panier du PC${count > 1 ? ` — ${count} articles scannés` : ""}.</p>
  </div>` : ""}

  ${card && card.missing ? `
  <div class="card warn-card">
    <b>Ce code n'est pas encore dans le magasin</b>
    <p class="small" style="margin:6px 0 10px">Code ${esc(card.code)} : créez la fiche, elle partira sur le PC.</p>
    <button class="btn block" id="btn-scan-add">＋ Ajouter ce produit</button>
  </div>` : ""}

  ${card && card.inactive ? `
  <div class="card warn-card">
    <b>Article désactivé sur le PC</b>
    <p class="small" style="margin:6px 0 10px">${esc((card.product && card.product.name) || "Cet article")} : réactivez-le dans Produits sur le PC pour le vendre.</p>
  </div>` : ""}

  <div class="card">
    <button class="btn primary big block" id="btn-scan-cart">📷 Scanner un article</button>
    <div class="field" style="margin-top:14px">
      <label for="f-scan-code">Ou tapez le code</label>
      <input id="f-scan-code" inputmode="numeric" autocomplete="off" placeholder="Code-barres">
    </div>
    <button class="btn block" id="btn-scan-code">Ajouter au panier</button>
  </div>

  <div class="card flat">
    <h2>Vérifier un prix</h2>
    <p class="small muted">Le même scan, mais sans rien ajouter au panier.</p>
    <button class="btn block" data-go="price">🔎 Vérifier un prix</button>
  </div>`;
}

async function handleCartCode(code) {
  const clean = String(code || "").trim();
  if (!clean) { toast("Tapez ou scannez un code.", "warn"); return; }
  setBusy(true, "ajout au panier…");
  try {
    const result = await api.scanToCart(clean);
    state.online = true;
    state.scanCount += 1;
    state.scanCard = { ok: true, product: (result && result.product) || {} };
    render();
    toast("Ajouté au panier", "ok");
    if (navigator.vibrate) { try { navigator.vibrate(60); } catch (_) { /* ignore */ } }
  } catch (error) {
    if (error.status === 404) {
      state.scanCard = { missing: true, code: clean };
      render();
      return;
    }
    if (error.status === 409) {
      state.scanCard = { inactive: true, product: (error.payload && error.payload.product) || {} };
      render();
      return;
    }
    if (error.status === 0) {
      state.online = false;
      setChip("hors ligne", "off");
      showProblem("Le PC ne répond pas", [
        "Le scan n'a pas été envoyé : sans le PC, aucun article ne peut entrer dans le panier.",
        "Vérifiez que l'application AMER STORE est ouverte sur le PC, puis réessayez.",
      ], [
        { label: "Réessayer", run: () => handleCartCode(clean) },
        { label: "Fermer", kind: "ghost" },
      ], "info");
      return;
    }
    toast(error.message || "Ajout impossible", "err");
  } finally {
    setBusy(false);
  }
}

/* ------------------------------------------------------- verifier un prix -- */
function viewPrice() {
  const result = state.priceResult;
  return `
  ${header()}
  <h1>Vérifier un prix</h1>
  <p class="muted small">Scannez le code : l'application vérifie d'abord que le PC répond, puis affiche le prix.</p>

  <div class="card">
    <button class="btn primary big block" id="btn-price-scan">📷 Scanner un code</button>
    <p class="tiny muted center" style="margin:10px 0 0">Pas de scanner ? Tapez le code ou cherchez par nom plus bas.</p>
  </div>

  ${result ? priceCard(result) : ""}

  <div class="card flat">
    <h2>Code à la main</h2>
    <div class="field" style="margin-bottom:10px">
      <input id="f-price-code" inputmode="numeric" autocomplete="off" placeholder="Code-barres">
    </div>
    <button class="btn block" id="btn-price-code">Voir le prix</button>
  </div>

  <div class="card">
    <h2>Par nom</h2>
    <div class="field" style="margin-bottom:8px">
      <input id="q" placeholder="Nom du produit…" autocomplete="off">
    </div>
    <div id="plist" class="list"></div>
  </div>`;
}

function priceCard(result) {
  if (result.found) {
    const product = result.product || {};
    return `
    <div class="card price-card">
      <div class="price-name">${esc(product.name || "")}</div>
      <div class="price-value">${money(product.price)}</div>
      <div class="kv"><span>Stock</span><span>${Number(product.stock || 0)} ${esc(product.unit || "")}</span></div>
      <div class="kv"><span>Code-barres</span><span>${esc(product.barcode || result.barcode || "—")}</span></div>
    </div>`;
  }
  return `
  <div class="card warn-card">
    <b>Ce code n'est pas encore sur le PC</b>
    <p class="small" style="margin:6px 0 10px">Code ${esc(result.barcode || "")} : aucun produit ne le porte.</p>
    <button class="btn block" id="btn-price-add">＋ Ajouter ce produit</button>
  </div>`;
}

async function lookupPrice(code) {
  const clean = String(code || "").trim();
  if (!clean) { toast("Tapez ou scannez un code.", "warn"); return; }
  setBusy(true, "recherche…");
  try {
    const result = await api.lookup(clean);
    state.reachable = true;
    state.online = true;
    state.priceResult = result && result.found
      ? { found: true, product: result.product, barcode: clean }
      : { found: false, barcode: clean };
    if (state.route !== "price") state.route = "price";
    render();
  } catch (error) {
    state.online = false;
    setChip("hors ligne", "off");
    showProblem("Prix indisponible", [
      "Le PC n'a pas répondu : le prix ne peut pas être vérifié.",
      "Vérifiez que l'application tourne sur le PC, puis réessayez.",
    ], [
      { label: "Réessayer", run: () => lookupPrice(clean) },
      { label: "Fermer", kind: "ghost" },
    ], "info");
  } finally {
    setBusy(false);
  }
}

function productRow(product) {
  return `
  <div class="item">
    <div class="ico">${product.image ? "🖼" : "📦"}</div>
    <div class="grow">
      <div class="main">${esc(product.name)}</div>
      <div class="sub">${esc(product.barcode || "sans code")} · stock ${Number(product.stock || 0)}</div>
    </div>
    <div class="price">${money(product.price)}</div>
  </div>`;
}

function viewDrafts() {
  const rows = state.drafts.map((item) => {
    const status = item.status === "duplicate" ? "err" : item.status === "error" ? "err" : "warn";
    const label = item.status === "duplicate" ? "code déjà utilisé" : item.status === "error" ? "à réessayer" : "en attente";
    const detail = item.status === "duplicate"
      ? (item.duplicate ? "Existe : " + esc(item.duplicate.name) : "Ce code existe déjà sur le PC.")
      : item.error ? esc(item.error) : esc(item.data.barcode || "sans code-barres");
    const actions = item.status === "duplicate"
      ? `<div class="btn-row" style="margin-top:8px">
           <button class="btn sm" data-dup="${item.id}">Ajouter au stock</button>
           <button class="btn sm danger" data-del="${item.id}">Supprimer</button>
         </div>`
      : `<div class="btn-row" style="margin-top:8px">
           <button class="btn sm" data-retry="${item.id}">Réessayer</button>
           <button class="btn sm danger" data-del="${item.id}">Supprimer</button>
         </div>`;
    return `
    <div class="item" style="display:block">
      <div style="display:flex;gap:10px;align-items:center">
        <div class="ico">${item.photo ? "🖼" : "📦"}</div>
        <div class="grow">
          <div class="main">${esc(item.data.name || "Sans nom")}</div>
          <div class="sub">${detail}</div>
        </div>
        <span class="badge ${status}">${label}</span>
      </div>
      ${actions}
    </div>`;
  }).join("");
  return `
  ${header()}
  <h1>File d'envoi</h1>
  <p class="muted small">Les produits enregistrés ici partent automatiquement dès que le PC est joignable.</p>
  <div class="card">
    <div class="btn-row" style="margin-bottom:10px">
      <button class="btn grow primary" id="btn-flush">Tout envoyer</button>
    </div>
    <div class="list">${rows || `<div class="empty">Aucun produit en attente.</div>`}</div>
  </div>`;
}

function viewSettings() {
  const meta = state.meta || {};
  const synced = meta.synced_at ? new Date(meta.synced_at).toLocaleString("fr-FR") : "jamais";
  return `
  ${header()}
  <h1>Réglages</h1>

  <div class="card">
    <div class="kv"><span>PC</span><span>${esc(api.base() || "non associé")}</span></div>
    <div class="kv"><span>Appareil</span><span>${esc((meta.device && meta.device.name) || "—")}</span></div>
    <div class="kv"><span>Catalogue mis à jour</span><span>${esc(synced)}</span></div>
    <div class="kv"><span>Version du PC</span><span>${esc(meta.version || "—")}</span></div>
    <div class="sep"></div>
    <div class="btn-row">
      <button class="btn grow" id="btn-test">Tester la connexion</button>
      <button class="btn grow" id="btn-sync">Actualiser le catalogue</button>
    </div>
  </div>

  <div class="card">
    <h2>Installation</h2>
    <p class="small muted">L'application s'installe depuis son adresse permanente, pas depuis le tunnel : c'est la seule adresse où Android accepte une vraie installation.</p>
    <button class="btn primary block" id="btn-install">Installer l'application</button>
    ${state.appUrl ? `<div class="kv"><span>Adresse d'installation</span><span style="word-break:break-all">${esc(state.appUrl)}</span></div>` : ""}
    ${installElsewhere() ? `<button class="btn block" id="btn-open-app" style="margin-top:8px">Ouvrir l'adresse d'installation</button>` : ""}
    <p class="tiny muted" style="margin-top:8px">Chrome ⋮ → « Installer l'application ». S'il ne propose que « Ajouter à l'écran d'accueil » : supprimez d'abord l'ancienne icône AMER de l'écran d'accueil, puis rouvrez cette page (iPhone : Partager → « Sur l'écran d'accueil »).</p>
  </div>

  <div class="card">
    <h2>Association</h2>
    <p class="small muted">L'adresse du PC est maintenant permanente : plus besoin de rescanner le QR après un redémarrage.
    « Réassocier » sert seulement si le téléphone a perdu l'association. Les produits en attente ne sont pas perdus.</p>
    <button class="btn block" id="btn-reassoc">Réassocier (QR du PC)</button>
    <div class="sep"></div>
    <button class="btn danger block" id="btn-forget">Oublier cet appareil</button>
  </div>

  <p class="tiny muted center">AMER STORE — application mobile<br>Les photos et les produits restent sur votre PC.</p>`;
}

function installElsewhere() {
  const target = String(state.appUrl || "").replace(/\/+$/, "");
  if (!target) return false;
  const here = (location.origin + location.pathname).replace(/\/+$/, "");
  return target !== here;
}

function viewNew() {
  const categories = (state.meta && state.meta.categories) || [];
  const units = ["pcs", "kg", "g", "L", "m", "paquet", "boîte"];
  return `
  <div class="head">
    <button class="btn sm ghost" id="btn-back">←</button>
    <div class="grow"><div class="brand-name">Nouveau produit</div><div class="brand-sub">photo · code · prix</div></div>
  </div>

  <div class="card" id="photo-area">${photoArea()}</div>

  <div class="card">
    <div class="field">
      <label for="f-barcode">Code-barres</label>
      <div class="btn-row" style="gap:8px">
        <input id="f-barcode" class="grow" inputmode="numeric" autocomplete="off" placeholder="Scanner ou saisir">
        <button class="btn" id="btn-scan" style="flex:0 0 auto">Scanner</button>
      </div>
      <span class="hint" id="bc-info"></span>
    </div>

    <div class="field">
      <label for="f-name">Désignation *</label>
      <input id="f-name" autocomplete="off" placeholder="Ex : Câble USB-C 1 m">
    </div>

    <div class="field-row">
      <div class="field"><label for="f-price">Prix de vente *</label><input id="f-price" inputmode="decimal" placeholder="0.000"></div>
      <div class="field"><label for="f-cost">Prix d'achat</label><input id="f-cost" inputmode="decimal" placeholder="0.000"></div>
    </div>

    <div class="field-row">
      <div class="field"><label for="f-stock">Quantité</label><input id="f-stock" inputmode="decimal" placeholder="0"></div>
      <div class="field"><label for="f-low">Seuil d'alerte</label><input id="f-low" inputmode="decimal" placeholder="3"></div>
    </div>

    <div class="field-row">
      <div class="field">
        <label for="f-cat">Catégorie</label>
        <select id="f-cat">
          <option value="">—</option>
          ${categories.map((category) => `<option value="${category.id}">${esc(category.name)}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <label for="f-unit">Unité</label>
        <select id="f-unit">${units.map((unit) => `<option value="${unit}">${unit}</option>`).join("")}</select>
      </div>
    </div>

    <div class="field">
      <label for="f-note">Note (optionnel)</label>
      <textarea id="f-note" rows="2" placeholder="Emplacement, couleur, fournisseur…"></textarea>
    </div>
  </div>

  <button class="btn primary big block sticky-save" id="btn-save">Enregistrer et envoyer</button>
  <p class="tiny muted center" style="margin-top:8px">Le produit est d'abord gardé sur le téléphone : rien n'est perdu si le PC est éteint.</p>`;
}

/* ------------------------------------------------------------------ rendu --- */
function render() {
  const app = $("#app");
  if (!app) return;
  if (state.route === "pair") { app.innerHTML = viewPair(); bindPair(); return; }
  if (state.route === "new") { app.innerHTML = viewNew(); bindNew(); return; }
  const body = state.route === "price" ? viewPrice()
    : state.route === "scan" ? viewScan()
      : state.route === "drafts" ? viewDrafts()
        : state.route === "settings" ? viewSettings() : viewHome();
  app.innerHTML = body + nav();
  bindShell();
  if (state.route === "home" || state.route === "price") renderProducts("");
}

function renderProducts(filter) {
  const box = $("#plist");
  if (!box) return;
  const needle = String(filter || "").toLowerCase();
  const list = state.products
    .filter((product) => !needle || String(product.name || "").toLowerCase().includes(needle) || String(product.barcode || "").includes(needle))
    .slice(0, 40);
  box.innerHTML = list.length
    ? list.map(productRow).join("")
    : `<div class="empty">Aucun produit${needle ? " pour cette recherche" : " en cache"}.</div>`;
}

function bindShell() {
  document.querySelectorAll("[data-go]").forEach((button) => {
    button.addEventListener("click", () => {
      const route = button.getAttribute("data-go");
      if (route === "new") openNew();
      else navigate(route);
    });
  });

  const refresh = $("#btn-refresh");
  if (refresh) refresh.addEventListener("click", async () => {
    refresh.disabled = true;
    await pullBootstrap();
    await flushNow();
    await checkOnline();
    await refreshLocal();
    render();
    refresh.disabled = false;
  });

  const retry = $("#btn-retry");
  if (retry) retry.addEventListener("click", async () => {
    retry.disabled = true;
    await checkOnline();
    render();
  });

  const priceScan = $("#btn-price-scan");
  if (priceScan) priceScan.addEventListener("click", () => scanWithDesktop("barcode", (value) => lookupPrice(value)));

  /* --- scanner vers le panier du PC ------------------------------------- */
  const scanCart = $("#btn-scan-cart");
  if (scanCart) scanCart.addEventListener("click", () => scanWithDesktop("barcode", (value) => handleCartCode(value)));

  const scanCode = $("#btn-scan-code");
  const scanCodeInput = $("#f-scan-code");
  if (scanCode) scanCode.addEventListener("click", () => handleCartCode(scanCodeInput ? scanCodeInput.value : ""));
  if (scanCodeInput) scanCodeInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); handleCartCode(scanCodeInput.value); }
  });

  const scanAdd = $("#btn-scan-add");
  if (scanAdd) scanAdd.addEventListener("click", () => {
    const code = state.scanCard && state.scanCard.code ? state.scanCard.code : "";
    openNew(code);
  });

  const priceCode = $("#btn-price-code");
  if (priceCode) priceCode.addEventListener("click", () => {
    const input = $("#f-price-code");
    lookupPrice(input ? input.value : "");
  });
  const priceCodeInput = $("#f-price-code");
  if (priceCodeInput) priceCodeInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); lookupPrice(priceCodeInput.value); }
  });

  const priceAdd = $("#btn-price-add");
  if (priceAdd) priceAdd.addEventListener("click", () => {
    openNew(state.priceResult && state.priceResult.barcode ? state.priceResult.barcode : "");
  });

  const search = $("#q");
  if (search) search.addEventListener("input", () => renderProducts(search.value));

  document.querySelectorAll("[data-retry]").forEach((button) => {
    button.addEventListener("click", async () => {
      await sync.retry(button.getAttribute("data-retry"));
      await flushNow();
      await refreshLocal();
      render();
    });
  });

  document.querySelectorAll("[data-del]").forEach((button) => {
    button.addEventListener("click", async () => {
      await sync.remove(button.getAttribute("data-del"));
      await refreshLocal();
      render();
    });
  });

  document.querySelectorAll("[data-dup]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await sync.applyDuplicate(button.getAttribute("data-dup"));
        toast("Stock mis à jour sur le PC", "ok");
      } catch (error) {
        toast(error.message || "Mise à jour impossible", "err");
      }
      await refreshLocal();
      render();
    });
  });

  const flush = $("#btn-flush");
  if (flush) flush.addEventListener("click", async () => {
    flush.disabled = true;
    await flushNow();
    await refreshLocal();
    render();
  });

  const test = $("#btn-test");
  if (test) test.addEventListener("click", async () => {
    setBusy(true, "test…");
    try {
      const info = await api.ping();
      setChip("en ligne", "on");
      toast("PC joignable — " + (info.app || "AMER STORE") + " " + (info.version || ""), "ok");
    } catch (error) {
      setChip("hors ligne", "off");
      toast(error.message || "PC injoignable", "err");
    } finally {
      setBusy(false);
    }
  });

  const syncButton = $("#btn-sync");
  if (syncButton) syncButton.addEventListener("click", async () => {
    syncButton.disabled = true;
    await pullBootstrap();
    await refreshLocal();
    toast("Catalogue actualisé", "ok");
    render();
  });

  const install = $("#btn-install");
  if (install) install.addEventListener("click", async () => {
    if (state.installEvent) {
      state.installEvent.prompt();
      state.installEvent = null;
      return;
    }
    showProblem("Installer l'application", [
      "Le navigateur n'a pas proposé l'installation directe.",
      "Android (Chrome) : menu ⋮ en haut à droite → « Installer l'application ». S'il n'y a que « Ajouter à l'écran d'accueil » : supprimez l'ancienne icône AMER, puis rouvrez cette page.",
      "iPhone (Safari) : bouton Partager → « Sur l'écran d'accueil ».",
    ], [{ label: "J'ai compris", kind: "ghost" }], "info");
  });

  const openApp = $("#btn-open-app");
  if (openApp) openApp.addEventListener("click", () => {
    if (!state.appUrl) return;
    if (!window.confirm("Ouvrir l'adresse d'installation ? Il faudra peut-être réassocier le téléphone (scanner le QR du PC).")) return;
    location.href = state.appUrl;
  });

  const reassoc = $("#btn-reassoc");
  if (reassoc) reassoc.addEventListener("click", () => {
    state.pairing = { base: "", code: "" };
    state.route = "pair";
    render();
  });

  const forget = $("#btn-forget");
  if (forget) forget.addEventListener("click", async () => {
    if (!window.confirm("Oublier cet appareil ? Les brouillons non envoyés restent sur le téléphone.")) return;
    sync.stopAuto();
    await api.forget();
    state.route = "pair";
    state.pairing = { base: "", code: "" };
    render();
  });
}

function navigate(route) {
  state.route = route;
  render();
}

function openNew(barcode) {
  state.photo = null;
  if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
  state.photoUrl = "";
  state.route = "new";
  render();
  if (barcode) {
    const field = $("#f-barcode");
    if (field) field.value = barcode;
  }
}

function bindPair() {
  const scanButton = $("#btn-scanqr");
  // Le QR d'association contient deja l'adresse du PC : inutile de la tester avant.
  if (scanButton) scanButton.addEventListener("click", () => startScan("qr", applyPairQr));

  const pairButton = $("#btn-pair");
  if (pairButton) pairButton.addEventListener("click", pairNow);
}

function bindNew() {
  const back = $("#btn-back");
  if (back) back.addEventListener("click", () => navigate("home"));

  bindPhotoControls();

  const scanButton = $("#btn-scan");
  if (scanButton) scanButton.addEventListener("click", () => scanWithDesktop("barcode", applyBarcode));

  const save = $("#btn-save");
  if (save) save.addEventListener("click", saveProduct);

  const price = $("#f-price");
  if (price) price.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); saveProduct(); }
  });
}

/* ------------------------------------------------------------------ photo --- */
function resizePhoto(file, max = 1280, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Photo illisible"))), "image/jpeg", quality);
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Photo illisible")); };
    image.src = url;
  });
}

/* ---------------------------------------------------------------- lecture --- */
let scannerOpen = false;
let scanKind = "barcode";
let scanHandler = null;
let scanWatch = null;
let cameraIdle = 0;

// Camera en veille : coupee des que l'application passe en arriere-plan.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { window.clearTimeout(cameraIdle); scan.stopCamera(); }
});
window.addEventListener("pagehide", () => scan.stopCamera());

/** Le PC repond-il ? Le telephone ne scanne que s'il peut vraiment agir. */
async function desktopReady(force) {
  if (!api.isPaired()) return false;
  if (state.reachable === true && !force) return true;
  setChip("vérification…", null);
  try {
    const info = await api.ping();
    state.reachable = true;
    state.online = true;
    if (info && info.app_url) state.appUrl = info.app_url;
    setChip("en ligne", "on");
    return true;
  } catch (_) {
    state.reachable = false;
    state.online = false;
    setChip("hors ligne", "off");
    return false;
  }
}

/**
 * Ouvre la camera EN DIRECT.
 * L'appel a getUserMedia part d'ici, donc dans le geste de l'utilisateur et
 * avant tout await : c'est ce qui evite le message bloquant de Chrome
 * « Ce site ne peut pas demander votre autorisation ».
 */
function startScan(kind, onValue) {
  if (!scan.canScanLive()) {
    openScanner(kind, onValue, null);
    return;
  }
  openScanner(kind, onValue, scan.openCamera(kind));
}

/**
 * Le PC est verifie EN MEME TEMPS que l'ouverture de la camera : le scan
 * demarre tout de suite, et si le PC ne repond pas on previent avant que
 * l'utilisateur ait perdu son temps.
 */
function scanWithDesktop(kind, onValue) {
  startScan(kind, onValue);
  desktopReady(true).then((ready) => {
    if (ready || !scannerOpen) return;
    closeScanner();
    scan.stopCamera();
    showProblem("Le PC ne répond pas", [
      "Le scan est inutile : sans le PC, le produit ne peut pas être enregistré et le prix ne peut pas être lu.",
      "Vérifiez que l'application AMER STORE est ouverte sur le PC (même réduite dans la barre des tâches) et que le téléphone a du réseau.",
    ], [
      { label: "Réessayer", run: () => scanWithDesktop(kind, onValue) },
      { label: "Fermer", kind: "ghost" },
    ], "info");
  });
}

function manualScanMarkup(kind) {
  if (kind === "qr") return "";
  return `
      <div class="sep"></div>
      <div class="field" style="margin-bottom:10px">
        <label for="scan-manual">Ou tapez le code à la main</label>
        <input id="scan-manual" inputmode="numeric" autocomplete="off" placeholder="Code-barres">
      </div>
      <button class="btn block" id="scan-manual-ok">Valider ce code</button>`;
}

const scanInputMarkup = `<input type="file" id="scan-input" accept="image/*" capture="environment" class="hidden">`;

/** Ecran "camera en direct" : la lecture se fait toute seule, sans photo. */
function liveScanMarkup(kind) {
  return `
    <div class="scanner">
      <video id="scan-video" playsinline muted autoplay></video>
      <div class="scan-frame"></div>
      <div class="scan-top"><button class="btn sm ghost" id="scan-close">Fermer</button></div>
      <p class="scan-status" id="scan-status">Ouverture de la caméra…</p>
      <div class="scan-alt">
        <button class="btn sm block" id="scan-photo">📷 Prendre une photo du code</button>
      </div>
      ${kind === "qr" ? "" : `
      <div class="scan-bar">
        <input id="scan-manual" class="scan-input" inputmode="numeric" autocomplete="off" placeholder="Ou tapez le code">
        <button class="btn sm" id="scan-manual-ok">OK</button>
      </div>`}
      ${scanInputMarkup}
    </div>`;
}

/** Ecran de secours : telephones sans lecture en direct (iPhone, Firefox). */
function photoScanMarkup(kind) {
  return `
    <div class="scan-help">
      <div class="scan-help-ico">📷</div>
      <h2>${kind === "qr" ? "Scanner le QR du PC" : "Scanner un code"}</h2>
      <p class="small">Ce téléphone ne sait pas lire les codes en direct : prenez le code en photo, il est lu tout de suite. Aucune autorisation n'est demandée.</p>
      <button class="btn primary big block" id="scan-photo">📷 Prendre la photo du code</button>
      <p class="tiny muted center" id="scan-note">Posez le code à plat, à 20 cm, bien éclairé.</p>
      ${manualScanMarkup(kind)}
      <button class="btn ghost block" id="scan-close">Fermer</button>
      ${scanInputMarkup}
    </div>`;
}

/**
 * Ecran d'erreur camera : on explique la cause exacte et on propose toujours
 * une issue. Quand Android bloque la demande d'autorisation (bulle, surcouche,
 * ou refus memorise), "Reessayer" ne sert a rien tout seul : les etapes sont
 * affichees, et la photo passe devant car elle ne demande aucune autorisation.
 */
function cameraScanMarkup(kind, error) {
  const message = (error && error.message) || "La caméra n'a pas pu s'ouvrir.";
  const hint = (error && error.hint) || "Prenez le code en photo : cette lecture fonctionne toujours.";
  const steps = (error && error.steps) || [];
  const stuck = !!(error && (error.code === "overlay" || error.code === "blocked"));
  const stepsMarkup = steps.length
    ? `<ol class="scan-steps">${steps.map((step) => `<li>${esc(step)}</li>`).join("")}</ol>`
    : "";
  const retryButton = `<button class="btn${stuck ? "" : " primary big"} block" id="scan-retry">Réessayer la caméra</button>`;
  const photoButton = `<button class="btn primary big block" id="scan-photo">📷 Prendre le code en photo</button>`;
  return `
    <div class="scan-help">
      <div class="scan-help-ico">📷</div>
      <h2>${stuck ? "Caméra bloquée par le téléphone" : "Caméra indisponible"}</h2>
      <p class="small">${esc(message)}</p>
      <p class="small muted">${esc(hint)}</p>
      ${stepsMarkup}
      ${stuck ? photoButton + retryButton : retryButton + photoButton}
      ${manualScanMarkup(kind)}
      <button class="btn ghost block" id="scan-close">Fermer</button>
      ${scanInputMarkup}
    </div>`;
}

function openScanner(kind, onValue, cameraPromise) {
  if (!scan.canScanLive()) { openPhotoScanner(kind, onValue); return; }
  const overlay = $("#overlay");
  if (!overlay) return;
  scanKind = kind;
  scanHandler = onValue || null;
  scannerOpen = true;
  window.clearTimeout(cameraIdle);
  overlay.classList.remove("hidden");
  overlay.innerHTML = liveScanMarkup(kind);
  bindScanner();
  attachCamera(cameraPromise || scan.openCamera(kind));
}

/** Secours photo : on libere la camera puis on passe par l'appareil photo. */
function openPhotoScanner(kind, onValue) {
  const overlay = $("#overlay");
  if (!overlay) return;
  scanKind = kind;
  scanHandler = onValue || null;
  scannerOpen = true;
  window.clearTimeout(cameraIdle);
  if (scanWatch) { scanWatch(); scanWatch = null; }
  // La camera du telephone doit etre libre, sinon l'application photo la
  // trouve occupee et refuse de s'ouvrir.
  scan.stopCamera();
  overlay.classList.remove("hidden");
  overlay.innerHTML = photoScanMarkup(kind);
  bindScanner();
}

/** Branche la camera sur la video, puis lance la lecture en continu. */
async function attachCamera(cameraPromise) {
  const status = $("#scan-status");
  try {
    const media = await cameraPromise;
    const video = $("#scan-video");
    if (!scannerOpen || !video) return;
    video.srcObject = media;
    const playing = video.play();
    if (playing && typeof playing.catch === "function") playing.catch(() => undefined);
    if (status) {
      status.textContent = scanKind === "qr"
        ? "Visez le QR code affiché sur le PC."
        : "Visez le code-barres : la lecture est automatique.";
    }
    const watcher = await scan.watch(video, scanKind, (value) => finishScan(value));
    if (!scannerOpen) { watcher(); return; }
    if (scanWatch) scanWatch();
    scanWatch = watcher;
  } catch (error) {
    if (!scannerOpen || !error || error.code === "cancelled") return;
    const overlay = $("#overlay");
    if (!overlay) return;
    overlay.innerHTML = cameraScanMarkup(scanKind, error);
    bindScanner();
  }
}

function bindScanner() {
  const close = $("#scan-close");
  if (close) close.addEventListener("click", closeScanner);

  const retry = $("#scan-retry");
  if (retry) retry.addEventListener("click", () => {
    const overlay = $("#overlay");
    if (!overlay) return;
    if (!scan.canScanLive()) { openScanner(scanKind, scanHandler, null); return; }
    // Nouvelle demande depuis un vrai appui : Chrome accepte de l'afficher.
    const camera = scan.openCamera(scanKind);
    retry.disabled = true;
    retry.textContent = "Nouvelle tentative…";
    overlay.innerHTML = liveScanMarkup(scanKind);
    bindScanner();
    attachCamera(camera);
  });

  const photo = $("#scan-photo");
  const input = $("#scan-input");
  if (photo && input) {
    photo.addEventListener("click", () => {
      if ($("#scan-video")) {
        openPhotoScanner(scanKind, scanHandler);
        const again = $("#scan-photo");
        if (again) again.click();
        return;
      }
      input.click();
    });
    input.addEventListener("change", () => onScanPhoto(input));
  }

  const manual = $("#scan-manual");
  const manualOk = $("#scan-manual-ok");
  if (manual && manualOk) {
    manualOk.addEventListener("click", () => {
      const value = manual.value.trim();
      if (!value) { manual.focus(); return; }
      finishScan(value);
    });
    manual.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); manualOk.click(); }
    });
  }
}

/** QR du PC : on associe directement, sans rien taper. */
function applyPairQr(value) {
  const parsed = parsePairPayload(value);
  if (!parsed) { toast("QR non reconnu. Scannez le QR affiché sur le PC.", "err"); return; }
  state.pairing = parsed;
  if (state.route === "pair") {
    const baseInput = $("#p-base");
    const codeInput = $("#p-code");
    if (baseInput) baseInput.value = parsed.base;
    if (codeInput) codeInput.value = parsed.code;
  }
  toast("QR lu, association…", "ok");
  pairNow();
}

/** Code-barres saisi par photo ou a la main. */
function applyBarcode(value) {
  const field = $("#f-barcode");
  if (field) field.value = value;
  checkBarcode(value);
}

async function onScanPhoto(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const note = $("#scan-note") || $("#scan-status");
  const button = $("#scan-photo");
  if (button) button.disabled = true;
  if (note) note.textContent = "Lecture de la photo…";
  try {
    const value = await scan.detectImage(file, scanKind);
    if (!value) {
      if (note) note.textContent = "Aucun code lisible sur cette photo. Rapprochez-vous, évitez le flou, puis réessayez.";
      input.value = "";
      if (button) button.disabled = false;
      return;
    }
    finishScan(value);
  } catch (error) {
    if (note) {
      note.textContent = (error.message || "Lecture impossible.")
        + (scanKind === "qr" ? "" : " Tapez le code à la main ci-dessous.");
    }
    // Le champ de saisie reste utilise : on ne bloque jamais l'utilisateur.
    input.value = "";
    if (button) button.disabled = false;
  }
}

function closeScanner() {
  scannerOpen = false;
  if (scanWatch) { scanWatch(); scanWatch = null; }
  const overlay = $("#overlay");
  if (overlay) {
    overlay.classList.add("hidden");
    overlay.innerHTML = "";
  }
  // La camera reste ouverte 20 s : rescanner ensuite est instantane.
  window.clearTimeout(cameraIdle);
  cameraIdle = window.setTimeout(() => { if (!scannerOpen) scan.stopCamera(); }, 20000);
}

/** Un code a ete lu (camera, photo) ou tape : on ferme et on rend la valeur. */
function finishScan(value) {
  const handler = scanHandler;
  scanHandler = null;
  if (scanWatch) { scanWatch(); scanWatch = null; }
  closeScanner();
  if (handler) handler(value);
}

async function checkBarcode(code) {
  const info = $("#bc-info");
  if (!info || !code) return;
  info.textContent = "";
  if (!api.isPaired()) return;
  try {
    const result = await api.lookup(code);
    if (result && result.found) {
      info.textContent = "Déjà sur le PC : " + result.product.name + " — l'enregistrement sera refusé, vous pourrez ajouter au stock.";
    } else {
      info.textContent = "Nouveau code.";
    }
  } catch (_) { /* silencieux : pas bloquant */ }
}

/* ------------------------------------------------------------------- save --- */
async function saveProduct() {
  if (state.busy) return;
  const value = (selector) => { const input = $(selector); return input ? input.value.trim() : ""; };
  const number = (selector) => { const raw = value(selector).replace(",", "."); const parsed = Number(raw); return raw === "" || Number.isNaN(parsed) ? 0 : parsed; };

  const draft = {
    name: value("#f-name"),
    barcode: value("#f-barcode"),
    price: number("#f-price"),
    cost: number("#f-cost"),
    stock: number("#f-stock"),
    low_stock: number("#f-low"),
    category_id: $("#f-cat") && $("#f-cat").value ? Number($("#f-cat").value) : null,
    unit: ($("#f-unit") && $("#f-unit").value) || "pcs",
    note: value("#f-note"),
  };

  if (!draft.name) { toast("La désignation est obligatoire.", "warn"); $("#f-name").focus(); return; }
  if (!(draft.price >= 0)) { toast("Prix de vente invalide.", "warn"); return; }

  const button = $("#btn-save");
  if (button) { button.disabled = true; button.textContent = "Enregistrement…"; }
  try {
    await sync.enqueue(draft, state.photo);
    toast("Produit enregistré sur le téléphone.", "ok");
    await refreshLocal();
    state.route = "home";
    render();
    await flushNow();
  } catch (error) {
    if (button) { button.disabled = false; button.textContent = "Enregistrer et envoyer"; }
    // Un echec d'enregistrement ne doit JAMAIS passer inapercu : on bloque
    // l'ecran avec une explication claire, et rien n'est perdu a l'ecran.
    showProblem("Le produit n'a PAS été enregistré", [
      "Rien n'est perdu : tout ce que vous avez tapé est encore à l'écran.",
      "Raison : " + ((error && error.message) || "la mémoire du téléphone est peut-être pleine."),
    ], [
      { label: "Réessayer", run: () => saveProduct() },
      { label: "Fermer", kind: "ghost" },
    ]);
  }
}

/* -------------------------------------------------- aide a l'ecran sauvegarde */
function photoArea() {
  const input = `<input type="file" id="photo-input" accept="image/*" capture="environment" class="hidden">`;
  if (!state.photoUrl) {
    // Aucun apercu vide : une seule grande action, comme sur un appareil photo.
    return `
      <button class="btn primary big block" id="btn-photo">📷 Prendre une photo</button>
      <p class="tiny muted center" style="margin:10px 0 0">Facultatif — mais une photo aide à reconnaître le produit.</p>
      ${input}`;
  }
  return `
    <div class="photo-taken"><img src="${state.photoUrl}" alt="Photo du produit"></div>
    <div class="btn-row" style="margin-top:10px">
      <button class="btn grow" id="btn-photo">🔄 Changer la photo</button>
      <button class="btn sm ghost" id="btn-photo-clear">Retirer</button>
    </div>
    ${input}`;
}

/* ------------------------------------------------- camera du produit ----- */
/* La photo se prend DANS la page : apercu direct + un bouton. Aucun passage
   par l'application photo du telephone, donc aucun aller-retour lent. */
let productMedia = null;

function productCameraMarkup() {
  return `
    <div class="camera-shot">
      <video id="shot-video" playsinline muted autoplay></video>
      <div class="scan-top"><button class="btn sm ghost" id="shot-close">Fermer</button></div>
      <p class="shot-hint" id="shot-hint">Ouverture de la caméra…</p>
      <div class="shot-bar">
        <button class="btn primary big block" id="shot-take">📷 Prendre la photo</button>
      </div>
    </div>`;
}

function openProductCamera() {
  const overlay = $("#overlay");
  if (!overlay) return;
  // getUserMedia part d'ici, donc dans le geste de l'utilisateur : la demande
  // de permission peut s'afficher, et une camera deja ouverte est reutilisee.
  const media = scan.openCamera("photo");
  productMedia = null;
  overlay.classList.remove("hidden");
  overlay.innerHTML = productCameraMarkup();
  bindProductCamera(media);
}

function closeProductCamera() {
  productMedia = null;
  const overlay = $("#overlay");
  if (overlay) { overlay.classList.add("hidden"); overlay.innerHTML = ""; }
  scan.stopCamera();
}

function bindProductCamera(media) {
  const video = $("#shot-video");
  const hint = $("#shot-hint");
  const take = $("#shot-take");
  const close = $("#shot-close");
  if (close) close.addEventListener("click", closeProductCamera);

  media.then((stream) => {
    if (!$("#shot-video")) { scan.stopCamera(); return; }
    productMedia = stream;
    video.srcObject = stream;
    const playing = video.play();
    if (playing && typeof playing.catch === "function") playing.catch(() => undefined);
    if (hint) hint.textContent = "Cadrez le produit, puis appuyez sur le bouton.";
  }).catch((error) => {
    if (error && error.code === "cancelled") return;
    closeProductCamera();
    const lines = [(error && error.message) || "La caméra n'a pas pu s'ouvrir."];
    if (error && error.hint) lines.push(error.hint);
    if (error && error.steps) lines.push(...error.steps);
    showProblem("Caméra indisponible", lines, [
      { label: "Réessayer", run: () => openProductCamera() },
      {
        label: "Utiliser l'appareil photo du téléphone",
        kind: "ghost",
        run: () => { const input = $("#photo-input"); if (input) input.click(); },
      },
    ]);
  });

  if (!take) return;
  take.addEventListener("click", async () => {
    if (!video || !productMedia) {
      if (hint) hint.textContent = "La caméra se prépare, une seconde…";
      return;
    }
    take.disabled = true;
    take.textContent = "Photo…";
    try {
      const shot = await scan.capturePhoto(productMedia, video);
      state.photo = await resizePhoto(shot);
      if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
      state.photoUrl = URL.createObjectURL(state.photo);
      closeProductCamera();
      paintPhotoArea();
    } catch (error) {
      take.disabled = false;
      take.textContent = "📷 Prendre la photo";
      if (hint) hint.textContent = (error && error.message) || "La photo n'a pas pu être prise.";
    }
  });
}

function paintPhotoArea() {
  const area = $("#photo-area");
  if (!area) return;
  area.innerHTML = photoArea();
  bindPhotoControls();
}

function bindPhotoControls() {
  const button = $("#btn-photo");
  const input = $("#photo-input");
  if (button && input) {
    // Camera dans la page : instantanee. L'application photo du telephone
    // (lente : elle change d'ecran) ne sert qu'en secours.
    button.addEventListener("click", () => {
      if (scan.canTakePhoto() && $("#overlay")) openProductCamera();
      else input.click();
    });
    input.addEventListener("change", async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      const label = button.textContent;
      button.disabled = true;
      button.textContent = "Préparation de la photo…";
      try {
        state.photo = await resizePhoto(file);
        if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
        state.photoUrl = URL.createObjectURL(state.photo);
        paintPhotoArea();
      } catch (error) {
        button.disabled = false;
        button.textContent = label;
        showProblem("La photo n'a pas pu être gardée", [
          "La photo est peut-être illisible ou trop lourde pour ce téléphone.",
          "Vous pouvez réessayer, ou enregistrer le produit sans photo.",
        ], [
          { label: "Reprendre la photo", run: () => input.click() },
          { label: "Continuer sans photo", kind: "ghost" },
        ]);
      }
    });
  }

  const clear = $("#btn-photo-clear");
  if (clear) clear.addEventListener("click", () => {
    state.photo = null;
    if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
    state.photoUrl = "";
    paintPhotoArea();
  });
}

function problemsHome() {
  const problems = state.drafts.filter((item) => item.status === "error" || item.status === "duplicate");
  if (!problems.length) return "";
  const plural = problems.length > 1;
  return `
  <div class="card warn-card">
    <b>${problems.length} produit${plural ? "s" : ""} n'${plural ? "ont" : "a"} pas pu être envoyé${plural ? "s" : ""}</b>
    <p class="small" style="margin:6px 0 10px">Ils sont gardés sur le téléphone : rien n'est perdu. Appuyez pour voir la raison.</p>
    <button class="btn sm block" data-go="drafts">Voir la file d'envoi</button>
  </div>`;
}

/* ------------------------------------------------- message tres visible ---- */
/**
 * Affiche un message plein ecran impossible a rater (erreur ou explication).
 * L'utilisateur doit appuyer sur un bouton pour continuer : aucune erreur
 * importante ne disparait toute seule.
 */
function showProblem(title, lines, actions, tone = "error") {
  const overlay = $("#overlay");
  if (!overlay) return;
  const buttons = (actions && actions.length ? actions : [{ label: "Fermer", kind: "ghost" }]);
  if (!buttons.some((action) => action.kind === "ghost")) buttons.push({ label: "Fermer", kind: "ghost" });
  overlay.classList.remove("hidden");
  overlay.innerHTML = `
    <div class="problem ${tone === "info" ? "info" : ""}">
      <div class="problem-ico">${tone === "info" ? "ℹ" : "!"}</div>
      <h2>${esc(title)}</h2>
      ${lines.map((line) => `<p class="small">${esc(line)}</p>`).join("")}
      <div class="problem-actions">
        ${buttons.map((action, index) => `<button class="btn ${action.kind || "primary"} block" data-problem="${index}">${esc(action.label)}</button>`).join("")}
      </div>
    </div>`;
  overlay.querySelectorAll("[data-problem]").forEach((element) => {
    element.addEventListener("click", () => {
      const action = buttons[Number(element.getAttribute("data-problem"))];
      overlay.classList.add("hidden");
      overlay.innerHTML = "";
      if (action && typeof action.run === "function") action.run();
    });
  });
}

/* ------------------------------------------------------------------ demarrage */
function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => undefined);
  });
}

function captureInstallPrompt() {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.installEvent = event;
  });
  window.addEventListener("appinstalled", () => {
    state.installEvent = null;
    toast("Application installée sur le téléphone.", "ok");
  });
}

async function boot() {
  await api.loadSession();
  state.meta = await db.kvGet("meta", null);
  await deviceName();

  const params = new URLSearchParams(String(location.hash || "").replace(/^#/, ""));
  const base = params.get("h");
  const code = params.get("c");
  if (base) state.pairing.base = api.cleanBase(base);
  if (code) state.pairing.code = code.toUpperCase();

  await refreshLocal();
  state.route = api.isPaired() ? "home" : "pair";
  render();
  registerServiceWorker();
  captureInstallPrompt();

  if (base && code) {
    await pairNow();
    return;
  }
  if (api.isPaired()) {
    sync.startAuto(progress, afterSync);
    checkOnline();
    flushNow();
  }
}

boot();

window.addEventListener("hashchange", () => {
  const params = new URLSearchParams(String(location.hash || "").replace(/^#/, ""));
  const base = params.get("h");
  const code = params.get("c");
  if (base && code) {
    state.pairing = { base: api.cleanBase(base), code: code.toUpperCase() };
    state.route = "pair";
    render();
    pairNow();
  }
});
