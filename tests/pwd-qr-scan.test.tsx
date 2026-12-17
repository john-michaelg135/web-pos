// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  formatPwdNumber,
  locationResets,
  matchPlace,
  parsePwdQrPayload,
  planScan,
  pwdFieldProblem,
  type PwdField,
} from "@/components/module-pos/pwdQr";
import { cameraFailure, imageFileProblem, MAX_IMAGE_BYTES } from "@/components/module-pos/qrDecode";
import type { SeniorPwdIdType } from "@/components/module-pos/seniorPwdDiscount";

// Issue #168: fill the Senior/PWD form from a PWD ID's QR code. Every payload here is synthetic.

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

const SAMPLE = JSON.stringify({
  pwdIdNumber: "0000000000000001",
  firstName: "Testa",
  middleName: "Sample",
  lastName: "Persona",
  suffix: "Jr.",
  street: "1 Example St.",
  barangay: "Barangay Uno",
  city: "City of Sampleton",
  province: "Sample Province",
  zipCode: "9999",
});

const empty: Record<PwdField, string> = {
  idNumber: "", pwdFirstName: "", pwdMiddleName: "", pwdLastName: "", pwdSuffix: "",
  pwdStreet: "", pwdBarangay: "", pwdCity: "", pwdProvince: "", pwdZipCode: "",
};

// ── Parsing ──────────────────────────────────────────────────────────────────────────────────────

describe("parsePwdQrPayload", () => {
  it("reads labelled JSON fields", () => {
    const r = parsePwdQrPayload(SAMPLE);
    expect(r).toEqual({
      kind: "fields",
      notes: [],
      fields: {
        idNumber: "0000000000000001", pwdFirstName: "Testa", pwdMiddleName: "Sample", pwdLastName: "Persona",
        pwdSuffix: "Jr.", pwdStreet: "1 Example St.", pwdBarangay: "Barangay Uno", pwdCity: "City of Sampleton",
        pwdProvince: "Sample Province", pwdZipCode: "9999",
      },
    });
  });

  it("reads Key: Value lines with differently written labels", () => {
    const r = parsePwdQrPayload("PWD ID No: 00-0000-000-0000002\nLAST_NAME= Persona\nFirst Name:  Testa \nZip: 9999");
    expect(r).toEqual({
      kind: "fields",
      notes: [],
      fields: { idNumber: "00-0000-000-0000002", pwdLastName: "Persona", pwdFirstName: "Testa", pwdZipCode: "9999" },
    });
  });

  it("reads a bare PWD number as the ID number only", () => {
    expect(parsePwdQrPayload("00-0000-000-0000003")).toEqual({ kind: "fields", fields: { idNumber: "00-0000-000-0000003" }, notes: [] });
    expect(parsePwdQrPayload("0000000000000003")).toMatchObject({ kind: "fields", fields: { idNumber: "0000000000000003" } });
  });

  it("never splits a full name or address", () => {
    const r = parsePwdQrPayload(JSON.stringify({ name: "Testa Sample Persona", address: "1 Example St., Sampleton", id_no: "TEST-0004" }));
    expect(r.kind).toBe("fields");
    if (r.kind !== "fields") return;
    expect(r.fields).toEqual({ idNumber: "TEST-0004" });
    expect(r.notes).toHaveLength(2);
  });

  it("drops a field given two different values", () => {
    const r = parsePwdQrPayload("Last Name: Persona\nSurname: Other\nFirst Name: Testa");
    expect(r).toMatchObject({ kind: "fields", fields: { pwdFirstName: "Testa" } });
    if (r.kind === "fields") expect(r.fields.pwdLastName).toBeUndefined();
  });

  it("treats a link as reference only", () => {
    expect(parsePwdQrPayload("https://registry.example.test/verify?id=123")).toEqual({ kind: "url" });
    expect(parsePwdQrPayload("javascript://alert(1)")).toEqual({ kind: "url" });
  });

  it("refuses malformed, oversized, unlabelled and unknown content", () => {
    expect(parsePwdQrPayload('{"firstName": "Tes')).toMatchObject({ kind: "malformed" });
    expect(parsePwdQrPayload("x".repeat(3000))).toMatchObject({ kind: "malformed" });
    expect(parsePwdQrPayload("Name\u0000Persona")).toMatchObject({ kind: "malformed" });
    expect(parsePwdQrPayload("   ")).toMatchObject({ kind: "malformed" });
    expect(parsePwdQrPayload("Just some text on a card")).toEqual({ kind: "unsupported" });
    expect(parsePwdQrPayload('{"color": "blue"}')).toEqual({ kind: "unsupported" });
    expect(parsePwdQrPayload("[1,2,3]")).toEqual({ kind: "unsupported" });
  });

  it("ignores values that are not text", () => {
    const r = parsePwdQrPayload(JSON.stringify({ firstName: { first: "<b>x</b>" }, lastName: ["a"], zip: 9999 }));
    expect(r).toEqual({ kind: "fields", fields: { pwdZipCode: "9999" }, notes: [] });
  });
});

