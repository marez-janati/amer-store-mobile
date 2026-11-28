/* =============================================================================
   AMER STORE mobile - lecture camera (codes-barres et QR)
   -----------------------------------------------------------------------------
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

/**
 * Demarre la camera et appelle onCode(valeur) au premier code reconnu.
 * Renvoie false si aucun lecteur n'est disponible sur ce telephone.
 */
export async function start(video, kind, onCode) {
  stop();
  if (!supported()) {
    throw new Error("Ce navigateur ne donne pas acces a la camera (HTTPS necessaire).");
  }
  const formats = kind === "qr" ? ["qr_code"] : BARCODE_FORMATS;
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });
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

export function stop() {
  if (!current) return;
  current.alive = false;
  try { current.stream.getTracks().forEach((track) => track.stop()); } catch (_) { /* deja arrete */ }
  current = null;
}
