/* =============================================================================
   AMER STORE mobile - lecture des codes a la camera
   -----------------------------------------------------------------------------
   Deux chemins, dans cet ordre :

   1. CAMERA EN DIRECT (Chrome Android) : getUserMedia + BarcodeDetector. La
      camera s'ouvre tout de suite et la lecture se fait en continu : plus
      besoin de prendre une photo, et plus besoin d'appuyer sur un bouton.

   2. SECOURS PHOTO (<input capture="environment">) pour les telephones qui ne
      savent pas lire en direct (iPhone, Firefox) ou quand la camera est
      refusee : l'application photo du telephone prend la photo, il n'y a
      aucune autorisation navigateur a demander.

   POINT CRITIQUE (erreur "Ce site ne peut pas demander votre autorisation,
   fermez les bulles ou surcouches des autres applications") :
   1. openCamera() doit etre appele PENDANT le geste de l'utilisateur, avant
      tout await. Si la demande part apres une attente (reseau, animation...),
      Chrome refuse d'afficher la demande.
   2. Cette erreur vient aussi d'ANDROID lui-meme : quand une bulle (Messenger,
      WhatsApp, traducteur, enregistreur d'ecran...) ou une surcouche
      ("Affichage par-dessus d'autres applications", filtre d'ecran, Quick Ball)
      est active, le systeme interdit d'afficher la demande de permission.
      Aucun code ne peut lever ce blocage : on explique donc les etapes exactes
      a l'utilisateur, et le secours photo reste disponible (l'application
      photo du telephone n'a besoin d'aucune autorisation navigateur).
   Les erreurs de camera sont traduites en messages clairs pour l'utilisateur.
   ============================================================================= */

const BARCODE_FORMATS = [
  "ean_13", "ean_8", "upc_a", "upc_e",
  "code_128", "code_39", "code_93", "itf", "codabar",
];

const detectors = new Map();

let stream = null;
let streamKind = "";
let pending = null;
let generation = 0;

export function hasNativeDetector() {
  return "BarcodeDetector" in window;
}

/** Camera en direct + lecture native : les deux sont necessaires. */
export function canScanLive() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && hasNativeDetector());
}

function formatsFor(kind) {
  return String(kind) === "qr" ? ["qr_code"] : BARCODE_FORMATS;
}

async function makeDetector(kind) {
  if (!hasNativeDetector()) return null;
  try {
    const formats = formatsFor(kind);
    const available = await window.BarcodeDetector.getSupportedFormats();
    const usable = formats.filter((format) => available.includes(format));
    if (!usable.length) return null;
    return new window.BarcodeDetector({ formats: usable });
  } catch (_) {
    return null;
  }
}

async function getDetector(kind) {
  const key = String(kind);
  if (detectors.has(key)) return detectors.get(key);
  const detector = await makeDetector(kind);
  detectors.set(key, detector);
  return detector;
}

/**
 * Ce que le navigateur pense de l'autorisation camera : "granted", "prompt",
 * "denied" (refus memorise : il faut passer par les reglages du site) ou
 * "unknown" (navigateur qui ne sait pas repondre).
 */
async function permissionState() {
  try {
    if (!navigator.permissions || !navigator.permissions.query) return "unknown";
    const status = await navigator.permissions.query({ name: "camera" });
    return status.state || "unknown";
  } catch (_) {
    return "unknown";
  }
}

const STEPS_OVERLAY = [
  "Fermez les bulles et widgets flottants : Messenger, WhatsApp, traducteur, enregistreur d'écran, lampe rapide…",
  "Paramètres › Applications › Accès spéciaux › Affichage par-dessus d'autres applications : coupez-le pour ces applications.",
  "Revenez ici et appuyez sur « Réessayer » : Chrome affichera la demande.",
];

const STEPS_BLOCKED = [
  "Touchez l'icône 🔒 (ou ⓘ) à gauche de l'adresse du site.",
  "Ouvrez « Autorisations » puis « Caméra », et choisissez « Autoriser ».",
  "Si la caméra n'apparaît pas : « Réinitialiser les autorisations », puis rechargez la page.",
];

