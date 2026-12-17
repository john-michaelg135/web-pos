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
  /** `text` is what the code says (shortened, one line), shown to the cashier so they can type the details. */
  | { kind: "none"; reason: string; text?: string };

const MAX_SHOWN = 200;
const shown = (text: string) => {
  const line = text.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim();
  return line.length > MAX_SHOWN ? `${line.slice(0, MAX_SHOWN)}…` : line;
};

/** "www.example.gov.ph/verify?id=1" or "example.gov.ph/v/1": a web address written without https://. */
const SCHEMELESS_LINK = /^(?:www\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i;

/** The national PWD number anywhere in the text: RR-PPMM-BBB-NNNNNNN, with or without dashes. */
const PWD_NUMBER_IN_TEXT = /(?<![\dA-Za-z-])\d{2}-?\d{4}-?\d{3}-?\d{7}(?![\dA-Za-z-])/g;

/** "PWD ID No.: 13-7600-…", "OSCA ID # 2024-0001", "ID NO 12345": the value after a label that names an ID. */
// The label must end in a separator or a space, so an ID that itself starts with "ID-" is kept whole.
const LABELLED_ID = /^(?:pwd|osca|senior(?:\s+citizen)?|sc)?\s*id(?:\s*(?:no|number|num)\.?|\s*#)?(?![a-z])(?:\s*[:=#]\s*|\s+)(.+)$/i;

const asId = (value: string, idType: SeniorPwdIdType): string | null => {
  const id = value.replace(/\s+/g, " ").trim();
  if (!/\d/.test(id) || idNumberError(idType, id)) return null;
  return idType === "PWD" ? formatPwdNumber(id) : id;
};

/**
 * Some IDs' QR codes hold a verification link and others hold only the ID number, written in several ways. A link
 * goes to the verification link field: with https:// or http://, written without it (www.… or site.gov.ph/…, saved
 * with https://), or as the only link among other text. An ID number goes to the ID number field: the whole text,
 * the value of a single ID-labelled line, or the one national PWD number in the text. A word or a name is never
 * taken for a number. Anything else is refused, with what the code says shown so the cashier can type it.
 */
export function readIdQr(raw: string, idType: SeniorPwdIdType): IdQr {
  const text = typeof raw === "string" ? raw.replace(/^\uFEFF/, "").trim() : "";
  if (!text) return { kind: "none", reason: "The QR code is empty." };
  const refuse = (reason: string): IdQr => ({ kind: "none", reason, text: shown(text) });

  // 1. The whole code is a link.
  if (/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(text)) {
    const link = verificationLinkFromQr(text);
    return link.ok ? { kind: "link", url: link.url } : refuse(link.reason);
  }
  if (SCHEMELESS_LINK.test(text)) {
    const link = verificationLinkFromQr(`https://${text}`);
    if (link.ok) return { kind: "link", url: link.url };
  }

  // 2. One line labelled as the ID number ("PWD ID NO: …", "IDNO …").
  const lines = text.split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);
  const labelled = lines
    .map((l) => LABELLED_ID.exec(l)?.[1])
    .filter((v): v is string => v !== undefined)
    .map((v) => asId(v, idType))
    .filter((v): v is string => v !== null);
  if (new Set(labelled).size === 1) return { kind: "id", idNumber: labelled[0] };

  // 3. The whole code is an ID number: one line, every part a number or a short code ("OSCA 2024 0001"),
  //    so a name or a sentence is never taken for one.
  const numberLike = lines.length === 1 && text.split(/\s+/).every((part) => /\d/.test(part) || /^[A-Z]{1,5}$/.test(part));
  const whole = numberLike ? asId(text, idType) : null;
  if (whole) return { kind: "id", idNumber: whole };

  // 4. The one national PWD number in the text.
  if (idType === "PWD") {
    const numbers = new Set([...text.matchAll(PWD_NUMBER_IN_TEXT)].map((m) => formatPwdNumber(m[0])));
    if (numbers.size === 1) return { kind: "id", idNumber: [...numbers][0] };
  }

  // 5. The one web link among other text.
  const links = new Set(text.match(/https?:\/\/[^\s"'<>]+/gi) ?? []);
  if (links.size === 1) {
    const link = verificationLinkFromQr([...links][0]);
    if (link.ok) return { kind: "link", url: link.url };
  }

  return refuse("This QR code doesn't hold an ID number or a verification link this form can use.");
}
