// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ManagerPinDialog, {
  INCORRECT_PASSWORD_MESSAGE,
  VERIFICATION_UNAVAILABLE_MESSAGE,
  loadManagerPinStatus,
  revealManagerPin,
  type PinRevealOutcome,
  type PinStatusOutcome,
} from "@/components/module-pos/ManagerPinDialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const noPin = async (): Promise<PinStatusOutcome> => ({ ok: true, hasPin: false });
const hasPin = async (): Promise<PinStatusOutcome> => ({ ok: true, hasPin: true });

const passwordField = () => screen.getByLabelText("Account password") as HTMLInputElement;
const submitButton = () => screen.getByRole("button", { name: /Verify and (create|replace) PIN|Verifying…/ });

function typeAndSubmit(password: string) {
  fireEvent.change(passwordField(), { target: { value: password } });
  fireEvent.click(submitButton());
}

it("asks a manager without a PIN for their password and fetches no PIN on open", async () => {
  const reveal = vi.fn();
  render(<ManagerPinDialog onClose={() => {}} loadStatus={noPin} reveal={reveal} />);

  await screen.findByRole("heading", { name: "Confirm your password" });
  expect(screen.getByText("Enter your account password to create your manager PIN. It will be shown only once.")).toBeTruthy();
  expect(passwordField().type).toBe("password");
  expect(document.activeElement).toBe(passwordField());
  expect(reveal).not.toHaveBeenCalled();
});

it("cannot submit an empty password", async () => {
  const reveal = vi.fn();
  render(<ManagerPinDialog onClose={() => {}} loadStatus={noPin} reveal={reveal} />);
  await screen.findByLabelText("Account password");

  expect((submitButton() as HTMLButtonElement).disabled).toBe(true);
  fireEvent.submit(passwordField().form!);
  expect(reveal).not.toHaveBeenCalled();
});

