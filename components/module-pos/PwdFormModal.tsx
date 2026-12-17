"use client";

import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Link2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/toast";
import { PwdQrScanner } from "./PwdQrScanner";
import type { IdQr } from "./seniorPwdIdDetails";
import {
  MAX_NAME_LENGTH,
  middleInitialProblem,
  nameProblem,
  normalizeMiddleInitial,
  verificationUrlProblem,
} from "./seniorPwdIdDetails";
import { idNumberError, normalizeIdNumber, type SeniorPwdIdType } from "./seniorPwdDiscount";

// Issue #168: the ID details logged for a Senior/PWD sale are the full name as printed on the ID (Last Name,
// First Name, Middle Initial) and the OSCA / PWD ID number. The ID's QR code holds either a verification link
// (saved with the sale, optional) or just the ID number; scanning fills whichever it holds.
interface PwdFormModalProps {
  show: boolean;
  onClose: () => void;
  onProceed: () => void;
  idType: SeniorPwdIdType;
  setIdType: (v: SeniorPwdIdType) => void;
  idNumber: string;
  setIdNumber: (v: string) => void;
  pwdLastName: string;
  setPwdLastName: (v: string) => void;
  pwdFirstName: string;
  setPwdFirstName: (v: string) => void;
  pwdMiddleInitial: string;
  setPwdMiddleInitial: (v: string) => void;
  verificationUrl: string;
  setVerificationUrl: (v: string) => void;
  errors: Record<string, string>;
  setErrors: (fn: (prev: Record<string, string>) => Record<string, string>) => void;
}

