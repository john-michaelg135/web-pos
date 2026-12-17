// Issue #168: decode QR codes in the browser. Images and camera frames never leave the device: zxing-wasm runs
// locally and its .wasm file is served by web-pos itself (copied to public/vendor/zxing by scripts/copy-zxing-wasm.mjs),
// so not even the decoder is fetched from a CDN.

export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const ACCEPTED_IMAGE_LABEL = "JPG, PNG or WebP";
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGE_LABEL = "10 MB";
/** Larger photos are scaled down before decoding; a QR code is still readable at this size. */
const MAX_DECODE_EDGE = 2000;
/** Refuse images whose pixels alone would take ~200 MB to hold. */
const MAX_IMAGE_PIXELS = 50_000_000;

export const ZXING_WASM_PATH = "/vendor/zxing/zxing_reader.wasm";

export type ScanFailure =
  | "denied"
  | "no-camera"
  | "camera-busy"
  | "unsupported"
  | "insecure"
  | "decoder"
  | "file-type"
  | "file-size"
  | "unreadable-image"
  | "no-qr"
  | "several-qr";

export class ScanError extends Error {
  constructor(readonly failure: ScanFailure) {
    super(failure);
    this.name = "ScanError";
  }
}

export const SCAN_FAILURE_MESSAGES: Record<ScanFailure, string> = {
  denied: "Camera access was blocked. Allow the camera for this site in the browser's settings, or upload a photo of the QR code instead.",
  "no-camera": "No camera was found on this device. Upload a photo of the QR code, or continue without the verification link.",
  "camera-busy": "The camera couldn't start. It may be in use by another app: close it and try again, or upload a photo instead.",
  unsupported: "This browser can't use the camera here. Upload a photo of the QR code, or continue without the verification link.",
  insecure: "The camera only works on a secure (https) page. Upload a photo of the QR code, or continue without the verification link.",
  decoder: "The QR reader couldn't load. Check the connection and try again, or continue without the verification link.",
  "file-type": `That file type isn't supported. Choose a ${ACCEPTED_IMAGE_LABEL} image.`,
  "file-size": `That image is larger than ${MAX_IMAGE_LABEL}. Choose a smaller photo or crop it to the QR code.`,
  "unreadable-image": "That image couldn't be opened. Try another photo.",
  "no-qr": "No QR code was found in that image. Take a sharper, closer photo of the QR code and try again.",
  "several-qr": "More than one QR code was found. Crop the photo to the ID's QR code and try again.",
};

type Reader = typeof import("zxing-wasm/reader");
let reader: Promise<Reader> | null = null;

/** Loads the decoder on first use, from web-pos's own copy of the .wasm file. */
function loadReader(): Promise<Reader> {
  reader ??= import("zxing-wasm/reader")
    .then((mod) => {
      mod.prepareZXingModule({ overrides: { locateFile: (path: string) => (path.endsWith(".wasm") ? ZXING_WASM_PATH : path) } });
      return mod;
    })
    .catch((err) => {
      reader = null;
      throw err;
    });
  return reader;
}

/** The text of the single QR code in a frame, null when there is none. Throws "several-qr" or "decoder". */
export async function decodeQr(image: ImageData): Promise<string | null> {
  let results: Awaited<ReturnType<Reader["readBarcodes"]>>;
  try {
    const { readBarcodes } = await loadReader();
    results = await readBarcodes(image, { formats: ["QRCode"], tryHarder: true, maxNumberOfSymbols: 2 });
  } catch {
    throw new ScanError("decoder");
  }
  const found = results.filter((r) => r.isValid);
  if (found.length > 1) throw new ScanError("several-qr");
  return found[0]?.text ?? null;
}

/** Draws a frame or bitmap onto a canvas no larger than MAX_DECODE_EDGE and returns its pixels. */
export function pixelsOf(source: CanvasImageSource, width: number, height: number, canvas = document.createElement("canvas")): ImageData {
  const scale = Math.min(1, MAX_DECODE_EDGE / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new ScanError("unreadable-image");
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Checks a chosen file before anything reads it. */
export function imageFileProblem(file: File): ScanFailure | null {
  if (!(ACCEPTED_IMAGE_TYPES as readonly string[]).includes(file.type)) return "file-type";
  if (file.size > MAX_IMAGE_BYTES) return "file-size";
  if (file.size === 0) return "unreadable-image";
  return null;
}

/** Decodes the QR code in an uploaded image. The image stays in memory only while it is read. */
export async function decodeQrFromFile(file: File): Promise<string> {
  const problem = imageFileProblem(file);
  if (problem) throw new ScanError(problem);
  if (typeof createImageBitmap !== "function") throw new ScanError("unsupported");

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ScanError("unreadable-image");
  }
  let pixels: ImageData;
  try {
    if (bitmap.width * bitmap.height > MAX_IMAGE_PIXELS) throw new ScanError("file-size");
    pixels = pixelsOf(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
  const text = await decodeQr(pixels);
  if (text === null) throw new ScanError("no-qr");
  return text;
}

/** Why the camera can't be used here at all, before asking for permission. */
export function cameraUnavailable(): ScanFailure | null {
  if (typeof window !== "undefined" && window.isSecureContext === false) return "insecure";
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return "unsupported";
  return null;
}

/** getUserMedia's errors, in the cashier's terms. */
export function cameraFailure(err: unknown): ScanFailure {
  const name = err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return "denied";
    case "SecurityError":
      return "insecure";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return "no-camera";
    case "TypeError":
      return "unsupported";
    default:
      return "camera-busy";
  }
}

/** Stops every track of a stream: the camera light goes off. */
export function stopStream(stream: MediaStream | null | undefined) {
  stream?.getTracks().forEach((t) => t.stop());
}
