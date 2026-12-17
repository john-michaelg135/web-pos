// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  formatIdName,
  middleInitialProblem,
  nameProblem,
  normalizeMiddleInitial,
  readIdQr,
  verificationLinkFromQr,
  verificationUrlProblem,
} from "@/components/module-pos/seniorPwdIdDetails";
import { cameraFailure, imageFileProblem, MAX_IMAGE_BYTES } from "@/components/module-pos/qrDecode";
import type { SeniorPwdIdType } from "@/components/module-pos/seniorPwdDiscount";

// Issue #168: a Senior/PWD sale logs the name as printed on the ID (Last Name, First Name, Middle Initial) and the
// OSCA / PWD ID number. The ID's QR code is read only for its optional verification link. All values are synthetic.

const decoder = vi.hoisted(() => ({
  file: vi.fn<(file: File) => Promise<string>>(),
  frame: vi.fn<() => Promise<string | null>>(),
}));

vi.mock("@/components/module-pos/qrDecode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/module-pos/qrDecode")>();
  return {
    ...actual,
    decodeQrFromFile: (file: File) => decoder.file(file),
    decodeQr: () => decoder.frame(),
    // jsdom has no canvas.
    pixelsOf: () => ({}) as ImageData,
  };
});

const LINK = "https://registry.example.test/verify?id=TEST-0001";
const OTHER_LINK = "https://registry.example.test/verify?id=TEST-0002";

// ── Rules ────────────────────────────────────────────────────────────────────────────────────────

describe("ID name", () => {
  it("is saved in the ID's order: Last Name, First Name M.", () => {
    expect(formatIdName("Dela Cruz", "Juan", "r")).toBe("Dela Cruz, Juan R.");
    expect(formatIdName(" Persona ", " Testa  Ana ", "")).toBe("Persona, Testa Ana");
  });

  it("checks names and the middle initial", () => {
    expect(nameProblem("")).toBe("Required");
    expect(nameProblem("O'Neil-Santos")).toBeNull();
    expect(nameProblem("Ma. Luisa")).toBeNull();
    expect(nameProblem("Peñaflor")).not.toBeNull();
    expect(nameProblem("A".repeat(51))).not.toBeNull();
    expect(middleInitialProblem("")).toBeNull();
    expect(middleInitialProblem("R.")).toBeNull();
    expect(middleInitialProblem("RS")).not.toBeNull();
    expect(normalizeMiddleInitial("r")).toBe("R.");
  });
});

describe("verification link", () => {
  it("takes a plain web link from the QR code", () => {
    expect(verificationLinkFromQr(`  ${LINK}\n`)).toEqual({ ok: true, url: LINK });
    expect(verificationLinkFromQr("http://registry.example.test/v/1")).toEqual({ ok: true, url: "http://registry.example.test/v/1" });
  });

  it("refuses anything that isn't a safe web link", () => {
    for (const raw of [
      "", "Juan Dela Cruz", "00-0000-000-0000003", '{"id":"x"}', "javascript:alert(1)", "ftp://registry.example.test/a",
      "https://user:pw@registry.example.test/", "https://registry.example.test/a b", `https://registry.example.test/${"a".repeat(2048)}`,
    ]) {
      expect(verificationLinkFromQr(raw).ok, raw).toBe(false);
    }
  });

  it("is optional, and checked like api-pos when present", () => {
    expect(verificationUrlProblem("")).toBeNull();
    expect(verificationUrlProblem(LINK)).toBeNull();
    expect(verificationUrlProblem("data:text/html,x")).not.toBeNull();
  });
});

