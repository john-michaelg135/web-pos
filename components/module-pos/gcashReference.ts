// GCash transaction references (issue #28). The same canonical form as api-pos
// (Applications/GcashPayments/GcashReference.cs) is used for the availability check and the save:
// text, so leading zeroes survive; surrounding whitespace and the spaces GCash shows between digit
// groups dropped; letters upper-cased.

export const GCASH_REFERENCE_MIN = 6;
export const GCASH_REFERENCE_MAX = 40;

export function normalizeGcashReference(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\s+/g, "").toUpperCase();
}

/** Why a canonical reference can't be used, or null when it can. */
export function gcashReferenceProblem(canonical: string): string | null {
  if (!canonical) return "Enter the GCash reference number.";
  if (canonical.length < GCASH_REFERENCE_MIN || canonical.length > GCASH_REFERENCE_MAX)
    return `The GCash reference number must be ${GCASH_REFERENCE_MIN} to ${GCASH_REFERENCE_MAX} characters.`;
  if (!/^[0-9A-Z-]+$/.test(canonical)) return "Enter only the letters, digits and hyphens of the GCash reference number.";
  return null;
}

export type ReferenceAvailability = { reference: string; available: boolean };

/**
 * Asks api-pos whether the reference is unused. Throws when the answer can't be trusted (network,
 * server error), so the prompt shows "Unable to verify — retry" rather than guessing.
 */
export async function checkGcashReference(canonical: string, signal?: AbortSignal): Promise<ReferenceAvailability> {
  const response = await fetch(`/api/pos/order-entry/gcash-references/availability?reference=${encodeURIComponent(canonical)}`, {
    cache: "no-store",
    credentials: "same-origin",
    signal,
  });
  if (!response.ok) throw new Error(`Reference check failed (${response.status}).`);
  const data = (await response.json()) as Partial<ReferenceAvailability>;
  if (typeof data.reference !== "string" || typeof data.available !== "boolean") throw new Error("Unexpected answer.");
  return { reference: data.reference, available: data.available };
}

/** What the wallet-check prompt sends with its confirmation. */
export type GcashEvidence = { gcashReference: string; gcashReceiptReference: string };

/** A refusal from api-pos that names the input to fix ("reference", "receipt" or "payment"). */
export type GcashRefusal = { message: string; field?: string };

export function gcashRefusalOf(data: unknown): GcashRefusal | null {
  if (!data || typeof data !== "object") return null;
  const { message, field } = data as { message?: unknown; field?: unknown };
  if (typeof message !== "string") return null;
  return { message, field: typeof field === "string" ? field : undefined };
}
