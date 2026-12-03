const SIGNATURE_MAX_BYTES = 240 * 1024;

const approxBytes = (dataUrl: string) => Math.floor(((dataUrl.length - dataUrl.indexOf(",") - 1) * 3) / 4);

/**
 * The signature as a PNG api-pos accepts (≤ 1200×400 and under its 256 KB limit), whether it was
 * drawn, saved or uploaded as a photo. Transparent stays transparent; photos shrink until they fit.
 */
export async function signatureAsPng(dataUrl: string): Promise<string> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The signature image could not be read."));
    img.src = dataUrl;
  });
  for (const [maxW, maxH] of [[1200, 400], [900, 300], [600, 200], [450, 150]]) {
    const scale = Math.min(1, maxW / image.naturalWidth, maxH / image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png");
    if (approxBytes(png) <= SIGNATURE_MAX_BYTES) return png;
  }
  throw new Error("The signature image is too large. Draw it on the pad instead.");
}