describe("readIdQr", () => {
  it("reads a link as the verification link", () => {
    expect(readIdQr(LINK, "PWD")).toEqual({ kind: "link", url: LINK });
    expect(readIdQr(LINK, "Senior")).toEqual({ kind: "link", url: LINK });
  });

  it("reads a QR that holds only the ID number", () => {
    expect(readIdQr("1376000000000123", "PWD")).toEqual({ kind: "id", idNumber: "13-7600-000-0000123" });
    expect(readIdQr(" 13-7600-000-0000123 ", "PWD")).toEqual({ kind: "id", idNumber: "13-7600-000-0000123" });
    expect(readIdQr("OSCA-2024-0001", "Senior")).toEqual({ kind: "id", idNumber: "OSCA-2024-0001" });
    // Only PWD numbers are dashed.
    expect(readIdQr("1376000000000123", "Senior")).toEqual({ kind: "id", idNumber: "1376000000000123" });
  });

  it("reads a link written without https://", () => {
    expect(readIdQr("www.registry.example.test/verify?id=TEST-0001", "PWD"))
      .toEqual({ kind: "link", url: "https://www.registry.example.test/verify?id=TEST-0001" });
    expect(readIdQr("registry.example.gov.ph/v/TEST-0001", "Senior"))
      .toEqual({ kind: "link", url: "https://registry.example.gov.ph/v/TEST-0001" });
  });

  it("reads the one link among other text", () => {
    expect(readIdQr(`Verify this ID at\n${LINK}`, "PWD")).toEqual({ kind: "link", url: LINK });
    expect(readIdQr(`${LINK} ${OTHER_LINK}`, "PWD").kind).toBe("none");
  });

  it("reads a labelled ID number", () => {
    expect(readIdQr("PWD ID NO: 13-7600-000-0000123", "PWD")).toEqual({ kind: "id", idNumber: "13-7600-000-0000123" });
    expect(readIdQr("ID:1376000000000123", "PWD")).toEqual({ kind: "id", idNumber: "13-7600-000-0000123" });
    expect(readIdQr("Name: Testa Persona\nOSCA ID No. OSCA-2024-0001\nBrgy: Uno", "Senior"))
      .toEqual({ kind: "id", idNumber: "OSCA-2024-0001" });
    expect(readIdQr("ID #: 2024-0001", "Senior")).toEqual({ kind: "id", idNumber: "2024-0001" });
    expect(readIdQr("IDNO 2024-0001", "Senior")).toEqual({ kind: "id", idNumber: "2024-0001" });
    expect(readIdQr("Idaho 123\nZip 4000", "Senior").kind).toBe("none");
    expect(readIdQr("ID-12345", "Senior")).toEqual({ kind: "id", idNumber: "ID-12345" });
    expect(readIdQr("OSCA 2024 0001", "Senior")).toEqual({ kind: "id", idNumber: "OSCA 2024 0001" });
    expect(readIdQr("Juan Dela Cruz 123", "Senior").kind).toBe("none");
  });

  it("reads the one PWD number among other text", () => {
    expect(readIdQr("PERSONA, TESTA S. 13-7600-000-0000123 SAMPLE CITY", "PWD"))
      .toEqual({ kind: "id", idNumber: "13-7600-000-0000123" });
    expect(readIdQr("13-7600-000-0000123 / 13-7600-000-0000999", "PWD").kind).toBe("none");
  });

  it("refuses anything else, showing what the code says", () => {
    for (const raw of ["", "Juan", "Dela Cruz Juan", "123", "javascript:alert(1)", '{"id":"OSCA-1"}', "ID#", "1".repeat(31)]) {
      expect(readIdQr(raw, "Senior").kind, raw).toBe("none");
    }
    expect(readIdQr("Dela Cruz\nJuan", "PWD")).toMatchObject({ kind: "none", text: "Dela Cruz Juan" });
    const long = readIdQr("x ".repeat(300), "PWD");
    expect(long.kind === "none" && long.text!.length).toBeLessThanOrEqual(201);
  });
});