const toTitleCase = (str: string) => {
  if (!str) return "";
  return str
    .toLowerCase()
    .replace(/(^|[\s'-])[a-z]/g, (m) => m.toUpperCase())
    .replace(/\s+/g, " ")
    .trim();
};

const ID_LABEL: Record<SeniorPwdIdType, { number: string; issuer: string; placeholder: string }> = {
  Senior: { number: "OSCA ID Number", issuer: "Issued by the Office for Senior Citizens Affairs (OSCA).", placeholder: "OSCA ID number" },
  PWD: { number: "PWD ID Number", issuer: "Issued by the PDAO or NCDA.", placeholder: "13-7600-000-0000123" },
};

/** Typed names keep only the characters the ID can hold. */
const typedName = (value: string) => value.replace(/[^A-Za-z .'-]/g, "").slice(0, MAX_NAME_LENGTH);

export default function PwdFormModal({
  show,
  onClose,
  onProceed,
  idType,
  setIdType,
  idNumber,
  setIdNumber,
  pwdLastName,
  setPwdLastName,
  pwdFirstName,
  setPwdFirstName,
  pwdMiddleInitial,
  setPwdMiddleInitial,
  verificationUrl,
  setVerificationUrl,
  errors,
  setErrors,
}: PwdFormModalProps) {
  const [mounted, setMounted] = useState(false);
  // A scanned link or ID number waiting for the cashier to agree to replace the one already entered.
  const [pending, setPending] = useState<Exclude<IdQr, { kind: "none" }> | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // A closed modal or another ID type drops a pending replacement.
  const scanContext = show ? idType : null;
  const [lastScanContext, setLastScanContext] = useState(scanContext);
  if (scanContext !== lastScanContext) {
    setLastScanContext(scanContext);
    setPending(null);
  }

  useEffect(() => {
    if (pending) reviewHeading.current?.focus();
  }, [pending]);

  if (!show || !mounted) return null;

  const clearError = (field: string) =>
    setErrors((prev) => {
      if (!(field in prev)) return prev;
      const rest = { ...prev };
      delete rest[field];
      return rest;
    });

  const accept = (read: Exclude<IdQr, { kind: "none" }>) => {
    setPending(null);
    if (read.kind === "link") {
      setVerificationUrl(read.url);
      clearError("verificationUrl");
    } else {
      setIdNumber(read.idNumber);
      clearError("idNumber");
    }
  };

  // Only a different value replaces what's there, and only after the cashier agrees.
  const onScanned = (read: Exclude<IdQr, { kind: "none" }>) => {
    const differs = read.kind === "link"
      ? verificationUrl.trim() !== "" && verificationUrl.trim() !== read.url
      : idNumber.trim() !== "" && normalizeIdNumber(idNumber) !== normalizeIdNumber(read.idNumber);
    if (differs) setPending(read);
    else accept(read);
  };

  const handleProceed = () => {
    const newErrors: Record<string, string> = {};

    const idError = idNumberError(idType, idNumber);
    if (idError) newErrors.idNumber = idError;

    const last = toTitleCase(pwdLastName);
    const first = toTitleCase(pwdFirstName);
    setPwdLastName(last);
    setPwdFirstName(first);

    const lastError = nameProblem(last);
    if (lastError) newErrors.pwdLastName = lastError;
    const firstError = nameProblem(first);
    if (firstError) newErrors.pwdFirstName = firstError;
    const middleError = middleInitialProblem(pwdMiddleInitial);
    if (middleError) newErrors.pwdMiddleInitial = middleError;
    else setPwdMiddleInitial(normalizeMiddleInitial(pwdMiddleInitial));
    const linkError = verificationUrlProblem(verificationUrl);
    if (linkError) newErrors.verificationUrl = linkError;

    if (Object.keys(newErrors).length) {
      setErrors(() => newErrors);
      toast.error("Please complete all required details.");
      return;
    }

    onProceed();
  };

  // Same rule as the storefront for both ID types: letters, digits, hyphens and spaces, up to 30.
  // A PWD number typed as plain digits is still dashed as RR-PPMM-BBB-NNNNNNN for readability.
  const handleIdChange = (val: string) => {
    let next = val.replace(/[^0-9A-Za-z -]/g, "").slice(0, 30);
    const digits = next.replace(/\D/g, "");
    const growing = next.length > idNumber.length;
    if (idType === "PWD" && growing && /^[\d-]+$/.test(next) && digits.length <= 16) {
      next = [digits.slice(0, 2), digits.slice(2, 6), digits.slice(6, 9), digits.slice(9, 16)].filter(Boolean).join("-");
    }
    setIdNumber(next);
    clearError("idNumber");
  };

  const label = ID_LABEL[idType];

  const modal = (
    <>
      {/* Overlay */}
      <div
        onClick={onClose}
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 99998,
          backgroundColor: "rgba(0, 0, 0, 0.6)",
        }}
      />
      {/* Dialog */}
      <div
        style={{
          position: "fixed",
          top: "50%",
          left: "50%",
          transform: "translate(-50%, -50%)",
          zIndex: 99999,
          width: "100%",
          maxWidth: 540,
          maxHeight: "90vh",
          backgroundColor: "#ffffff",
          borderRadius: "var(--modal-top-radius, 1rem) var(--modal-top-radius, 1rem) var(--modal-bottom-radius, 1rem) var(--modal-bottom-radius, 1rem)",
          boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div style={{ padding: "16px 24px", borderBottom: "1px solid #e5e7eb", flexShrink: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0, color: "#111827" }}>
              Senior/PWD Details
            </h2>
          </div>
        </div>

        {/* Body */}
        <div style={{ padding: 24, overflowY: "auto", flex: 1 }}>
          <div className="grid grid-cols-1 sm:grid-cols-6 gap-4">
            <div className="sm:col-span-6">
              <Label>ID type <span className="text-destructive">*</span></Label>
              <div role="radiogroup" aria-label="ID type" className="mt-1 grid grid-cols-2 gap-2">
                {([["Senior", "Senior Citizen ID"], ["PWD", "PWD ID"]] as const).map(([value, text]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={idType === value}
                    onClick={() => {
                      if (value === idType) return;
                      // Another ID: its number and link don't carry over.
                      setIdType(value);
                      setIdNumber("");
                      setVerificationUrl("");
                      clearError("idNumber");
                      clearError("verificationUrl");
                    }}
                    className={cn(
                      "h-9 rounded-lg border text-sm font-semibold transition-colors",
                      idType === value ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:border-primary/40",
                    )}
                  >
                    {text}
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground mt-1">Check the customer&apos;s physical ID before applying the discount.</p>
            </div>

            <div className="sm:col-span-6">
              {pending ? (
                <div role="region" aria-labelledby="senior-pwd-scan-review" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
                  <h3 id="senior-pwd-scan-review" ref={reviewHeading} tabIndex={-1} className="font-semibold text-foreground outline-none">
                    {pending.kind === "link" ? "Replace the verification link?" : "Replace the ID number?"}
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    The QR code has a different {pending.kind === "link" ? "link from the one already saved" : "ID number from the one already entered"}.
                  </p>
                  <p className="mt-2 break-all font-mono text-xs">
                    <span className="line-through text-muted-foreground">{pending.kind === "link" ? verificationUrl : idNumber}</span>
                    {" → "}
                    {pending.kind === "link" ? pending.url : pending.idNumber}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button type="button" size="sm" onClick={() => accept(pending)}>
                      {pending.kind === "link" ? "Replace link" : "Replace ID number"}
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setPending(null)}>
                      {pending.kind === "link" ? "Keep current link" : "Keep current ID number"}
                    </Button>
                  </div>
                </div>
              ) : (
                <PwdQrScanner key={idType} idType={idType} onRead={onScanned} />
              )}
            </div>

            <div className="sm:col-span-6">
              <Label htmlFor="senior-pwd-id-number">{label.number} <span className="text-destructive">*</span></Label>
              <Input
                id="senior-pwd-id-number"
                maxLength={30}
                placeholder={label.placeholder}
                value={idNumber}
                onChange={(e) => handleIdChange(e.target.value)}
                aria-invalid={!!errors.idNumber}
                aria-describedby="senior-pwd-id-issuer"
                className={cn(errors.idNumber && "border-destructive")}
              />
              <p id="senior-pwd-id-issuer" className="text-xs text-muted-foreground mt-1">{label.issuer}</p>
              {errors.idNumber && <p className="text-xs text-destructive mt-1">{errors.idNumber}</p>}
            </div>

            <fieldset className="sm:col-span-6 grid grid-cols-1 sm:grid-cols-6 gap-4">
              <legend className="mb-1 text-sm font-medium">
                Full name <span className="font-normal text-muted-foreground">(as printed on the ID)</span>
              </legend>
              <div className="sm:col-span-3">
                <Label htmlFor="senior-pwd-last-name">Last Name <span className="text-destructive">*</span></Label>
                <Input
                  id="senior-pwd-last-name"
                  maxLength={MAX_NAME_LENGTH}
                  placeholder="Dela Cruz"
                  value={pwdLastName}
                  onChange={(e) => { setPwdLastName(typedName(e.target.value)); clearError("pwdLastName"); }}
                  onBlur={() => setPwdLastName(toTitleCase(pwdLastName))}
                  aria-invalid={!!errors.pwdLastName}
                  className={cn(errors.pwdLastName && "border-destructive")}
                />
                {errors.pwdLastName && <p className="text-xs text-destructive mt-1">{errors.pwdLastName}</p>}
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="senior-pwd-first-name">First Name <span className="text-destructive">*</span></Label>
                <Input
                  id="senior-pwd-first-name"
                  maxLength={MAX_NAME_LENGTH}
                  placeholder="Juan"
                  value={pwdFirstName}
                  onChange={(e) => { setPwdFirstName(typedName(e.target.value)); clearError("pwdFirstName"); }}
                  onBlur={() => setPwdFirstName(toTitleCase(pwdFirstName))}
                  aria-invalid={!!errors.pwdFirstName}
                  className={cn(errors.pwdFirstName && "border-destructive")}
                />
                {errors.pwdFirstName && <p className="text-xs text-destructive mt-1">{errors.pwdFirstName}</p>}
              </div>
              <div className="sm:col-span-1">
                <Label htmlFor="senior-pwd-middle-initial">
                  <abbr title="Middle Initial" className="no-underline">M.I.</abbr>
                </Label>
                <Input
                  id="senior-pwd-middle-initial"
                  maxLength={2}
                  placeholder="R."
                  aria-label="Middle Initial"
                  value={pwdMiddleInitial}
                  onChange={(e) => { setPwdMiddleInitial(e.target.value.replace(/[^A-Za-z.]/g, "").slice(0, 2)); clearError("pwdMiddleInitial"); }}
                  onBlur={() => { if (!middleInitialProblem(pwdMiddleInitial)) setPwdMiddleInitial(normalizeMiddleInitial(pwdMiddleInitial)); }}
                  aria-invalid={!!errors.pwdMiddleInitial}
                  className={cn(errors.pwdMiddleInitial && "border-destructive")}
                />
                {errors.pwdMiddleInitial && <p className="text-xs text-destructive mt-1">{errors.pwdMiddleInitial}</p>}
              </div>
            </fieldset>

            <div className="sm:col-span-6 space-y-2">
              <Label id="senior-pwd-verification-label">
                Verification link <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              {verificationUrl ? (
                <div className={cn("flex items-start gap-2 rounded-lg border bg-muted/40 p-2", errors.verificationUrl ? "border-destructive" : "border-border")}>
                  <Link2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  {/* Plain text, never a link: the POS doesn't open what a QR code says. */}
                  <output aria-labelledby="senior-pwd-verification-label" className="min-w-0 flex-1 break-all font-mono text-xs text-foreground">
                    {verificationUrl}
                  </output>
                  <Button type="button" size="sm" variant="ghost" className="h-7 px-2"
                    onClick={() => { setVerificationUrl(""); clearError("verificationUrl"); }}>
                    <X aria-hidden /> Remove
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">No verification link. Scanning a QR code that holds one adds it.</p>
              )}
              {errors.verificationUrl && <p className="text-xs text-destructive">{errors.verificationUrl}</p>}

            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            padding: "12px 24px",
            borderTop: "1px solid #e5e7eb",
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            backgroundColor: "#f9fafb",
            flexShrink: 0,
          }}
        >
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button onClick={handleProceed} disabled={!!pending}>
            Proceed
          </Button>
        </div>
      </div>
    </>
  );

  return createPortal(modal, document.body);
}
