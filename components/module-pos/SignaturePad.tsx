"use client";

import { useRef, useState, type PointerEvent } from "react";
import { Eraser } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Drawing size in canvas pixels; the API accepts up to 2000×1000. */
const WIDTH = 600;
const HEIGHT = 180;

/**
 * Stroke length (canvas pixels) before a drawing counts as signed, so a stray tap stays blank.
 * The API applies its own ink check as well.
 */
export const MIN_STROKE_LENGTH = 12;

interface SignaturePadProps {
  id?: string;
  /** PNG data URL once signed; null while blank or after Clear. */
  onChange: (signature: string | null) => void;
  disabled?: boolean;
  invalid?: boolean;
  /** Accessible name, e.g. "Signature of the person responsible". */
  label: string;
  describedBy?: string;
}

/**
 * A plain canvas pad for a finger, pen or mouse. Remount it (change its key) to empty it from
 * outside; Clear empties it from inside.
 */
export function SignaturePad({ id, onChange, disabled, invalid, label, describedBy }: SignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<{ x: number; y: number } | null>(null);
  const length = useRef(0);
  const [hasInk, setHasInk] = useState(false);

  const point = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * WIDTH) / (rect.width || WIDTH),
      y: ((e.clientY - rect.top) * HEIGHT) / (rect.height || HEIGHT),
    };
  };

  const context = () => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return null;
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#101828";
    return ctx;
  };

  const start = (e: PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const p = point(e);
    drawing.current = p;
    const ctx = context();
    ctx?.beginPath();
    ctx?.moveTo(p.x, p.y);
  };

  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const last = drawing.current;
    if (!last || disabled) return;
    const p = point(e);
    const ctx = context();
    ctx?.lineTo(p.x, p.y);
    ctx?.stroke();
    length.current += Math.hypot(p.x - last.x, p.y - last.y);
    drawing.current = p;
  };

  const end = () => {
    if (!drawing.current) return;
    drawing.current = null;
    const signed = length.current >= MIN_STROKE_LENGTH;
    setHasInk(signed);
    onChange(signed ? canvasRef.current?.toDataURL("image/png") ?? null : null);
  };

  const clear = () => {
    canvasRef.current?.getContext("2d")?.clearRect(0, 0, WIDTH, HEIGHT);
    length.current = 0;
    drawing.current = null;
    setHasInk(false);
    onChange(null);
  };

  return (
    <div>
      <div
        className={cn(
          "relative overflow-hidden rounded-lg border bg-white",
          invalid ? "border-destructive ring-1 ring-destructive" : "border-border",
          disabled && "opacity-60",
        )}
      >
        <canvas
          id={id}
          ref={canvasRef}
          width={WIDTH}
          height={HEIGHT}
          role="img"
          tabIndex={-1}
          aria-label={label}
          aria-describedby={describedBy}
          className="block h-[150px] w-full cursor-crosshair touch-none"
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={end}
          onPointerLeave={end}
          onPointerCancel={end}
        />
        {!hasInk && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
            Sign here
          </span>
        )}
        <span aria-hidden className="pointer-events-none absolute inset-x-6 bottom-8 border-b border-dashed border-border" />
      </div>
      <div className="mt-1 flex justify-end">
        <Button type="button" variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-xs" onClick={clear} disabled={disabled || !hasInk}>
          <Eraser className="h-3.5 w-3.5" aria-hidden />
          Clear
        </Button>
      </div>
    </div>
  );
}