describe("qrDecode checks", () => {
  it("accepts only supported images up to the limit", () => {
    expect(imageFileProblem(new File(["x"], "a.png", { type: "image/png" }))).toBeNull();
    expect(imageFileProblem(new File(["x"], "a.gif", { type: "image/gif" }))).toBe("file-type");
    const big = new File(["x"], "a.jpg", { type: "image/jpeg" });
    Object.defineProperty(big, "size", { value: MAX_IMAGE_BYTES + 1 });
    expect(imageFileProblem(big)).toBe("file-size");
  });
  it("names camera failures", () => {
    expect(cameraFailure({ name: "NotAllowedError" })).toBe("denied");
    expect(cameraFailure({ name: "NotFoundError" })).toBe("no-camera");
    expect(cameraFailure({ name: "NotReadableError" })).toBe("camera-busy");
    expect(cameraFailure({ name: "SecurityError" })).toBe("insecure");
  });
});

// ── The form ─────────────────────────────────────────────────────────────────────────────────────

type Values = { idNumber: string; last: string; first: string; mi: string; link: string };
const blank: Values = { idNumber: "", last: "", first: "", mi: "", link: "" };

const onProceed = vi.fn();
let latest: Values & { idType: SeniorPwdIdType } = { ...blank, idType: "PWD" };
const fetchMock = vi.fn();

async function renderForm(initial: Partial<Values> = {}, idType: SeniorPwdIdType = "PWD") {
  const PwdFormModal = (await import("@/components/module-pos/PwdFormModal")).default;
  function Harness() {
    const [show, setShow] = useState(true);
    const [type, setType] = useState<SeniorPwdIdType>(idType);
    const [v, setV] = useState<Values>({ ...blank, ...initial });
    const [errors, setErrorsState] = useState<Record<string, string>>({});
    const set = (k: keyof Values) => (val: string) => setV((p) => ({ ...p, [k]: val }));
    latest = { ...v, idType: type };
    return (
      <>
        <button type="button" onClick={() => setShow((s) => !s)}>toggle modal</button>
        <PwdFormModal
          show={show} onClose={() => setShow(false)} onProceed={onProceed}
          idType={type} setIdType={setType} idNumber={v.idNumber} setIdNumber={set("idNumber")}
          pwdLastName={v.last} setPwdLastName={set("last")}
          pwdFirstName={v.first} setPwdFirstName={set("first")}
          pwdMiddleInitial={v.mi} setPwdMiddleInitial={set("mi")}
          verificationUrl={v.link} setVerificationUrl={set("link")}
          errors={errors} setErrors={(fn) => setErrorsState(fn)}
        />
      </>
    );
  }
  return render(<Harness />);
}

const upload = async () => {
  const input = screen.getByTestId("pwd-qr-file") as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(["synthetic"], "qr.png", { type: "image/png" })] } });
  });
};

