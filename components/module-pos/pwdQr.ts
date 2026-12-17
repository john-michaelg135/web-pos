// Issue #168: read the details a PWD or Senior Citizen ID's QR code holds and check them against the Senior/PWD
// form's own rules.
// The payload formats recognized here are documented in docs/pwd-id-qr.md. Everything in a QR code is untrusted:
// nothing is guessed, split, stripped or truncated, and a URL is never opened.
import { idNumberError, type SeniorPwdIdType } from "./seniorPwdDiscount";

export type PwdField =
  | "idNumber"
  | "pwdFirstName"
  | "pwdMiddleName"
  | "pwdLastName"
  | "pwdSuffix"
  | "pwdStreet"
  | "pwdBarangay"
  | "pwdCity"
  | "pwdProvince"
  | "pwdZipCode";

export type PwdFields = Partial<Record<PwdField, string>>;

export const PWD_FIELD_LABELS: Record<PwdField, string> = {
  idNumber: "ID Number",
  pwdFirstName: "First Name",
  pwdMiddleName: "Middle Name",
  pwdLastName: "Last Name",
  pwdSuffix: "Suffix",
  pwdStreet: "Street",
  pwdBarangay: "Barangay",
  pwdCity: "City / Municipality",
  pwdProvince: "Province",
  pwdZipCode: "Zip Code",
};

/** Form order, for review lists. */
export const PWD_FIELDS: readonly PwdField[] = Object.keys(PWD_FIELD_LABELS) as PwdField[];

/** QR codes hold at most ~3 KB; anything longer did not come from a QR code we can read. */
export const MAX_PAYLOAD_LENGTH = 2048;

export type PwdQrParse =
  | { kind: "fields"; fields: PwdFields; notes: string[] }
  | { kind: "url" }
  /** The QR's ID number is labelled as the other ID type: nothing is filled. */
  | { kind: "wrong-type"; type: SeniorPwdIdType }
  | { kind: "unsupported" }
  | { kind: "malformed"; reason: string };

// Field names are compared without case, spaces, dots, dashes or underscores ("First Name", "first_name", "FIRSTNAME").
const KEY_ALIASES: Record<string, PwdField> = {
  idnumber: "idNumber", idno: "idNumber",
  firstname: "pwdFirstName", givenname: "pwdFirstName", fname: "pwdFirstName",
  middlename: "pwdMiddleName", mname: "pwdMiddleName",
  lastname: "pwdLastName", surname: "pwdLastName", familyname: "pwdLastName", lname: "pwdLastName",
  suffix: "pwdSuffix", nameextension: "pwdSuffix", extensionname: "pwdSuffix",
  street: "pwdStreet", streetaddress: "pwdStreet", housenostreet: "pwdStreet",
  barangay: "pwdBarangay", brgy: "pwdBarangay",
  city: "pwdCity", municipality: "pwdCity", citymunicipality: "pwdCity", citymun: "pwdCity",
  province: "pwdProvince",
  zipcode: "pwdZipCode", zip: "pwdZipCode", postalcode: "pwdZipCode",
};

// Present on some cards but not something this form can use without guessing how to split it.
const UNSPLIT_KEYS: Record<string, string> = {
  name: "The full name was not split into first, middle and last name: type them as printed on the ID.",
  fullname: "The full name was not split into first, middle and last name: type them as printed on the ID.",
  address: "The full address was not split into street, barangay and city: enter them as printed on the ID.",
  fulladdress: "The full address was not split into street, barangay and city: enter them as printed on the ID.",
};

// ID-number labels that name the ID type: a PWD number never fills a Senior Citizen form, or the other way round.
const TYPED_ID_KEYS: Record<SeniorPwdIdType, readonly string[]> = {
  PWD: ["pwdid", "pwdidno", "pwdidnumber", "pwdnumber", "pwdno"],
  Senior: [
    "oscaid", "oscaidno", "oscaidnumber", "oscanumber", "oscano",
    "seniorid", "senioridno", "senioridnumber", "seniorcitizenid", "seniorcitizenidno", "seniorcitizenidnumber",
    "scid", "scidno", "scidnumber",
  ],
};
const otherType = (t: SeniorPwdIdType): SeniorPwdIdType => (t === "PWD" ? "Senior" : "PWD");

const normalizeKey = (key: string) => key.toLowerCase().replace(/[\s._-]+/g, "");

/** The national PWD number, RR-PPMM-BBB-NNNNNNN, with or without its dashes. */
const PWD_NUMBER = /^\d{2}-?\d{4}-?\d{3}-?\d{7}$/;

