"use client";

import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/toast";
import { LocationSelects, type LocationOutcome, type LocationRequest } from "./LocationSelects";
import { PwdQrScanner } from "./PwdQrScanner";
import {
  PWD_FIELD_LABELS,
  locationResets,
  planScan,
  pwdFieldProblem,
  type LocationField,
  type PwdField,
  type PwdQrParse,
  type ScanPlan,
} from "./pwdQr";
import { idNumberError, type SeniorPwdIdType } from "./seniorPwdDiscount";

interface PwdFormModalProps {
  show: boolean;
  onClose: () => void;
  onProceed: () => void;
  idType: SeniorPwdIdType;
  setIdType: (v: SeniorPwdIdType) => void;
  idNumber: string;
  setIdNumber: (v: string) => void;
  pwdFirstName: string;
  setPwdFirstName: (v: string) => void;
  pwdMiddleName: string;
  setPwdMiddleName: (v: string) => void;
  pwdLastName: string;
  setPwdLastName: (v: string) => void;
  pwdSuffix: string;
  setPwdSuffix: (v: string) => void;
  pwdStreet: string;
  setPwdStreet: (v: string) => void;
  pwdBarangay: string;
  setPwdBarangay: (v: string) => void;
  pwdCity: string;
  setPwdCity: (v: string) => void;
  pwdProvince: string;
  setPwdProvince: (v: string) => void;
  pwdZipCode: string;
  setPwdZipCode: (v: string) => void;
  errors: Record<string, string>;
  setErrors: (fn: (prev: Record<string, string>) => Record<string, string>) => void;
}

const toTitleCase = (str: string) => {
  if (!str) return "";
  return str
    .toLowerCase()
    .replace(/\b[a-z]/g, (char) => char.toUpperCase())
    .replace(/\s+/g, " ")
    .trim();
};