describe("Senior Citizen IDs", () => {
  const SENIOR = JSON.stringify({ oscaIdNo: "OSCA-0000-0001", firstName: "Testa", lastName: "Persona", zipCode: "9999" });

  it("reads OSCA / senior ID labels and the generic ID label", () => {
    expect(parsePwdQrPayload(SENIOR, "Senior")).toEqual({
      kind: "fields",
      notes: [],
      fields: { idNumber: "OSCA-0000-0001", pwdFirstName: "Testa", pwdLastName: "Persona", pwdZipCode: "9999" },
    });
    expect(parsePwdQrPayload("Senior Citizen ID No: SC 0002\nLast Name: Persona", "Senior"))
      .toMatchObject({ kind: "fields", fields: { idNumber: "SC 0002", pwdLastName: "Persona" } });
    expect(parsePwdQrPayload("ID No: 0000000000000099", "Senior"))
      .toMatchObject({ kind: "fields", fields: { idNumber: "0000000000000099" } });
  });

  it("refuses a QR code labelled for the other ID type, filling nothing", () => {
    expect(parsePwdQrPayload(SAMPLE, "Senior")).toEqual({ kind: "wrong-type", type: "PWD" });
    expect(parsePwdQrPayload(SENIOR, "PWD")).toEqual({ kind: "wrong-type", type: "Senior" });
    expect(parsePwdQrPayload("00-0000-000-0000003", "Senior")).toEqual({ kind: "wrong-type", type: "PWD" });
  });

  it("never dashes a Senior ID number as a PWD number", () => {
    const plan = planScan(empty, { fields: { idNumber: "0000000000000099" }, notes: [] }, "Senior");
    expect(plan.fill.idNumber).toBe("0000000000000099");
  });
});

describe("planScan", () => {
  it("fills empty fields and never touches fields the QR lacks", () => {
    const plan = planScan({ ...empty, pwdStreet: "Kept St." }, { fields: { pwdFirstName: "Testa", idNumber: "0000000000000001" }, notes: [] });
    expect(plan.fill).toEqual({ pwdFirstName: "Testa", idNumber: "00-0000-000-0000001" });
    expect(plan.replacements).toEqual([]);
    expect(plan.fill.pwdStreet).toBeUndefined();
  });

  it("asks before replacing a different nonempty value, not for the same value", () => {
    const plan = planScan({ ...empty, pwdFirstName: "Other", pwdLastName: "PERSONA" }, { fields: { pwdFirstName: "Testa", pwdLastName: "Persona" }, notes: [] });
    expect(plan.replacements).toEqual([{ field: "pwdFirstName", current: "Other", scanned: "Testa" }]);
  });

  it("flags values the form can't hold instead of stripping or cutting them", () => {
    const plan = planScan(empty, {
      fields: { pwdLastName: "Peñaflor", pwdFirstName: "A".repeat(51), pwdZipCode: "123", idNumber: "AB" },
      notes: [],
    });
    expect(plan.fill).toEqual({});
    expect(plan.flagged.map((f) => f.field).sort()).toEqual(["idNumber", "pwdFirstName", "pwdLastName", "pwdZipCode"]);
  });

  it("routes places through matching and reports what a new province resets", () => {
    const current = { ...empty, pwdProvince: "Old Province", pwdCity: "Old City", pwdBarangay: "Old Brgy" };
    const plan = planScan(current, { fields: { pwdProvince: "Sample Province" }, notes: [] });
    expect(plan.location).toEqual({ pwdProvince: "Sample Province" });
    expect(locationResets(current, plan.location)).toEqual(["pwdCity", "pwdBarangay"]);
    expect(locationResets(current, { pwdProvince: "old province" })).toEqual([]);
  });

  it("formats and checks like the form", () => {
    expect(formatPwdNumber("1376000000000123")).toBe("13-7600-000-0000123");
    expect(formatPwdNumber("TEST-1")).toBe("TEST-1");
    expect(pwdFieldProblem("pwdStreet", "1 Example St., #2/B")).toBeNull();
    expect(pwdFieldProblem("pwdStreet", "<script>")).not.toBeNull();
  });
});