/**
 * NotAllowedError cache deux causes tres differentes :
 * - refus memorise par le navigateur : il faut autoriser la camera pour le site ;
 * - sinon, Android a bloque l'affichage de la demande (bulle ou surcouche).
 */
async function notAllowedError() {
  if ((await permissionState()) === "denied") {
    return Object.assign(new Error("La caméra est bloquée pour ce site."), {
      code: "blocked",
      hint: "Le navigateur garde en mémoire un refus pour cette adresse : il ne redemandera rien tant que vous ne l'autorisez pas.",
      steps: STEPS_BLOCKED,
    });
  }
  return Object.assign(new Error("Chrome n'a pas pu afficher la demande d'autorisation."), {
    code: "overlay",
    hint: "Une bulle ou une surcouche d'une autre application empêche Android d'afficher la demande. « Réessayer » ne peut pas marcher tant qu'elle est active.",
    steps: STEPS_OVERLAY,
  });
}

/** Traduit une erreur getUserMedia en message utile sur le terrain. */
function cameraError(error) {
  const name = (error && error.name) || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return Object.assign(new Error("Le navigateur n'a pas autorisé la caméra."), {
      code: "overlay",
      hint: "Android a empêché l'affichage de la demande de permission.",
      steps: STEPS_OVERLAY,
    });
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") {
    return Object.assign(new Error("Aucune caméra utilisable sur ce téléphone."), {
      code: "nocamera",
      hint: "Utilisez « Prendre une photo du code » : l'application photo du téléphone marche toujours.",
    });
  }
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") {
    return Object.assign(new Error("La caméra est déjà utilisée par une autre application."), {
      code: "busy",
      hint: "Fermez les autres applications qui utilisent la caméra (appareil photo, visio…), puis appuyez sur « Réessayer ».",
    });
  }
  return Object.assign(new Error((error && error.message) || "La caméra n'a pas pu s'ouvrir."), {
    code: "unknown",
    hint: "Vérifiez que la page est bien ouverte en https:// puis réessayez, ou prenez le code en photo.",
  });
}

function stopStream(target) {
  if (!target) return;
  try { target.getTracks().forEach((track) => track.stop()); } catch (_) { /* deja arretee */ }
}

/**
 * Ouvre la camera (ou reutilise celle qui est deja ouverte : c'est instantane).
 * A appeler directement dans le clic, sans await avant.
 */
export function openCamera(kind = "barcode") {
  const wanted = String(kind) === "qr" ? "qr" : "barcode";

  if (stream && streamKind === wanted && stream.getVideoTracks().some((track) => track.readyState === "live")) {
    return Promise.resolve(stream);
  }
  if (pending) return pending.promise.then(() => openCamera(wanted));
  if (stream) stopCamera();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return Promise.reject(cameraError({ name: "NotFoundError" }));
  }

  streamKind = wanted;
  const token = generation;
  pending = {
    kind: wanted,
    promise: navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    }).then((media) => {
      pending = null;
      if (token !== generation) {
        // L'ecran a ete ferme entre-temps : on ne garde pas la camera allumee.
        stopStream(media);
        throw Object.assign(new Error("Caméra fermée."), { code: "cancelled" });
      }
      stream = media;
      media.getVideoTracks().forEach((track) => {
        track.addEventListener("ended", () => {
          if (stream === media) { stream = null; streamKind = ""; }
        });
      });
      return media;
    }).catch(async (error) => {
      pending = null;
      if (streamKind === wanted) streamKind = "";
      if (error && error.code === "cancelled") throw error;
      const name = (error && error.name) || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
        throw await notAllowedError();
      }
      throw cameraError(error);
    }),
  };
  return pending.promise;
}

/** Coupe la camera (batterie, confidentialite). N'affecte pas un scan en cours. */
export function stopCamera() {
  generation += 1;
  streamKind = "";
  const current = stream;
  stream = null;
  stopStream(current);
}

