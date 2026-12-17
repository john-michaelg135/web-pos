"use client";

// Issue #168: "Scan with camera" and "Upload QR image" for the PWD or Senior Citizen ID. Decoding happens in the browser; the frames,
// the image and the QR's text are held in memory only until they are read, and never sent, stored or logged.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Camera, ImageUp, Loader2, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { parsePwdQrPayload, type PwdQrParse } from "./pwdQr";
import type { SeniorPwdIdType } from "./seniorPwdDiscount";
import {
  ACCEPTED_IMAGE_LABEL,
  ACCEPTED_IMAGE_TYPES,
  MAX_IMAGE_LABEL,
  SCAN_FAILURE_MESSAGES,
  ScanError,
  cameraFailure,
  cameraUnavailable,
  decodeQr,
  decodeQrFromFile,
  pixelsOf,
  stopStream,
} from "./qrDecode";

const FRAME_INTERVAL_MS = 250;

type Status = { tone: "info" | "error"; text: string } | null;

const TYPE_LABEL: Record<SeniorPwdIdType, string> = { PWD: "PWD ID", Senior: "Senior Citizen ID" };

/** Why a decoded QR can't fill the form, or null when it can. */
export function parseProblem(result: PwdQrParse, idType: SeniorPwdIdType = "PWD"): string | null {
  switch (result.kind) {
    case "fields":
      return Object.keys(result.fields).length ? null : "The QR code has no details this form can use. Type the details from the ID.";
    case "url":
      return "This QR code only holds a web link, so there are no details to fill in. The link was not opened. Type the details from the ID.";
    case "malformed":
      return `${result.reason} Try again, or type the details from the ID.`;
    default:
      return `This QR code isn't in a ${TYPE_LABEL[idType]} format this POS can read. Type the details from the ID.`;
    case "wrong-type":
      return `This QR code is from a ${TYPE_LABEL[result.type]}, but ${TYPE_LABEL[idType]} is selected. Choose ${TYPE_LABEL[result.type]} and scan again, or type the details. Nothing was changed.`;
  }
}

interface PwdQrScannerProps {
  /** A decoded QR with details to fill. Anything else is explained here and never reaches the form. */
  onDetails: (result: Extract<PwdQrParse, { kind: "fields" }>) => void;
  /** The selected ID type: its QR labels are the ones read. Give the scanner key={idType} so a change restarts it. */
  idType: SeniorPwdIdType;
  disabled?: boolean;
}

