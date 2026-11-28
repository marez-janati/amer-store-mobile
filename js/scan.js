/* =============================================================================
   AMER STORE mobile - lecture camera (codes-barres et QR)
   -----------------------------------------------------------------------------
   Deux chemins, pour que ca marche TOUJOURS :
   1. camera en direct (getUserMedia) quand le navigateur l'autorise ;
   2. photo du code prise avec l'appareil photo du telephone, puis lecture de
      la photo. Ce chemin passe par l'application photo du systeme : il ne
      demande aucune autorisation au navigateur, donc il fonctionne meme
      quand la camera "en direct" est bloquee.

   On utilise l'API native BarcodeDetector (Chrome Android) : aucune
   bibliotheque a telecharger. Si elle manque (iPhone, Firefox), l'appelant
   affiche la saisie manuelle : le reste de l'application continue de marcher.
   ============================================================================= */

const BARCODE_FORMATS = [
  "ean_13", "ean_8", "upc_a", "upc_e",
  "code_128", "code_39", "code_93", "itf", "codabar",
];

let current = null;

export function supported() {
  return Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

export function hasNativeDetector() {
  return "BarcodeDetector" in window;
}

/** Etat de l'autorisation camera : "granted", "denied", "prompt" ou "unknown". */
export async function permission() {
  try {
    if (!navigator.permissions || !navigator.permissions.query) return "unknown";
    const status = await navigator.permissions.query({ name: "camera" });
    return status.state || "unknown";
  } catch (_) {
    return "unknown";
  }
}

function cameraError(error) {
  const name = (error && error.name) || "";
  const code =
    name === "NotAllowedError" || name === "SecurityError" ? "denied"
      : name === "NotFoundError" || name === "OverconstrainedError" ? "nocamera"
        : name === "NotReadableError" ? "busy"
          : "unknown";
  const message = {
    denied: "La camera est bloquee pour ce site.",
    nocamera: "Aucune camera utilisable sur ce telephone.",
    busy: "La camera est deja utilisee par une autre application.",
    unknown: (error && error.message) || "Camera indisponible.",
  }[code];
  return Object.assign(new Error(message), { code, cause: error });
}

async function makeDetector(formats) {
  if (!hasNativeDetector()) return null;
  try {
    const available = await window.BarcodeDetector.getSupportedFormats();
    const usable = formats.filter((format) => available.includes(format));
    if (!usable.length) return null;
    return new window.BarcodeDetector({ formats: usable });
  } catch (_) {
    return null;
  }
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
 * Demarre la camera et appelle onCode(valeur) au premier code reconnu.
 * Renvoie false si aucun lecteur n'est disponible sur ce telephone.
 * Leve une erreur avec un `code` explicite si la camera est refusee.
 */
export async function start(video, kind, onCode) {
  stop();
  if (!supported()) {
    throw Object.assign(new Error("Ce navigateur ne donne pas acces a la camera."), { code: "unsupported" });
  }
  // Autorisation deja refusee : inutile d'insister, on propose la photo.
  if ((await permission()) === "denied") {
    throw Object.assign(new Error("La camera est bloquee pour ce site."), { code: "denied" });
  }

  const formats = kind === "qr" ? ["qr_code"] : BARCODE_FORMATS;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
  } catch (error) {
    throw cameraError(error);
  }

  video.srcObject = stream;
  video.setAttribute("playsinline", "");
  video.muted = true;
  await video.play().catch(() => undefined);

  const detector = await makeDetector(formats);
  const token = { stream, alive: true };
  current = token;
  if (!detector) {
    stop();
    return false;
  }

  const loop = async () => {
    while (token.alive) {
      try {
        const found = await detector.detect(video);
        const value = found && found.length ? String(found[0].rawValue || "").trim() : "";
        if (value) {
          stop();
          onCode(value);
          return;
        }
      } catch (_) { /* image suivante */ }
      await new Promise((resolve) => setTimeout(resolve, 140));
    }
  };
  loop();
  return true;
}

/**
 * Lit un code sur une photo prise avec l'appareil photo du telephone.
 * Renvoie la valeur trouvee, ou "" si la photo ne contient pas de code lisible.
 */
export async function detectImage(file, kind) {
  if (!hasNativeDetector()) {
    throw Object.assign(
      new Error("Ce telephone ne sait pas lire les codes sur une photo."),
      { code: "nodetector" }
    );
  }
  const formats = kind === "qr" ? ["qr_code"] : BARCODE_FORMATS;
  const detector = await makeDetector(formats);
  if (!detector) {
    throw Object.assign(
      new Error("Lecture des codes indisponible sur ce telephone."),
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

export function stop() {
  if (!current) return;
  current.alive = false;
  try { current.stream.getTracks().forEach((track) => track.stop()); } catch (_) { /* deja arrete */ }
  current = null;
}