function fakeCamera() {
  const track = { stop: vi.fn(), getSettings: () => ({ deviceId: "cam-1" }) };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
  const getUserMedia = vi.fn(async () => stream);
  const enumerateDevices = vi.fn(async () => [
    { kind: "videoinput", deviceId: "cam-1", label: "Back" },
    { kind: "videoinput", deviceId: "cam-2", label: "Front" },
  ]);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia, enumerateDevices } });
  return { track, getUserMedia };
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  onProceed.mockClear();
  decoder.file.mockReset();
  decoder.frame.mockReset();
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
  Object.defineProperty(HTMLMediaElement.prototype, "readyState", { configurable: true, get: () => 4 });
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get: () => 640 });
  Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { configurable: true, get: () => 480 });
  Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: () => Promise.resolve() });
  Object.defineProperty(HTMLMediaElement.prototype, "srcObject", { configurable: true, writable: true, value: null });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Senior/PWD Details form", () => {
  it("asks only for the ID number and the name as printed, with no address fields", async () => {
    await renderForm({}, "Senior");
    expect(screen.getByLabelText(/osca id number/i)).toBeTruthy();
    expect(screen.getByLabelText(/last name/i)).toBeTruthy();
    expect(screen.getByLabelText(/first name/i)).toBeTruthy();
    expect(screen.getByLabelText("Middle Initial")).toBeTruthy();
    expect(screen.queryByText(/street|barangay|zip code|province/i)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "PWD ID" }));
    expect(screen.getByLabelText(/pwd id number/i)).toBeTruthy();
  });

  it("proceeds with the name and ID number only; the link is optional", async () => {
    await renderForm({ idNumber: "OSCA-0001", last: "dela cruz", first: "juan", mi: "r" }, "Senior");
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    expect(onProceed).toHaveBeenCalledTimes(1);
    expect(latest).toMatchObject({ last: "Dela Cruz", first: "Juan", mi: "R.", link: "" });
  });

  it("blocks Proceed until the required details are valid", async () => {
    await renderForm({ idNumber: "OS", last: "", first: "Juan", mi: "RS" });
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    expect(onProceed).not.toHaveBeenCalled();
    expect(screen.getByText("Required")).toBeTruthy();
    expect(screen.getByText(/one letter/i)).toBeTruthy();
  });

  it("offers camera and upload for both ID types", async () => {
    await renderForm({}, "Senior");
    expect(screen.getByRole("button", { name: /scan with camera/i })).toBeTruthy();
    expect(screen.getByRole("group", { name: /senior citizen id's qr code/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "PWD ID" }));
    expect(screen.getByRole("group", { name: /pwd id's qr code/i })).toBeTruthy();
  });

  it("saves the QR's link as the verification link, never opening it, and leaves other details alone", async () => {
    decoder.file.mockResolvedValue(LINK);
    await renderForm({ idNumber: "13-7600-000-0000123", last: "Persona", first: "Testa" });
    await upload();
    expect(latest).toMatchObject({ link: LINK, idNumber: "13-7600-000-0000123", last: "Persona", first: "Testa" });
    expect(screen.getByText(LINK).tagName).toBe("OUTPUT");
    expect(screen.queryByRole("link")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onProceed).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    expect(onProceed).toHaveBeenCalledTimes(1);
  });

  it("asks before replacing a saved link; keeping it changes nothing", async () => {
    decoder.file.mockResolvedValue(OTHER_LINK);
    await renderForm({ link: LINK });
    await upload();
    expect(screen.getByText(/replace the verification link/i)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Proceed" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /keep current link/i }));
    expect(latest.link).toBe(LINK);

    await upload();
    fireEvent.click(screen.getByRole("button", { name: /replace link/i }));
    expect(latest.link).toBe(OTHER_LINK);
  });

  it("explains a QR code with neither an ID number nor a link, and changes nothing", async () => {
    decoder.file.mockResolvedValue("Juan Dela Cruz");
    await renderForm({ link: LINK, last: "Persona", idNumber: "13-7600-000-0000123" });
    await upload();
    expect(screen.getByText(/doesn't hold an id number or a verification link/i).textContent).toContain("“Juan Dela Cruz”");
    expect(latest).toMatchObject({ link: LINK, last: "Persona", idNumber: "13-7600-000-0000123" });
  });

  it("fills the ID number from a QR that holds only the number, leaving the link alone", async () => {
    decoder.file.mockResolvedValue("1376000000000123");
    await renderForm({ link: LINK });
    await upload();
    expect(latest).toMatchObject({ idNumber: "13-7600-000-0000123", link: LINK });
    expect(screen.getByText(/id number read from the qr code/i)).toBeTruthy();
    expect(onProceed).not.toHaveBeenCalled();
  });

  it("fills a Senior Citizen ID number as scanned", async () => {
    decoder.file.mockResolvedValue("OSCA-2024-0001");
    await renderForm({}, "Senior");
    await upload();
    expect(latest).toMatchObject({ idType: "Senior", idNumber: "OSCA-2024-0001" });
  });

  it("asks before replacing a different ID number; the same number written differently needs no review", async () => {
    decoder.file.mockResolvedValue("13-7600-000-0000999");
    await renderForm({ idNumber: "13-7600-000-0000123" });
    await upload();
    expect(screen.getByText(/replace the id number/i)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Proceed" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /keep current id number/i }));
    expect(latest.idNumber).toBe("13-7600-000-0000123");

    await upload();
    fireEvent.click(screen.getByRole("button", { name: /replace id number/i }));
    expect(latest.idNumber).toBe("13-7600-000-0000999");

    decoder.file.mockResolvedValue("1376000000000999");
    await upload();
    expect(screen.queryByText(/replace the id number/i)).toBeNull();
    expect(latest.idNumber).toBe("13-7600-000-0000999");
  });

  it("removes the link, and clears it when the ID type changes", async () => {
    await renderForm({ link: LINK, idNumber: "13-7600-000-0000123" });
    fireEvent.click(screen.getByRole("button", { name: /remove/i }));
    expect(latest.link).toBe("");

    decoder.file.mockResolvedValue(LINK);
    await upload();
    expect(latest.link).toBe(LINK);
    fireEvent.click(screen.getByRole("radio", { name: "Senior Citizen ID" }));
    expect(latest).toMatchObject({ idType: "Senior", link: "", idNumber: "" });
  });

  it("shows file errors and lets the same file be picked again", async () => {
    const { ScanError } = await import("@/components/module-pos/qrDecode");
    decoder.file.mockRejectedValueOnce(new ScanError("no-qr")).mockResolvedValueOnce(LINK);
    await renderForm();
    await upload();
    expect(screen.getByText(/no qr code was found/i)).toBeTruthy();
    expect((screen.getByTestId("pwd-qr-file") as HTMLInputElement).value).toBe("");
    await upload();
    expect(latest.link).toBe(LINK);
  });

  it("reads the link from the camera and turns it off once read", async () => {
    const { track, getUserMedia } = fakeCamera();
    decoder.frame.mockResolvedValueOnce(null).mockResolvedValue(LINK);
    await renderForm();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /scan with camera/i })); });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /switch camera/i })).toBeTruthy();
    await waitFor(() => expect(latest.link).toBe(LINK), { timeout: 3000 });
    expect(track.stop).toHaveBeenCalled();
    expect(screen.queryByLabelText("Camera preview")).toBeNull();
  });

  it("turns the camera off when cancelled, on switching ID type, on closing and on unmount", async () => {
    decoder.frame.mockResolvedValue(null);
    await renderForm();
    const start = async () => {
      const cam = fakeCamera();
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /scan with camera/i })); });
      expect(screen.getByLabelText("Camera preview")).toBeTruthy();
      return cam.track;
    };

    let track = await start();
    fireEvent.click(screen.getByRole("button", { name: /cancel scan/i }));
    expect(track.stop).toHaveBeenCalled();

    track = await start();
    fireEvent.click(screen.getByRole("radio", { name: "Senior Citizen ID" }));
    expect(track.stop).toHaveBeenCalled();

    track = await start();
    fireEvent.click(screen.getByText("toggle modal"));
    expect(track.stop).toHaveBeenCalled();
    fireEvent.click(screen.getByText("toggle modal"));

    track = await start();
    cleanup();
    expect(track.stop).toHaveBeenCalled();
  });

  it("explains a refused camera and an insecure page, keeping upload available", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => { throw Object.assign(new Error("no"), { name: "NotAllowedError" }); }) },
    });
    await renderForm();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /scan with camera/i })); });
    expect(screen.getByText(/camera access was blocked/i)).toBeTruthy();
    expect((screen.getByRole("button", { name: /upload qr image/i }) as HTMLButtonElement).disabled).toBe(false);

    Object.defineProperty(window, "isSecureContext", { configurable: true, value: false });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /scan with camera/i })); });
    expect(screen.getByText(/secure \(https\) page/i)).toBeTruthy();
  });
});