export default function PwdFormModal({
  show,
  onClose,
  onProceed,
  idType,
  setIdType,
  idNumber,
  setIdNumber,
  pwdFirstName,
  setPwdFirstName,
  pwdMiddleName,
  setPwdMiddleName,
  pwdLastName,
  setPwdLastName,
  pwdSuffix,
  setPwdSuffix,
  pwdStreet,
  setPwdStreet,
  pwdBarangay,
  setPwdBarangay,
  pwdCity,
  setPwdCity,
  pwdProvince,
  setPwdProvince,
  pwdZipCode,
  setPwdZipCode,
  errors,
  setErrors,
}: PwdFormModalProps) {
  const [mounted, setMounted] = useState(false);
  // Issue #168: a scan waiting for the cashier to agree to replace details, and what the last scan left to check.
  const [review, setReview] = useState<{ plan: ScanPlan; resets: LocationField[] } | null>(null);
  const [scanNotice, setScanNotice] = useState<{ filled: number; attention: string[] } | null>(null);
  const [locationRequest, setLocationRequest] = useState<LocationRequest | null>(null);
  const requestSeq = useRef(0);
  const reviewHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // A closed modal or another ID type starts the next scan from scratch.
  const scanContext = show ? idType : null;
  const [lastScanContext, setLastScanContext] = useState(scanContext);
  if (scanContext !== lastScanContext) {
    setLastScanContext(scanContext);
    setReview(null);
    setScanNotice(null);
  }

  useEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]);

  if (!show || !mounted) return null;

  const values: Record<PwdField, string> = {
    idNumber, pwdFirstName, pwdMiddleName, pwdLastName, pwdSuffix, pwdStreet, pwdBarangay, pwdCity, pwdProvince, pwdZipCode,
  };
  const setters: Record<Exclude<PwdField, LocationField>, (v: string) => void> = {
    idNumber: setIdNumber, pwdFirstName: setPwdFirstName, pwdMiddleName: setPwdMiddleName, pwdLastName: setPwdLastName,
    pwdSuffix: setPwdSuffix, pwdStreet: setPwdStreet, pwdZipCode: setPwdZipCode,
  };

  const clearError = (field: PwdField) =>
    setErrors((prev) => {
      if (!(field in prev)) return prev;
      const rest = { ...prev };
      delete rest[field];
      return rest;
    });

  const applyScan = (plan: ScanPlan) => {
    setReview(null);
    const filled = Object.entries(plan.fill) as [Exclude<PwdField, LocationField>, string][];
    for (const [field, value] of filled) setters[field](value);
    setErrors((prev) => {
      const next = { ...prev };
      for (const [field] of filled) delete next[field];
      for (const { field, problem } of plan.flagged) next[field] = `The QR value can't be used: ${problem} Enter it from the ID.`;
      return next;
    });
    const attention = [
      ...plan.flagged.map(({ field, problem }) => `${PWD_FIELD_LABELS[field]}: ${problem} Enter it from the ID.`),
      ...plan.notes,
    ];
    if (Object.keys(plan.location).length) {
      setLocationRequest({
        id: ++requestSeq.current,
        province: plan.location.pwdProvince,
        city: plan.location.pwdCity,
        barangay: plan.location.pwdBarangay,
      });
    }
    setScanNotice({ filled: filled.length + Object.keys(plan.location).length, attention });
  };

  const onScanned = (result: Extract<PwdQrParse, { kind: "fields" }>) => {
    const plan = planScan(values, result, idType);
    const resets = locationResets(values, plan.location);
    if (plan.replacements.length || resets.length) setReview({ plan, resets });
    else applyScan(plan);
  };

  const onLocationResolved = ({ id, unmatched }: LocationOutcome) => {
    if (id !== requestSeq.current || locationRequest?.id !== id) return;
    const requested = { pwdProvince: locationRequest.province, pwdCity: locationRequest.city, pwdBarangay: locationRequest.barangay };
    const missed = new Set(unmatched.map((u) => u.field));
    setErrors((prev) => {
      const next = { ...prev };
      // A level that was selected from the QR no longer needs attention.
      for (const field of ["pwdProvince", "pwdCity", "pwdBarangay"] as const) {
        if (requested[field] !== undefined && !missed.has(field)) delete next[field];
      }
      for (const u of unmatched) next[u.field] = u.reason;
      return next;
    });
    if (unmatched.length) {
      setScanNotice((prev) => ({
        filled: Math.max(0, (prev?.filled ?? 0) - unmatched.length),
        attention: [...(prev?.attention ?? []), ...unmatched.map((u) => `${PWD_FIELD_LABELS[u.field]} "${u.value}": ${u.reason}`)],
      }));
    }
  };

  const handleProceed = () => {
    let isValid = true;
    const newErrors: Record<string, string> = {};

    const idError = idNumberError(idType, idNumber);
    if (idError) { newErrors.idNumber = idError; isValid = false; }

    const normFirst = toTitleCase(pwdFirstName);
    const normMiddle = toTitleCase(pwdMiddleName);
    const normLast = toTitleCase(pwdLastName);
    const normSuffix = toTitleCase(pwdSuffix);
    const normStreet = toTitleCase(pwdStreet);

    setPwdFirstName(normFirst);
    setPwdMiddleName(normMiddle);
    setPwdLastName(normLast);
    setPwdSuffix(normSuffix);
    setPwdStreet(normStreet);

    // Typed values are filtered as they are typed; the same limits hold for anything else that reached the form.
    const fieldValues: [PwdField, string][] = [
      ["pwdFirstName", normFirst], ["pwdMiddleName", normMiddle], ["pwdLastName", normLast],
      ["pwdSuffix", normSuffix], ["pwdStreet", normStreet],
    ];
    for (const [field, value] of fieldValues) {
      const problem = pwdFieldProblem(field, value);
      if (problem) { newErrors[field] = problem; isValid = false; }
    }

    if (!normFirst.trim()) { newErrors.pwdFirstName = "Required"; isValid = false; }
    if (!normLast.trim()) { newErrors.pwdLastName = "Required"; isValid = false; }
    if (!normStreet.trim()) { newErrors.pwdStreet = "Required"; isValid = false; }
    if (!pwdBarangay.trim()) { newErrors.pwdBarangay = "Required"; isValid = false; }
    if (!pwdCity.trim()) { newErrors.pwdCity = "Required"; isValid = false; }
    if (!pwdProvince.trim()) { newErrors.pwdProvince = "Required"; isValid = false; }
    if (!pwdZipCode.trim()) { newErrors.pwdZipCode = "Required"; isValid = false; }
    else if (!/^\d{4}$/.test(pwdZipCode.trim())) { newErrors.pwdZipCode = "Must be 4 digits"; isValid = false; }

    if (!isValid) {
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
    if (errors.idNumber) setErrors((prev) => { const { idNumber, ...rest } = prev; return rest; });
  };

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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <Label>ID type <span className="text-destructive">*</span></Label>
              <div role="radiogroup" aria-label="ID type" className="mt-1 grid grid-cols-2 gap-2">
                {([["Senior", "Senior Citizen ID"], ["PWD", "PWD ID"]] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={idType === value}
                    onClick={() => { if (value !== idType) { setIdType(value); setIdNumber(""); } }}
                    className={cn(
                      "h-9 rounded-lg border text-sm font-semibold transition-colors",
                      idType === value ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:border-primary/40",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground mt-1">Check the customer&apos;s physical ID before applying the discount.</p>
            </div>

            {/* Keyed by type: switching ID type turns the camera off and starts a fresh scanner. */}
            {!review && <PwdQrScanner key={idType} idType={idType} onDetails={onScanned} />}

            {review && (
              <div role="region" aria-labelledby="pwd-scan-review" className="sm:col-span-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
                <h3 id="pwd-scan-review" ref={reviewHeading} tabIndex={-1} className="font-semibold text-foreground outline-none">
                  Replace the details already entered?
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  The QR code has different values for these fields. Nothing changes unless you replace them.
                </p>
                <ul className="mt-2 space-y-1 text-xs">
                  {review.plan.replacements.map(({ field, current, scanned }) => (
                    <li key={field}>
                      <span className="font-medium">{PWD_FIELD_LABELS[field]}:</span>{" "}
                      <span className="line-through text-muted-foreground">{current}</span> → <span>{scanned}</span>
                    </li>
                  ))}
                  {review.resets.map((field) => (
                    <li key={field}>
                      <span className="font-medium">{PWD_FIELD_LABELS[field]}:</span>{" "}
                      <span className="line-through text-muted-foreground">{values[field]}</span> → cleared (select it again)
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button type="button" size="sm" onClick={() => applyScan(review.plan)}>Replace details</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => {
                    setReview(null);
                    setScanNotice({ filled: 0, attention: ["Scan not applied. The details were not changed."] });
                  }}>
                    Keep current details
                  </Button>
                </div>
              </div>
            )}

            {scanNotice && !review && (
              <div role="status" aria-live="polite" className="sm:col-span-2 rounded-lg border border-border bg-muted/40 p-3 text-xs">
                {scanNotice.filled > 0 && (
                  <p className="font-medium text-foreground">
                    Filled {scanNotice.filled} {scanNotice.filled === 1 ? "field" : "fields"} from the QR code. Check every detail against the physical ID before you proceed.
                  </p>
                )}
                {scanNotice.attention.length > 0 && (
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-amber-800">
                    {scanNotice.attention.map((text, i) => <li key={i}>{text}</li>)}
                  </ul>
                )}
              </div>
            )}

            <div className="sm:col-span-2">
              <Label>ID Number <span className="text-destructive">*</span></Label>
              <Input
                maxLength={30}
                placeholder={idType === "PWD" ? "13-7600-000-0000123" : "OSCA ID number"}
                value={idNumber}
                onChange={(e) => handleIdChange(e.target.value)}
                className={cn(errors.idNumber && "border-destructive")}
              />
              {errors.idNumber && <p className="text-xs text-destructive mt-1">{errors.idNumber}</p>}
            </div>

            <div className="sm:col-span-2 grid grid-cols-2 gap-4">
              <div>
                <Label>First Name <span className="text-destructive">*</span></Label>
                <Input
                  maxLength={50}
                  placeholder="Juan"
                  value={pwdFirstName}
                  onChange={(e) => {
                    setPwdFirstName(e.target.value.replace(/[^a-zA-Z\s.\-]/g, ""));
                    if (errors.pwdFirstName) setErrors((prev) => { const { pwdFirstName, ...rest } = prev; return rest; });
                  }}
                  onBlur={() => setPwdFirstName(toTitleCase(pwdFirstName))}
                  className={cn(errors.pwdFirstName && "border-destructive")}
                />
                {errors.pwdFirstName && <p className="text-xs text-destructive mt-1">{errors.pwdFirstName}</p>}
              </div>
              <div>
                <Label>Middle Name</Label>
                <Input
                  maxLength={50}
                  placeholder="Dela"
                  value={pwdMiddleName}
                  onChange={(e) => {
                    setPwdMiddleName(e.target.value.replace(/[^a-zA-Z\s.\-]/g, ""));
                    if (errors.pwdMiddleName) clearError("pwdMiddleName");
                  }}
                  onBlur={() => setPwdMiddleName(toTitleCase(pwdMiddleName))}
                  className={cn(errors.pwdMiddleName && "border-destructive")}
                />
                {errors.pwdMiddleName && <p className="text-xs text-destructive mt-1">{errors.pwdMiddleName}</p>}
              </div>
              <div>
                <Label>Last Name <span className="text-destructive">*</span></Label>
                <Input
                  maxLength={50}
                  placeholder="Cruz"
                  value={pwdLastName}
                  onChange={(e) => {
                    setPwdLastName(e.target.value.replace(/[^a-zA-Z\s.\-]/g, ""));
                    if (errors.pwdLastName) setErrors((prev) => { const { pwdLastName, ...rest } = prev; return rest; });
                  }}
                  onBlur={() => setPwdLastName(toTitleCase(pwdLastName))}
                  className={cn(errors.pwdLastName && "border-destructive")}
                />
                {errors.pwdLastName && <p className="text-xs text-destructive mt-1">{errors.pwdLastName}</p>}
              </div>
              <div>
                <Label>Suffix</Label>
                <Input
                  maxLength={10}
                  placeholder="Jr."
                  value={pwdSuffix}
                  onChange={(e) => {
                    setPwdSuffix(e.target.value.replace(/[^a-zA-Z\s.]/g, ""));
                    if (errors.pwdSuffix) clearError("pwdSuffix");
                  }}
                  onBlur={() => setPwdSuffix(toTitleCase(pwdSuffix))}
                  className={cn(errors.pwdSuffix && "border-destructive")}
                />
                {errors.pwdSuffix && <p className="text-xs text-destructive mt-1">{errors.pwdSuffix}</p>}
              </div>
            </div>

            <LocationSelects
              province={pwdProvince}
              setProvince={setPwdProvince}
              city={pwdCity}
              setCity={setPwdCity}
              barangay={pwdBarangay}
              setBarangay={setPwdBarangay}
              errors={{ province: errors.pwdProvince, city: errors.pwdCity, barangay: errors.pwdBarangay }}
              request={locationRequest}
              onResolved={onLocationResolved}
              onPicked={(field) => {
                // Picking a level resets the ones below it.
                clearError(field);
                if (field === "pwdProvince") { clearError("pwdCity"); clearError("pwdBarangay"); }
                if (field === "pwdCity") clearError("pwdBarangay");
              }}
            />

            <div>
              <Label>Zip Code <span className="text-destructive">*</span></Label>
              <Input
                maxLength={4}
                placeholder="1000"
                value={pwdZipCode}
                onChange={(e) => {
                  const val = e.target.value.replace(/\D/g, "").slice(0, 4);
                  setPwdZipCode(val);
                  if (errors.pwdZipCode) setErrors((prev) => { const { pwdZipCode, ...rest } = prev; return rest; });
                }}
                className={cn(errors.pwdZipCode && "border-destructive")}
              />
              {errors.pwdZipCode && <p className="text-xs text-destructive mt-1">{errors.pwdZipCode}</p>}
            </div>

            <div className="sm:col-span-2">
              <Label>Street <span className="text-destructive">*</span></Label>
              <Input
                maxLength={100}
                placeholder="123 Maple St."
                value={pwdStreet}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^a-zA-Z0-9\s.\-,\/#]/g, "");
                  setPwdStreet(cleaned);
                  if (errors.pwdStreet) setErrors((prev) => { const { pwdStreet, ...rest } = prev; return rest; });
                }}
                onBlur={() => setPwdStreet(toTitleCase(pwdStreet))}
                className={cn(errors.pwdStreet && "border-destructive")}
              />
              {errors.pwdStreet && <p className="text-xs text-destructive mt-1">{errors.pwdStreet}</p>}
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
          <Button onClick={handleProceed} disabled={!!review}>
            Proceed
          </Button>
        </div>
      </div>
    </>
  );

  return createPortal(modal, document.body);
}