/** Camera utilisable pour prendre la photo d'un produit (sans lecteur de codes). */
export function canTakePhoto() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

/**
 * Photo prise DANS la page, sans passer par l'application photo du telephone.
 * C'est immediat : aucun changement d'application, aucun aller-retour.
 * Renvoie un Blob JPEG.
 */
export async function capturePhoto(media, video, max = 1280, quality = 0.85) {
  // 1. ImageCapture : le telephone fournit un JPEG deja dans le bon sens.
  try {
    const track = media && media.getVideoTracks ? media.getVideoTracks()[0] : null;
    if (track && "ImageCapture" in window) {
      const blob = await new window.ImageCapture(track).takePhoto();
      if (blob && blob.size) return blob;
    }
  } catch (_) { /* certains telephones refusent : on passe au canvas */ }

  // 2. Canvas : on reprend exactement l'image affichee dans la video.
  const width = video && video.videoWidth;
  const height = video && video.videoHeight;
  if (!width || !height) {
    throw Object.assign(new Error("La caméra n'est pas encore prête."), { code: "notready" });
  }

  // Chrome Android livre souvent un flux paysage qu'il redresse a l'affichage :
  // on redresse pareil, sinon le produit ressort couche.
  const angle = Math.abs(Number(
    (window.screen && window.screen.orientation && window.screen.orientation.angle)
      || window.orientation || 0
  )) % 180;
  const rotate = width >= height && angle === 0;

  const scale = Math.min(1, max / Math.max(width, height));
  const drawWidth = Math.round(width * scale);
  const drawHeight = Math.round(height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = rotate ? drawHeight : drawWidth;
  canvas.height = rotate ? drawWidth : drawHeight;
  const context = canvas.getContext("2d");
  context.translate(canvas.width / 2, canvas.height / 2);
  if (rotate) context.rotate(Math.PI / 2);
  context.drawImage(video, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);

  return await new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Photo illisible."))),
      "image/jpeg",
      quality
    );
  });
}

/**
 * Lecture en continu sur l'element <video>. Renvoie une fonction d'arret.
 * Appelle onValue(texte) des qu'un code est lisible, puis s'arrete seul.
 */
export async function watch(video, kind, onValue) {
  const detector = await getDetector(kind);
  if (!detector) {
    throw Object.assign(new Error("Ce téléphone ne sait pas lire les codes en direct."), {
      code: "nodetector",
      hint: "Prenez le code en photo : cette lecture-là fonctionne sur tous les téléphones.",
    });
  }

  let stopped = false;
  let timer = 0;

  const step = async () => {
    if (stopped) return;
    if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
      try {
        const found = await detector.detect(video);
        const value = found && found.length ? String(found[0].rawValue || "").trim() : "";
        if (value) { stopped = true; onValue(value); return; }
      } catch (_) { /* image pas encore prete : on reessaie */ }
    }
    if (!stopped) timer = window.setTimeout(step, 80);
  };

  step();

  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Photo illisible.")); };
    image.src = url;
  });
}

/**
 * Lit un code sur une photo (barcode ou QR) et renvoie sa valeur.
 * Renvoie "" si la photo ne contient pas de code lisible.
 * Leve une erreur avec un `code` explicite si la lecture est impossible.
 */
export async function detectImage(file, kind) {
  if (!hasNativeDetector()) {
    throw Object.assign(
      new Error("Ce téléphone ne sait pas lire les codes sur une photo."),
      { code: "nodetector" }
    );
  }
  const detector = await getDetector(kind);
  if (!detector) {
    throw Object.assign(
      new Error("Lecture des codes indisponible sur ce téléphone."),
      { code: "nodetector" }
    );
  }

  const image = await loadImage(file);
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);

  // Deux essais : la photo reduite (rapide), puis l'originale (codes fins).
  for (const target of [canvas, image]) {
    try {
      const found = await detector.detect(target);
      const value = found && found.length ? String(found[0].rawValue || "").trim() : "";
      if (value) return value;
    } catch (_) { /* essai suivant */ }
  }
  return "";
}
