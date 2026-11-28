/* =============================================================================
   AMER STORE mobile - lecture des codes sur une photo
   -----------------------------------------------------------------------------
   Un seul chemin, volontairement : la photo prise avec l'appareil photo du
   telephone (champ <input capture="environment">). Il n'y a AUCUNE autorisation
   a demander au navigateur, donc plus jamais de message du genre
   "Ce site ne peut pas demander votre autorisation" : c'est l'application photo
   du telephone qui prend la photo, comme pour n'importe quelle image.

   La lecture du code se fait ensuite sur la photo, avec l'API native
   BarcodeDetector (Chrome Android). Si elle manque (iPhone, Firefox), on le dit
   clairement et l'utilisateur tape le code a la main : le reste de
   l'application continue de fonctionner.
   ============================================================================= */

const BARCODE_FORMATS = [
  "ean_13", "ean_8", "upc_a", "upc_e",
  "code_128", "code_39", "code_93", "itf", "codabar",
];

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
  const formats = kind === "qr" ? ["qr_code"] : BARCODE_FORMATS;
  const detector = await makeDetector(formats);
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
