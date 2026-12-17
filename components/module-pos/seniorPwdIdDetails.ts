// Issue #168: what the cashier logs from a Senior Citizen or PWD ID, which is the name as printed (Last Name,
// First Name, Middle Initial) and the OSCA / PWD ID number, plus the optional verification link read from the
// ID's QR code. Reading the full details from a QR code would need the issuing government systems, so the QR
// code is only used for what it holds on its own: a verification link, or just the ID number. The link is saved
// with the sale and never opened or fetched by the POS.

import { idNumberError, type SeniorPwdIdType } from "./seniorPwdDiscount";

/** Letters, spaces, dots, hyphens and apostrophes, as on the ID ("Dela Cruz", "O'Neil", "Ma. Luisa"). */
const NAME = /^[A-Za-z][A-Za-z .'-]*$/;
export const MAX_NAME_LENGTH = 50;

export type NameField = "pwdLastName" | "pwdFirstName";

/** Why a last or first name can't be saved, or null. */
export function nameProblem(value: string): string | null {
  const v = value.trim();
  if (!v) return "Required";
  if (v.length > MAX_NAME_LENGTH) return `At most ${MAX_NAME_LENGTH} characters.`;
  if (!NAME.test(v)) return "Use the letters as printed on the ID (letters, spaces, dots, hyphens, apostrophes).";
  return null;
}

/** Why a middle initial can't be saved, or null. Optional: one letter, with or without a dot. */
export function middleInitialProblem(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  return /^[A-Za-z]\.?$/.test(v) ? null : "One letter, such as R or R.";
}

/** "R." from "r", "R" or "R.". */
export const normalizeMiddleInitial = (value: string) => {
  const letter = value.trim().charAt(0);
  return letter ? `${letter.toUpperCase()}.` : "";
};

const collapse = (value: string) => value.replace(/\s+/g, " ").trim();

/** The name saved with the sale, in the ID's own order: "Dela Cruz, Juan R." */
export function formatIdName(last: string, first: string, middleInitial: string): string {
  const given = [collapse(first), normalizeMiddleInitial(middleInitial)].filter(Boolean).join(" ");
  return [collapse(last), given].filter(Boolean).join(", ");
}

// ── The verification link from the ID's QR code ─────────────────────────────────────────────────

/** Same limit as api-pos (Orders.SeniorPwdVerificationUrl). */
export const MAX_VERIFICATION_URL_LENGTH = 2048;

/**
 * Why a link can't be saved, or null. Mirrors api-pos's SeniorPwdIds.NormalizeVerificationUrl: an absolute http(s)
 * address with a host, no user name or password, no spaces, up to 2048 characters.
 */
export function verificationUrlProblem(value: string): string | null {
  const text = value.trim();
  if (!text) return null;
  if (text.length > MAX_VERIFICATION_URL_LENGTH) return "The link is too long to save.";
  if (/[\s\u0000-\u001F\u007F]/.test(text)) return "The link has spaces or hidden characters.";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "The QR code's text isn't a web link.";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "Only web links (https:// or http://) can be saved.";
  if (!url.hostname) return "The QR code's text isn't a web link.";
  if (url.username || url.password) return "Links that hold a user name or password aren't saved.";
  return null;
}

export type VerificationQr = { ok: true; url: string } | { ok: false; reason: string };

/** The link a decoded QR code holds. Anything else is refused, and the text is never shown or kept. */
export function verificationLinkFromQr(raw: string): VerificationQr {
  const text = typeof raw === "string" ? raw.replace(/^\uFEFF/, "").trim() : "";
  if (!text) return { ok: false, reason: "The QR code is empty." };
  const looksLikeLink = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  const problem = verificationUrlProblem(text);
  if (!looksLikeLink || problem) {
    return {
      ok: false,
      reason: looksLikeLink && problem ? problem : "This QR code doesn't hold a verification link.",
    };
  }
  return { ok: true, url: text };
}

/** A 16-digit PWD number is shown dashed as RR-PPMM-BBB-NNNNNNN, as the form does for typed digits. */
export function formatPwdNumber(id: string): string {
  const digits = id.replace(/-/g, "");
  return /^\d{16}$/.test(digits)
    ? [digits.slice(0, 2), digits.slice(2, 6), digits.slice(6, 9), digits.slice(9)].join("-")
    : id;
}

// ── What an ID's QR code holds ──────────────────────────────────────────────────────────────────

export type IdQr =
  | { kind: "link"; url: string }
  | { kind: "id"; idNumber: string }
  | { kind: "none"; reason: string };

/**
 * Some IDs' QR codes hold a verification link and others hold only the ID number. A link goes to the
 * verification link field. Text that passes the ID-number rule and has at least one digit goes to the ID number
 * field, so a word or a name is never taken for a number. Anything else is refused, and the text is never shown or kept.
 */
export function readIdQr(raw: string, idType: SeniorPwdIdType): IdQr {
  const text = typeof raw === "string" ? raw.replace(/^\uFEFF/, "").trim() : "";
  if (!text) return { kind: "none", reason: "The QR code is empty." };

  // An ID number never holds a colon; anything with a scheme is read as a link (and refused unless it's http(s)).
  if (text.includes(":")) {
    const link = verificationLinkFromQr(text);
    return link.ok ? { kind: "link", url: link.url } : { kind: "none", reason: link.reason };
  }

  const id = text.replace(/\s+/g, " ");
  if (/\d/.test(id) && !idNumberError(idType, id)) {
    return { kind: "id", idNumber: idType === "PWD" ? formatPwdNumber(id) : id };
  }
  return { kind: "none", reason: "This QR code doesn't hold an ID number or a verification link." };
}