// Tabs and line breaks separate lines; any other control character means the payload is not text.
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const collapse = (value: string) => value.replace(/\s+/g, " ").trim();

/**
 * Reads a decoded QR payload for the selected ID type. Returns only fields that were explicitly labelled in a
 * recognized format.
 */
export function parsePwdQrPayload(raw: string, idType: SeniorPwdIdType = "PWD"): PwdQrParse {
  if (typeof raw !== "string") return { kind: "unsupported" };
  if (raw.length > MAX_PAYLOAD_LENGTH) return { kind: "malformed", reason: "The QR code holds more data than an ID does." };
  const text = raw.replace(/^\uFEFF/, "").trim();
  if (!text) return { kind: "malformed", reason: "The QR code is empty." };
  if (CONTROL_CHARS.test(text)) return { kind: "malformed", reason: "The QR code does not hold readable text." };

  // A link (e.g. to an online registry): reference only, never opened or looked up.
  if (/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(text) || /^www\.\S+$/i.test(text)) return { kind: "url" };

  // Only the PWD number has a national format; a bare number is never taken for an OSCA number.
  if (PWD_NUMBER.test(text)) {
    return idType === "PWD" ? { kind: "fields", fields: { idNumber: text }, notes: [] } : { kind: "wrong-type", type: "PWD" };
  }

  if (text.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { kind: "malformed", reason: "The QR code's data is incomplete or damaged." };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { kind: "unsupported" };
    return fromPairs(Object.entries(parsed as Record<string, unknown>), idType);
  }

  const lines = text.split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);
  const pairs: [string, unknown][] = [];
  for (const line of lines) {
    const m = /^([A-Za-z][A-Za-z0-9 ._/-]{0,40}?)\s*[:=]\s*(.*)$/.exec(line);
    if (!m) return { kind: "unsupported" };
    pairs.push([m[1].replace(/\//g, ""), m[2]]);
  }
  return fromPairs(pairs, idType);
}

function fromPairs(pairs: [string, unknown][], idType: SeniorPwdIdType): PwdQrParse {
  const other = otherType(idType);
  if (pairs.some(([key]) => TYPED_ID_KEYS[other].includes(normalizeKey(key)))) return { kind: "wrong-type", type: other };

  const fields: PwdFields = {};
  const conflicting = new Set<PwdField>();
  const notes: string[] = [];
  let recognized = 0;

  for (const [key, value] of pairs) {
    const norm = normalizeKey(key);
    const field = TYPED_ID_KEYS[idType].includes(norm) ? "idNumber" : KEY_ALIASES[norm];
    if (!field) {
      const note = UNSPLIT_KEYS[norm];
      if (note && !notes.includes(note)) notes.push(note);
      continue;
    }
    recognized++;
    if (typeof value !== "string" && !(typeof value === "number" && Number.isSafeInteger(value) && value >= 0)) continue;
    const v = collapse(String(value));
    if (!v) continue;
    // Two different values for one field: neither is reliable.
    if (fields[field] !== undefined && fields[field] !== v) conflicting.add(field);
    fields[field] = v;
  }

  for (const field of conflicting) {
    delete fields[field];
    notes.push(`The QR code has two different values for ${PWD_FIELD_LABELS[field]}: enter it from the ID.`);
  }
  if (recognized === 0) return { kind: "unsupported" };
  return { kind: "fields", fields, notes };
}

// ── The form's own constraints, shared by typed and scanned values ─────────────────────────────

const NAME = /^[a-zA-Z\s.-]*$/;
const SUFFIX = /^[a-zA-Z\s.]*$/;
const STREET = /^[a-zA-Z0-9\s.,/#-]*$/;

const MAX_LENGTH: Partial<Record<PwdField, number>> = {
  idNumber: 30, pwdFirstName: 50, pwdMiddleName: 50, pwdLastName: 50, pwdSuffix: 10, pwdStreet: 100,
};

/**
 * Why a value cannot go into the field as it is, or null. Covers characters and length, never "Required":
 * scanned values are checked before they reach the form, so nothing is stripped or cut to fit.
 */
export function pwdFieldProblem(field: PwdField, value: string, idType: SeniorPwdIdType = "PWD"): string | null {
  const max = MAX_LENGTH[field];
  if (max && value.length > max) return `Longer than the ${max} characters this field holds.`;
  switch (field) {
    case "idNumber":
      return idNumberError(idType, value);
    case "pwdFirstName":
    case "pwdMiddleName":
    case "pwdLastName":
      return NAME.test(value) ? null : "Has characters this field can't store (such as ñ or accents).";
    case "pwdSuffix":
      return SUFFIX.test(value) ? null : "Has characters this field can't store.";
    case "pwdStreet":
      return STREET.test(value) ? null : "Has characters this field can't store.";
    case "pwdZipCode":
      return /^\d{4}$/.test(value) ? null : "Must be 4 digits.";
    default:
      return null;
  }
}

/** A 16-digit PWD number is shown dashed as RR-PPMM-BBB-NNNNNNN, as the form does for typed digits. */
export function formatPwdNumber(id: string): string {
  const digits = id.replace(/-/g, "");
  return /^\d{16}$/.test(digits)
    ? [digits.slice(0, 2), digits.slice(2, 6), digits.slice(6, 9), digits.slice(9)].join("-")
    : id;
}

// ── Applying a scan ────────────────────────────────────────────────────────────────────────────

export type LocationField = "pwdProvince" | "pwdCity" | "pwdBarangay";
export const LOCATION_FIELDS: readonly LocationField[] = ["pwdProvince", "pwdCity", "pwdBarangay"];

export interface ScanPlan {
  /** Values to write now (text fields only; locations go through LocationSelects). */
  fill: PwdFields;
  /** Location names from the QR, to be matched against the PSGC lists before they are selected. */
  location: Partial<Record<LocationField, string>>;
  /** Nonempty fields the scan would change: the cashier must agree first. */
  replacements: { field: PwdField; current: string; scanned: string }[];
  /** Values the form can't take as they are: left for the cashier. */
  flagged: { field: PwdField; problem: string }[];
  notes: string[];
}

const same = (a: string, b: string) => collapse(a).toLowerCase() === collapse(b).toLowerCase();

/** What a scan would do to the form. Fields absent from the QR are never touched. */
export function planScan(
  current: Record<PwdField, string>,
  parsed: { fields: PwdFields; notes: string[] },
  idType: SeniorPwdIdType = "PWD",
): ScanPlan {
  const plan: ScanPlan = { fill: {}, location: {}, replacements: [], flagged: [], notes: [...parsed.notes] };

  for (const field of PWD_FIELDS) {
    let scanned = parsed.fields[field];
    if (scanned === undefined) continue;
    if (field === "idNumber" && idType === "PWD") scanned = formatPwdNumber(scanned);

    const problem = pwdFieldProblem(field, scanned, idType);
    if (problem) {
      plan.flagged.push({ field, problem });
      continue;
    }
    const existing = current[field] ?? "";
    if (existing.trim() && !same(existing, scanned)) plan.replacements.push({ field, current: existing, scanned });
    if ((LOCATION_FIELDS as readonly string[]).includes(field)) plan.location[field as LocationField] = scanned;
    else if (!same(existing, scanned) || !existing.trim()) plan.fill[field] = scanned;
  }
  return plan;
}

/** Applying a location chain resets what sits below it: a changed province clears an existing city and barangay. */
export function locationResets(current: Record<PwdField, string>, location: ScanPlan["location"]): LocationField[] {
  const resets: LocationField[] = [];
  const changes = (f: LocationField) => location[f] !== undefined && !same(location[f]!, current[f] ?? "");
  if (changes("pwdProvince")) {
    if (location.pwdCity === undefined && current.pwdCity.trim()) resets.push("pwdCity");
    if (location.pwdBarangay === undefined && current.pwdBarangay.trim()) resets.push("pwdBarangay");
  } else if (changes("pwdCity")) {
    if (location.pwdBarangay === undefined && current.pwdBarangay.trim()) resets.push("pwdBarangay");
  }
  return resets;
}

// ── Matching place names against the PSGC lists ───────────────────────────────────────────────

export interface Place { code: string; name: string }

const placeKey = (name: string) =>
  collapse(name.toLowerCase().replace(/ñ/g, "n").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " "));

// "City of San Fernando" and "San Fernando City" are written both ways; NCR goes by several names.
const placeVariants = (name: string): string[] => {
  const k = placeKey(name);
  const out = new Set([k]);
  const m = /^city of (.+)$/.exec(k) ?? /^(.+) city$/.exec(k);
  if (m) out.add(m[1]);
  if (/^(ncr|metro manila|national capital region|metro manila ncr)$/.test(k)) out.add("metro manila ncr");
  return [...out];
};

/**
 * The one place whose name matches, or null when none or more than one does: a scanned name is only selected
 * when it can't be mistaken for another place under the same parent.
 */
export function matchPlace(places: readonly Place[], name: string): Place | null {
  const exact = places.filter((p) => placeKey(p.name) === placeKey(name));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const wanted = new Set(placeVariants(name));
  const loose = places.filter((p) => placeVariants(p.name).some((v) => wanted.has(v)));
  return loose.length === 1 ? loose[0] : null;
}