describe("matchPlace", () => {
  const places = [
    { code: "1", name: "City of Sampleton" },
    { code: "2", name: "Riverside" },
    { code: "3", name: "San Uno" },
    { code: "4", name: "San Uno" },
  ];
  it("matches one place by name, either way round", () => {
    expect(matchPlace(places, "city of sampleton")?.code).toBe("1");
    expect(matchPlace(places, "Sampleton City")?.code).toBe("1");
    expect(matchPlace(places, "RIVERSIDE")?.code).toBe("2");
  });
  it("selects nothing when none or several match", () => {
    expect(matchPlace(places, "Nowhere")).toBeNull();
    expect(matchPlace(places, "San Uno")).toBeNull();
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

const PSGC: Record<string, { code: string; name: string }[]> = {
  "https://psgc.gitlab.io/api/provinces/": [{ code: "0100", name: "Sample Province" }, { code: "0200", name: "Other Province" }],
  "https://psgc.gitlab.io/api/provinces/0100/cities-municipalities/": [{ code: "0101", name: "City of Sampleton" }],
  "https://psgc.gitlab.io/api/provinces/0200/cities-municipalities/": [{ code: "0201", name: "Elsewhere" }],
  "https://psgc.gitlab.io/api/cities-municipalities/0101/barangays/": [{ code: "0101001", name: "Barangay Uno" }],
  "https://psgc.gitlab.io/api/cities-municipalities/0201/barangays/": [{ code: "0201001", name: "Poblacion" }],
};
const fetchMock = vi.fn(async (url: string) => {
  const data = PSGC[url];
  if (!data) throw new Error(`unexpected fetch ${url}`);
  return { ok: true, status: 200, json: async () => structuredClone(data) } as Response;
});

const onProceed = vi.fn();
let latest: Record<string, string> = {};

async function renderForm(initial: Partial<Record<PwdField, string>> = {}, idType: SeniorPwdIdType = "PWD") {
  const PwdFormModal = (await import("@/components/module-pos/PwdFormModal")).default;
  function Harness() {
    const [show, setShow] = useState(true);
    const [type, setType] = useState<SeniorPwdIdType>(idType);
    const [v, setV] = useState<Record<PwdField, string>>({ ...empty, ...initial });
    const [errors, setErrorsState] = useState<Record<string, string>>({});
    const set = (k: PwdField) => (val: string) => setV((p) => ({ ...p, [k]: val }));
    latest = { ...v, idType: type };
    return (
      <>
        <button type="button" onClick={() => setShow((s) => !s)}>toggle modal</button>
        <PwdFormModal
          show={show} onClose={() => setShow(false)} onProceed={onProceed}
          idType={type} setIdType={setType} idNumber={v.idNumber} setIdNumber={set("idNumber")}
          pwdFirstName={v.pwdFirstName} setPwdFirstName={set("pwdFirstName")}
          pwdMiddleName={v.pwdMiddleName} setPwdMiddleName={set("pwdMiddleName")}
          pwdLastName={v.pwdLastName} setPwdLastName={set("pwdLastName")}
          pwdSuffix={v.pwdSuffix} setPwdSuffix={set("pwdSuffix")}
          pwdStreet={v.pwdStreet} setPwdStreet={set("pwdStreet")}
          pwdBarangay={v.pwdBarangay} setPwdBarangay={set("pwdBarangay")}
          pwdCity={v.pwdCity} setPwdCity={set("pwdCity")}
          pwdProvince={v.pwdProvince} setPwdProvince={set("pwdProvince")}
          pwdZipCode={v.pwdZipCode} setPwdZipCode={set("pwdZipCode")}
          errors={errors} setErrors={(fn) => setErrorsState(fn)}
        />
      </>
    );
  }
  return render(<Harness />);
}

const upload = async (name = "qr.png") => {
  const input = screen.getByTestId("pwd-qr-file") as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { files: [new File(["synthetic"], name, { type: "image/png" })] } });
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
  fetchMock.mockClear();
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
  vi.useRealTimers();
});

describe("PwdFormModal QR scanning", () => {
  it("offers camera and upload for both Senior Citizen and PWD IDs", async () => {
    await renderForm({}, "Senior");
    expect(screen.getByRole("button", { name: /scan with camera/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /upload qr image/i })).toBeTruthy();
    expect(screen.getByRole("group", { name: /senior citizen id's qr code/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "PWD ID" }));
    expect(screen.getByRole("group", { name: /pwd id's qr code/i })).toBeTruthy();
  });

  it("fills a Senior Citizen form from its QR code", async () => {
    decoder.file.mockResolvedValue(JSON.stringify({ oscaIdNo: "OSCA-0000-0001", firstName: "Testa", lastName: "Persona" }));
    await renderForm({}, "Senior");
    await upload();
    expect(latest).toMatchObject({ idType: "Senior", idNumber: "OSCA-0000-0001", pwdFirstName: "Testa", pwdLastName: "Persona" });
    expect(onProceed).not.toHaveBeenCalled();
  });

  it("refuses a PWD ID's QR code while Senior Citizen is selected, changing nothing", async () => {
    decoder.file.mockResolvedValue(SAMPLE);
    await renderForm({ pwdFirstName: "Existing" }, "Senior");
    await upload();
    expect(screen.getByText(/from a pwd id, but senior citizen id is selected/i)).toBeTruthy();
    expect(latest).toMatchObject({ idType: "Senior", idNumber: "", pwdFirstName: "Existing", pwdLastName: "" });
  });

  it("fills an empty form from an uploaded image, selects matching places, and never proceeds by itself", async () => {
    decoder.file.mockResolvedValue(SAMPLE);
    await renderForm();
    await upload();
    await waitFor(() => expect(latest.pwdBarangay).toBe("Barangay Uno"));
    expect(latest).toMatchObject({
      idNumber: "00-0000-000-0000001", pwdFirstName: "Testa", pwdMiddleName: "Sample", pwdLastName: "Persona",
      pwdSuffix: "Jr.", pwdStreet: "1 Example St.", pwdZipCode: "9999", pwdProvince: "Sample Province", pwdCity: "City of Sampleton",
    });
    expect(screen.getByText(/check every detail against the physical id/i)).toBeTruthy();
    expect(onProceed).not.toHaveBeenCalled();
    // Only the location lists were fetched: nothing about the scan left the browser.
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith("https://psgc.gitlab.io/api/"))).toBe(true);
  });

  it("asks before replacing details, and keeping them changes nothing", async () => {
    decoder.file.mockResolvedValue(JSON.stringify({ firstName: "Testa", lastName: "Persona" }));
    await renderForm({ pwdFirstName: "Existing", pwdStreet: "Kept St." });
    await upload();
    expect(screen.getByText(/replace the details already entered/i)).toBeTruthy();
    expect(latest.pwdFirstName).toBe("Existing");
    expect((screen.getByRole("button", { name: "Proceed" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /keep current details/i }));
    expect(latest).toMatchObject({ pwdFirstName: "Existing", pwdLastName: "", pwdStreet: "Kept St." });

    await upload();
    fireEvent.click(screen.getByRole("button", { name: /replace details/i }));
    expect(latest).toMatchObject({ pwdFirstName: "Testa", pwdLastName: "Persona", pwdStreet: "Kept St." });
  });

  it("flags places that don't match and leaves them for the cashier", async () => {
    decoder.file.mockResolvedValue(JSON.stringify({ province: "Sample Province", city: "Atlantis", barangay: "Barangay Uno" }));
    await renderForm();
    await upload();
    await waitFor(() => expect(screen.getAllByText(/not found in sample province/i).length).toBeGreaterThan(0));
    expect(latest).toMatchObject({ pwdProvince: "Sample Province", pwdCity: "", pwdBarangay: "" });
  });

  it("explains unusable QR codes and leaves the form alone", async () => {
    await renderForm({ pwdFirstName: "Existing" });
    for (const [payload, message] of [
      ["https://registry.example.test/v?id=1", /only holds a web link/i],
      ["hello world", /isn't in a pwd id format/i],
      ['{"firstName":', /incomplete or damaged/i],
    ] as const) {
      decoder.file.mockResolvedValueOnce(payload);
      await upload();
      expect(screen.getByText(message)).toBeTruthy();
    }
    expect(latest.pwdFirstName).toBe("Existing");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("registry.example.test"))).toBe(false);
  });

  it("shows file errors and lets the same file be picked again", async () => {
    const { ScanError } = await import("@/components/module-pos/qrDecode");
    decoder.file.mockRejectedValueOnce(new ScanError("no-qr")).mockResolvedValueOnce(JSON.stringify({ firstName: "Testa" }));
    await renderForm();
    await upload();
    expect(screen.getByText(/no qr code was found/i)).toBeTruthy();
    expect((screen.getByTestId("pwd-qr-file") as HTMLInputElement).value).toBe("");
    await upload();
    expect(latest.pwdFirstName).toBe("Testa");
  });

  it("flags values the form can't store without changing them", async () => {
    decoder.file.mockResolvedValue(JSON.stringify({ firstName: "Testa", lastName: "Peñaflor" }));
    await renderForm();
    await upload();
    expect(latest).toMatchObject({ pwdFirstName: "Testa", pwdLastName: "" });
    expect(screen.getAllByText(/can't store/i).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    expect(onProceed).not.toHaveBeenCalled();
  });

  it("scans from the camera and turns it off once a code is read", async () => {
    const { track, getUserMedia } = fakeCamera();
    decoder.frame.mockResolvedValueOnce(null).mockResolvedValue(JSON.stringify({ firstName: "Testa" }));
    await renderForm();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /scan with camera/i })); });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Camera preview")).toBeTruthy();
    expect(screen.getByRole("button", { name: /switch camera/i })).toBeTruthy();
    await waitFor(() => expect(latest.pwdFirstName).toBe("Testa"), { timeout: 3000 });
    expect(track.stop).toHaveBeenCalled();
    expect(screen.queryByLabelText("Camera preview")).toBeNull();
  });

  it("turns the camera off when cancelled, on closing the modal, and on switching ID type", async () => {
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
    // The Senior Citizen scanner is a fresh session, and switching back turns its camera off too.
    track = await start();
    fireEvent.click(screen.getByRole("radio", { name: "PWD ID" }));
    expect(track.stop).toHaveBeenCalled();

    track = await start();
    fireEvent.click(screen.getByText("toggle modal"));
    expect(track.stop).toHaveBeenCalled();
    fireEvent.click(screen.getByText("toggle modal"));

    track = await start();
    cleanup();
    expect(track.stop).toHaveBeenCalled();
  });

  it("explains a refused camera and keeps the upload option", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => { throw Object.assign(new Error("no"), { name: "NotAllowedError" }); }) },
    });
    await renderForm();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /scan with camera/i })); });
    expect(screen.getByText(/camera access was blocked/i)).toBeTruthy();
    expect((screen.getByRole("button", { name: /upload qr image/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("explains an insecure page", async () => {
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: false });
    await renderForm();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /scan with camera/i })); });
    expect(screen.getByText(/secure \(https\) page/i)).toBeTruthy();
  });
});
