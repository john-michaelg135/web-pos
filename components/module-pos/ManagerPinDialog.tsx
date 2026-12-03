import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const COLORS = { border: "#e4e4e7", text: "#18181b", cardBg: "#ffffff" };

export const INCORRECT_PASSWORD_MESSAGE = "Incorrect password. Try again.";
export const VERIFICATION_UNAVAILABLE_MESSAGE = "Unable to verify your password. Please try again.";
const SESSION_EXPIRED_MESSAGE = "Your POS session has expired. Sign in again to manage your PIN.";
const PIN_CHANGED_MESSAGE = "Your PIN changed while this was open. Close this window and try again.";

const STATUS_UNAVAILABLE_MESSAGE = "Unable to load your PIN details. Please try again.";

export type PinRevealOutcome =
  | { ok: true; pinCode: string }
  | { ok: false; message: string; pinExists?: boolean };

export type PinStatusOutcome = { ok: true; hasPin: boolean } | { ok: false; message: string };

/**
 * Ticket #29: asks api-pos only whether the signed-in manager already has a PIN. PINs are stored as
 * one-way hashes, so an existing PIN can never be read back; this tells the dialog which step to show.
 */
export async function loadManagerPinStatus(signal: AbortSignal): Promise<PinStatusOutcome> {
  let response: Response;
  try {
    response = await fetch("/api/pos/user-pin/status", {
      cache: "no-store",
      credentials: "same-origin",
      signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    return { ok: false, message: STATUS_UNAVAILABLE_MESSAGE };
  }
  if (response.status === 401) return { ok: false, message: SESSION_EXPIRED_MESSAGE };
  let data: { hasPin?: unknown; message?: unknown } | null = null;
  try {
    data = (await response.json()) as { hasPin?: unknown; message?: unknown };
  } catch {
    data = null;
  }
  if (response.ok && typeof data?.hasPin === "boolean") return { ok: true, hasPin: data.hasPin };
  if (response.status === 403 && typeof data?.message === "string") return { ok: false, message: data.message };
  return { ok: false, message: STATUS_UNAVAILABLE_MESSAGE };
}

/**
 * Asks api-pos to confirm the signed-in manager's account password and issue their PIN: a first PIN,
 * or with `replace` a new PIN that invalidates the previous one. The new PIN is returned this once.
 * The password travels only in the POST body; nothing is cached or stored.
 */
export async function revealManagerPin(password: string, replace: boolean, signal: AbortSignal): Promise<PinRevealOutcome> {
  let response: Response;
  try {
    response = await fetch("/api/pos/user-pin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password, replace }),
      cache: "no-store",
      credentials: "same-origin",
      signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    return { ok: false, message: VERIFICATION_UNAVAILABLE_MESSAGE };
  }

  let data: { pinCode?: unknown; message?: unknown; code?: unknown } | null = null;
  try {
    data = (await response.json()) as { pinCode?: unknown; message?: unknown; code?: unknown };
  } catch {
    data = null;
  }

  if (response.ok) {
    return typeof data?.pinCode === "string" && data.pinCode
      ? { ok: true, pinCode: data.pinCode }
      : { ok: false, message: VERIFICATION_UNAVAILABLE_MESSAGE };
  }
  if (response.status === 422) return { ok: false, message: INCORRECT_PASSWORD_MESSAGE };
  if (response.status === 401) return { ok: false, message: SESSION_EXPIRED_MESSAGE };
  if (response.status === 409) {
    return {
      ok: false,
      message: typeof data?.message === "string" ? data.message : PIN_CHANGED_MESSAGE,
      pinExists: data?.code === "pin_exists",
    };
  }
  if ((response.status === 400 || response.status === 403 || response.status === 429) && typeof data?.message === "string") {
    return { ok: false, message: data.message };
  }
  return { ok: false, message: VERIFICATION_UNAVAILABLE_MESSAGE };
}

type ManagerPinDialogProps = {
  onClose: () => void;
  loadStatus?: typeof loadManagerPinStatus;
  reveal?: typeof revealManagerPin;
};

type Step =
  | { kind: "loading" }
  | { kind: "status-error"; message: string }
  | { kind: "existing" }
  | { kind: "password"; replace: boolean }
  | { kind: "shown"; pin: string; replaced: boolean };

/**
 * Tickets #15 and #29: the manager PIN screen. PINs are stored only as hashes, so a PIN is shown
 * once, when it is issued. A manager without a PIN confirms their account password to get one; a
 * manager with a PIN can only generate a replacement, again after confirming their password.
 * Opening, dismissing, or failing the password check leaves the current PIN usable.
 * Mount it only while open, so every opening starts with an empty password and no PIN.
 */
export default function ManagerPinDialog({ onClose, loadStatus = loadManagerPinStatus, reveal = revealManagerPin }: ManagerPinDialogProps) {
  const [step, setStep] = useState<Step>({ kind: "loading" });
  const [password, setPassword] = useState("");
  const [pinVisible, setPinVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const errorId = useId();

  const fetchStatus = () => {
    const controller = new AbortController();
    loadStatus(controller.signal)
      .then((outcome) => {
        if (controller.signal.aborted) return;
        if (!outcome.ok) setStep({ kind: "status-error", message: outcome.message });
        else setStep(outcome.hasPin ? { kind: "existing" } : { kind: "password", replace: false });
      })
      .catch(() => {
        if (!controller.signal.aborted) setStep({ kind: "status-error", message: VERIFICATION_UNAVAILABLE_MESSAGE });
      });
    return controller;
  };

  const statusRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    statusRequest.current = fetchStatus();
    return () => statusRequest.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A verification that finishes after the dialog is dismissed must never show the PIN.
  useEffect(() => () => inFlight.current?.abort(), []);

  const close = () => {
    inFlight.current?.abort();
    inFlight.current = null;
    statusRequest.current?.abort();
    setPassword("");
    setStep({ kind: "loading" });
    setPinVisible(false);
    onClose();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  const backFromPassword = () => {
    if (step.kind === "password" && step.replace) {
      inFlight.current?.abort();
      inFlight.current = null;
      setIsVerifying(false);
      setPassword("");
      setError(null);
      setStep({ kind: "existing" });
    } else {
      close();
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (step.kind !== "password" || !password || inFlight.current) return;
    const replace = step.replace;

    const controller = new AbortController();
    inFlight.current = controller;
    setIsVerifying(true);
    setError(null);
    try {
      const outcome = await reveal(password, replace, controller.signal);
      if (controller.signal.aborted) return;
      setPassword("");
      if (outcome.ok) {
        setStep({ kind: "shown", pin: outcome.pinCode, replaced: replace });
      } else if (outcome.pinExists) {
        // A PIN was issued elsewhere meanwhile: it stays valid, and only a replacement is offered.
        setStep({ kind: "existing" });
        setError(outcome.message);
      } else {
        setError(outcome.message);
        passwordRef.current?.focus();
      }
    } catch {
      if (controller.signal.aborted) return;
      setPassword("");
      setError(VERIFICATION_UNAVAILABLE_MESSAGE);
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setIsVerifying(false);
      }
    }
  };

  const title =
    step.kind === "shown" ? (step.replaced ? "Your new manager PIN" : "Your manager PIN")
    : step.kind === "password" ? "Confirm your password"
    : "Manager PIN";

  const footer = "p-4 sm:p-5 border-t mt-auto flex justify-end gap-3 sticky bottom-0 sm:rounded-b-2xl";
  const body = "px-5 py-4 sm:px-6 sm:py-5 overflow-y-auto custom-scrollbar flex-1";

  return createPortal(
    <div className="fixed inset-0 z-[100010] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="w-[90vw] sm:w-[400px] rounded-t-[1.5rem] sm:rounded-[1rem] shadow-xl border flex flex-col max-h-[90vh]"
        style={{ background: COLORS.cardBg, borderColor: COLORS.border }}
      >
        <div
          className="flex items-center justify-between px-5 py-3 sm:px-6 sm:py-4 border-b sticky top-0 z-10 rounded-t-3xl sm:rounded-t-2xl"
          style={{ borderColor: COLORS.border, background: COLORS.cardBg }}
        >
          <h2 id={titleId} className="text-xl font-bold" style={{ color: COLORS.text }}>
            {title}
          </h2>
        </div>

        {(step.kind === "loading" || step.kind === "status-error") && (
          <>
            <div className={body}>
              {step.kind === "loading" ? (
                <p id={descriptionId} className="text-sm text-gray-500 dark:text-gray-400" role="status">
                  Checking your PIN…
                </p>
              ) : (
                <p id={descriptionId} className="text-sm text-red-600" role="alert">
                  {step.message}
                </p>
              )}
            </div>
            <div className={footer} style={{ borderColor: COLORS.border, background: COLORS.cardBg }}>
              <Button type="button" variant="outline" className="rounded-lg border-border" onClick={close}>
                Close
              </Button>
              {step.kind === "status-error" && (
                <Button type="button" className="rounded-lg" onClick={() => {
                    setStep({ kind: "loading" });
                    statusRequest.current = fetchStatus();
                  }}>
                  Try again
                </Button>
              )}
            </div>
          </>
        )}

        {step.kind === "existing" && (
          <>
            <div className={body}>
              <p id={descriptionId} className="text-sm text-gray-500 dark:text-gray-400">
                Your PIN was shown once, when it was created, and can&apos;t be shown again. Use the PIN you noted then.
                If you&apos;ve lost it, generate a new one.
              </p>
              <p className="mt-3 text-sm font-medium" style={{ color: COLORS.text }}>
                A new PIN works immediately, and your current PIN stops working.
              </p>
              {error && (
                <p className="mt-3 text-sm text-red-600" role="alert">
                  {error}
                </p>
              )}
            </div>
            <div className={footer} style={{ borderColor: COLORS.border, background: COLORS.cardBg }}>
              <Button type="button" variant="outline" className="rounded-lg border-border" onClick={close}>
                Close
              </Button>
              <Button
                type="button"
                className="rounded-lg"
                onClick={() => {
                  setError(null);
                  setStep({ kind: "password", replace: true });
                }}
              >
                Generate replacement PIN
              </Button>
            </div>
          </>
        )}

        {step.kind === "password" && (
          <form onSubmit={submit} className="flex flex-col flex-1" noValidate>
            <div className={body}>
              <p id={descriptionId} className="text-sm text-gray-500 dark:text-gray-400 mb-4">
                {step.replace
                  ? "Enter your account password to generate a replacement PIN. Your current PIN keeps working unless you confirm."
                  : "Enter your account password to create your manager PIN. It will be shown only once."}
              </p>
              <label htmlFor={`${titleId}-password`} className="block text-sm font-medium mb-1.5" style={{ color: COLORS.text }}>
                Account password
              </label>
              <Input
                ref={passwordRef}
                id={`${titleId}-password`}
                type="password"
                autoComplete="current-password"
                autoFocus
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={isVerifying}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
              />
              {error && (
                <p id={errorId} className="mt-2 text-sm text-red-600" role="alert">
                  {error}
                </p>
              )}
            </div>
            <div className={footer} style={{ borderColor: COLORS.border, background: COLORS.cardBg }}>
              <Button type="button" variant="outline" className="rounded-lg border-border" onClick={backFromPassword}>
                Cancel
              </Button>
              <Button type="submit" className="rounded-lg" disabled={!password || isVerifying}>
                {isVerifying ? "Verifying…" : step.replace ? "Verify and replace PIN" : "Verify and create PIN"}
              </Button>
            </div>
          </form>
        )}

        {step.kind === "shown" && (
          <>
            <div className={`${body} text-center`}>
              <div className="mx-auto w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center mb-4">
                <svg viewBox="0 0 24 24" className="w-6 h-6 text-primary" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                  <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
                </svg>
              </div>
              <p id={descriptionId} className="text-sm text-gray-500 dark:text-gray-400 mb-2">
                Use this PIN to approve Void and Refund requests. Keep this secure!
              </p>
              <p className="text-sm font-medium mb-6" style={{ color: COLORS.text }}>
                {step.replaced
                  ? "Your previous PIN no longer works. Note this PIN now: it won't be shown again after you close this window."
                  : "Note this PIN now: it won't be shown again after you close this window."}
              </p>
              {/* Six separate blocks; digits stay masked until the manager presses Show. */}
              <div
                className="flex justify-center gap-2 mb-6"
                role="group"
                aria-label={pinVisible ? `PIN ${step.pin.split("").join(" ")}` : "PIN hidden"}
              >
                {Array.from({ length: Math.max(6, step.pin.length) }, (_, i) => (
                  <div
                    key={i}
                    aria-hidden
                    className="w-11 h-14 rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-700 dark:bg-gray-800 flex items-center justify-center text-2xl font-mono font-bold text-gray-900 dark:text-white"
                  >
                    {pinVisible ? step.pin[i] ?? "" : step.pin[i] ? "•" : ""}
                  </div>
                ))}
              </div>
            </div>
            <div className={footer} style={{ borderColor: COLORS.border, background: COLORS.cardBg }}>
              <Button type="button" variant="outline" className="rounded-lg border-border" onClick={close}>
                Close
              </Button>
              {/* Brand purple, fixed like the rest of this always-light dialog. */}
              <Button
                type="button"
                // Fixed width so swapping "Show" ↔ "Hide" (and the eye icons) doesn't resize the button.
                className="w-24 justify-center rounded-lg gap-1.5 bg-[#5b2a86] text-white hover:bg-[#4a2270]"
                onClick={() => setPinVisible((v) => !v)}
                aria-pressed={pinVisible}
              >
                {pinVisible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                {pinVisible ? "Hide" : "Show"}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