it("shows Verifying… once and shows a first PIN once after a correct password", async () => {
  let finish!: (outcome: PinRevealOutcome) => void;
  const reveal = vi.fn(() => new Promise<PinRevealOutcome>((resolve) => { finish = resolve; }));
  render(<ManagerPinDialog onClose={() => {}} loadStatus={noPin} reveal={reveal} />);
  await screen.findByLabelText("Account password");

  typeAndSubmit("secret");
  expect(submitButton().textContent).toBe("Verifying…");
  fireEvent.submit(passwordField().form!);
  expect(reveal).toHaveBeenCalledOnce();
  expect(reveal.mock.calls[0]).toEqual(["secret", false, expect.any(AbortSignal)]);

  await act(async () => finish({ ok: true, pinCode: "082913" }));
  expect(screen.getByRole("heading", { name: "Your manager PIN" })).toBeTruthy();
  expect(screen.getByText("Note this PIN now: it won't be shown again after you close this window.")).toBeTruthy();
  // Masked in six blocks until the manager presses Show; leading zeros are kept.
  expect(screen.getByRole("group", { name: "PIN hidden" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show" }));
  expect(screen.getByRole("group", { name: "PIN 0 8 2 9 1 3" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Hide" }));
  expect(screen.getByRole("group", { name: "PIN hidden" })).toBeTruthy();
});

it("never reads back an existing PIN and offers only a replacement", async () => {
  const reveal = vi.fn();
  render(<ManagerPinDialog onClose={() => {}} loadStatus={hasPin} reveal={reveal} />);

  await screen.findByRole("button", { name: "Generate replacement PIN" });
  expect(screen.getByText(/Your PIN was shown once, when it was created, and can't be shown again/)).toBeTruthy();
  expect(screen.getByText(/your current PIN stops working/)).toBeTruthy();
  expect(screen.queryByLabelText("Account password")).toBeNull();
  expect(reveal).not.toHaveBeenCalled();
});

it("replaces the PIN only after the password is confirmed, and cancelling keeps the old one", async () => {
  const reveal = vi.fn(async (): Promise<PinRevealOutcome> => ({ ok: true, pinCode: "550011" }));
  render(<ManagerPinDialog onClose={() => {}} loadStatus={hasPin} reveal={reveal} />);

  fireEvent.click(await screen.findByRole("button", { name: "Generate replacement PIN" }));
  expect(screen.getByText(/Your current PIN keeps working unless you confirm/)).toBeTruthy();
  // Cancel goes back without replacing anything.
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("button", { name: "Generate replacement PIN" })).toBeTruthy();
  expect(reveal).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Generate replacement PIN" }));
  typeAndSubmit("secret");
  await screen.findByRole("heading", { name: "Your new manager PIN" });
  expect(reveal.mock.calls[0]).toEqual(["secret", true, expect.any(AbortSignal)]);
  expect(screen.getByText(/Your previous PIN no longer works/)).toBeTruthy();
});

it("keeps the PIN hidden, clears the field and lets the manager retry after a wrong password", async () => {
  const reveal = vi.fn(async (): Promise<PinRevealOutcome> => ({ ok: false, message: INCORRECT_PASSWORD_MESSAGE }));
  render(<ManagerPinDialog onClose={() => {}} loadStatus={hasPin} reveal={reveal} />);
  fireEvent.click(await screen.findByRole("button", { name: "Generate replacement PIN" }));

  typeAndSubmit("wrong");
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(INCORRECT_PASSWORD_MESSAGE));
  expect(passwordField().value).toBe("");
  expect(screen.queryByRole("group")).toBeNull();

  typeAndSubmit("again");
  await waitFor(() => expect(reveal).toHaveBeenCalledTimes(2));
});

it("switches to the replacement offer if a PIN was issued elsewhere meanwhile", async () => {
  const reveal = vi.fn(async (): Promise<PinRevealOutcome> => ({ ok: false, message: "You already have a manager PIN.", pinExists: true }));
  render(<ManagerPinDialog onClose={() => {}} loadStatus={noPin} reveal={reveal} />);
  await screen.findByLabelText("Account password");

  typeAndSubmit("secret");
  await screen.findByRole("button", { name: "Generate replacement PIN" });
  expect(screen.getByRole("alert").textContent).toBe("You already have a manager PIN.");
});

it("never shows a PIN that arrives after the dialog was cancelled", async () => {
  let finish!: (outcome: PinRevealOutcome) => void;
  let signal!: AbortSignal;
  const reveal = vi.fn((_password: string, _replace: boolean, s: AbortSignal) => {
    signal = s;
    return new Promise<PinRevealOutcome>((resolve) => { finish = resolve; });
  });
  const onClose = vi.fn();
  render(<ManagerPinDialog onClose={onClose} loadStatus={noPin} reveal={reveal} />);
  await screen.findByLabelText("Account password");

  typeAndSubmit("secret");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(signal.aborted).toBe(true);

  await act(async () => finish({ ok: true, pinCode: "482913" }));
  expect(screen.queryByRole("group")).toBeNull();
});

it("shows an error with a retry when the status can't load", async () => {
  const loadStatus = vi.fn()
    .mockResolvedValueOnce({ ok: false, message: "Unable to load your PIN details. Please try again." })
    .mockResolvedValueOnce({ ok: true, hasPin: false });
  render(<ManagerPinDialog onClose={() => {}} loadStatus={loadStatus} reveal={vi.fn()} />);

  await screen.findByText("Unable to load your PIN details. Please try again.");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByLabelText("Account password");
});

it("requires a fresh password each time it opens", async () => {
  const reveal = vi.fn(async (): Promise<PinRevealOutcome> => ({ ok: true, pinCode: "482913" }));
  const { unmount } = render(<ManagerPinDialog onClose={() => {}} loadStatus={noPin} reveal={reveal} />);
  await screen.findByLabelText("Account password");
  typeAndSubmit("secret");
  await screen.findByRole("heading", { name: "Your manager PIN" });
  unmount();

  render(<ManagerPinDialog onClose={() => {}} loadStatus={hasPin} reveal={reveal} />);
  await screen.findByRole("button", { name: "Generate replacement PIN" });
  expect(screen.queryByRole("group")).toBeNull();
});

const respond = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

it("posts the password and replace flag in the body only and maps server answers", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(respond(200, { pinCode: "482913", replaced: false }))
    .mockResolvedValueOnce(respond(422, { message: "anything" }))
    .mockResolvedValueOnce(respond(409, { code: "pin_exists", message: "You already have a manager PIN." }))
    .mockResolvedValueOnce(respond(503, { message: "upstream detail" }))
    .mockRejectedValueOnce(new TypeError("network"));
  vi.stubGlobal("fetch", fetchMock);
  const signal = new AbortController().signal;

  expect(await revealManagerPin("secret", false, signal)).toEqual({ ok: true, pinCode: "482913" });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("/api/pos/user-pin");
  expect(init.method).toBe("POST");
  expect(JSON.parse(init.body)).toEqual({ password: "secret", replace: false });
  expect(await revealManagerPin("wrong", true, signal)).toEqual({ ok: false, message: INCORRECT_PASSWORD_MESSAGE });
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ password: "wrong", replace: true });
  expect(await revealManagerPin("secret", false, signal)).toEqual({ ok: false, message: "You already have a manager PIN.", pinExists: true });
  expect(await revealManagerPin("secret", false, signal)).toEqual({ ok: false, message: VERIFICATION_UNAVAILABLE_MESSAGE });
  expect(await revealManagerPin("secret", false, signal)).toEqual({ ok: false, message: VERIFICATION_UNAVAILABLE_MESSAGE });
});

it("reads only whether a PIN exists", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(respond(200, { hasPin: true }))
    .mockResolvedValueOnce(respond(500, {}));
  vi.stubGlobal("fetch", fetchMock);
  const signal = new AbortController().signal;

  expect(await loadManagerPinStatus(signal)).toEqual({ ok: true, hasPin: true });
  expect(fetchMock.mock.calls[0][0]).toBe("/api/pos/user-pin/status");
  expect((await loadManagerPinStatus(signal)).ok).toBe(false);
});