export function PwdQrScanner({ onDetails, idType, disabled }: PwdQrScannerProps) {
  const idLabel = TYPE_LABEL[idType];
  const [cameraOn, setCameraOn] = useState(false);
  const [starting, setStarting] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [cameraIndex, setCameraIndex] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Each camera session has its own number: a stream or frame from an older session is dropped.
  const sessionRef = useRef(0);
  const onDetailsRef = useRef(onDetails);
  useEffect(() => {
    onDetailsRef.current = onDetails;
  }, [onDetails]);

  const helpId = useId();
  const previewId = useId();

  const stopCamera = useCallback(() => {
    sessionRef.current++;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    stopStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    if (canvasRef.current) { canvasRef.current.width = 0; canvasRef.current.height = 0; }
    setCameraOn(false);
    setStarting(false);
  }, []);

  // Closing the modal, switching to Senior Citizen or leaving the page unmounts this: the camera goes off.
  useEffect(() => stopCamera, [stopCamera]);

  const handleText = useCallback((text: string) => {
    const result = parsePwdQrPayload(text, idType);
    const problem = parseProblem(result, idType);
    if (problem || result.kind !== "fields") {
      setStatus({ tone: "error", text: problem ?? "" });
      return;
    }
    setStatus(null);
    onDetailsRef.current(result);
  }, [idType]);

  const startCamera = useCallback(async (deviceId?: string) => {
    stopCamera();
    const unavailable = cameraUnavailable();
    if (unavailable) {
      setStatus({ tone: "error", text: SCAN_FAILURE_MESSAGES[unavailable] });
      return;
    }
    const session = sessionRef.current;
    setStarting(true);
    setStatus({ tone: "info", text: "Starting the camera…" });
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: "environment" } },
      });
    } catch (err) {
      if (session !== sessionRef.current) return;
      setStarting(false);
      setStatus({ tone: "error", text: SCAN_FAILURE_MESSAGES[cameraFailure(err)] });
      return;
    }
    // Cancelled, closed or restarted while the browser was asking: let go of this camera at once.
    if (session !== sessionRef.current) {
      stopStream(stream);
      return;
    }
    streamRef.current = stream;
    setCameraOn(true);
    setStarting(false);
    setStatus({ tone: "info", text: "Scanning… Hold the ID's QR code inside the frame." });

    // Camera names are only listed once permission is granted.
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices?.()) ?? [];
      if (session !== sessionRef.current) return;
      const videos = devices.filter((d) => d.kind === "videoinput");
      setCameras(videos);
      const active = stream.getVideoTracks()[0]?.getSettings?.().deviceId;
      const index = videos.findIndex((d) => d.deviceId === active);
      if (index >= 0) setCameraIndex(index);
    } catch {
      setCameras([]);
    }
  }, [stopCamera]);

  // Attach the stream once the <video> is on screen, then read a frame every FRAME_INTERVAL_MS until a QR code is found.
  useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!cameraOn || !video || !stream) return;
    video.srcObject = stream;
    try {
      Promise.resolve(video.play?.()).catch(() => undefined);
    } catch {
      // Autoplay refused: the preview stays still, frames are still read.
    }

    const session = sessionRef.current;
    const current = () => session === sessionRef.current;
    const next = () => { if (current()) timerRef.current = setTimeout(readFrame, FRAME_INTERVAL_MS); };
    async function readFrame() {
      if (!current() || !video) return;
      if (video.readyState < 2 || !video.videoWidth) return next();
      try {
        canvasRef.current ??= document.createElement("canvas");
        const text = await decodeQr(pixelsOf(video, video.videoWidth, video.videoHeight, canvasRef.current));
        if (!current()) return;
        if (text !== null) {
          stopCamera();
          handleText(text);
          return;
        }
      } catch (err) {
        if (!current()) return;
        const failure = err instanceof ScanError ? err.failure : "decoder";
        if (failure !== "several-qr") {
          stopCamera();
          setStatus({ tone: "error", text: SCAN_FAILURE_MESSAGES[failure] });
          return;
        }
        setStatus({ tone: "info", text: "More than one QR code is in view. Show only the ID's QR code." });
      }
      next();
    }
    next();
  }, [cameraOn, handleText, stopCamera]);

  const switchCamera = () => {
    if (cameras.length < 2) return;
    const next = (cameraIndex + 1) % cameras.length;
    setCameraIndex(next);
    void startCamera(cameras[next].deviceId);
  };

  const cancelCamera = () => {
    stopCamera();
    setStatus({ tone: "info", text: "Scanning cancelled. The details were not changed." });
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    // Cleared at once, so choosing the same file again after a failure still triggers a read.
    input.value = "";
    if (!file) return;
    stopCamera();
    setReadingFile(true);
    setStatus({ tone: "info", text: "Reading the QR code…" });
    try {
      handleText(await decodeQrFromFile(file));
    } catch (err) {
      const failure = err instanceof ScanError ? err.failure : "unreadable-image";
      setStatus({ tone: "error", text: SCAN_FAILURE_MESSAGES[failure] });
    } finally {
      setReadingFile(false);
    }
  };

  const busy = starting || readingFile;

  return (
    <div className="sm:col-span-2 rounded-lg border border-dashed border-border p-3" aria-label={`Fill from the ${idLabel}'s QR code`} role="group">
      <p id={helpId} className="text-xs text-muted-foreground">
        Fill the details from the {idLabel}&apos;s QR code, or type them below. Upload a {ACCEPTED_IMAGE_LABEL} image up to {MAX_IMAGE_LABEL}.
        Reading the QR code does not verify the ID.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {!cameraOn && (
          <Button type="button" variant="outline" size="sm" disabled={disabled || busy} aria-describedby={helpId}
            onClick={() => void startCamera()}>
            {starting ? <Loader2 className="animate-spin" aria-hidden /> : <Camera aria-hidden />}
            Scan with camera
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" disabled={disabled || busy} aria-describedby={helpId}
          onClick={() => fileRef.current?.click()}>
          {readingFile ? <Loader2 className="animate-spin" aria-hidden /> : <ImageUp aria-hidden />}
          Upload QR image
        </Button>
        <input ref={fileRef} type="file" accept={ACCEPTED_IMAGE_TYPES.join(",")} className="sr-only" tabIndex={-1}
          aria-hidden data-testid="pwd-qr-file" onChange={onFile} />
      </div>

      {cameraOn && (
        <div className="mt-3">
          <div className="relative mx-auto aspect-square w-full max-w-[18rem] overflow-hidden rounded-lg bg-black">
            <video id={previewId} ref={videoRef} muted playsInline aria-label="Camera preview" className="h-full w-full object-cover" />
            <div aria-hidden className="pointer-events-none absolute inset-[15%] rounded-md border-2 border-white/80" />
          </div>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {cameras.length > 1 && (
              <Button type="button" variant="outline" size="sm" onClick={switchCamera} aria-controls={previewId}>
                <RefreshCw aria-hidden /> Switch camera
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={cancelCamera}>
              <X aria-hidden /> Cancel scan
            </Button>
          </div>
        </div>
      )}

      {/* Always rendered, so screen readers hear each change. */}
      <p role="status" aria-live={status?.tone === "error" ? "assertive" : "polite"} className={cn("mt-2 text-xs", !status && "sr-only", status?.tone === "error" ? "text-destructive" : "text-muted-foreground")}>
        {status?.text ?? ""}
      </p>
    </div>
  );
}
