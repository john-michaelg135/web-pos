"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** Largest single request IMS accepts (the API enforces the same). */
export const MAX_STOCK_REQUEST_QUANTITY = 10000;

export const stockRequestQuantityValid = (quantity: string) => {
  const n = Number(quantity);
  return quantity !== "" && Number.isInteger(n) && n >= 1 && n <= MAX_STOCK_REQUEST_QUANTITY;
};

export const stockRequestNotesInvalid = (notes: string) => /[<>]/.test(notes);

/** Whole units from 1 to 10000 and a note without < or >: what both Request stock forms require. */
export const stockRequestReady = (quantity: string, notes: string) =>
  stockRequestQuantityValid(quantity) && notes.trim().length > 0 && notes.length <= 500 && !stockRequestNotesInvalid(notes);

/** Quantity and notes for a stock request to IMS, shared by View Stock and the Stock Levels launcher. */
export function StockRequestFields({
  idPrefix = "request",
  quantity,
  setQuantity,
  notes,
  setNotes,
  disabled,
}: {
  idPrefix?: string;
  quantity: string;
  setQuantity: (value: string) => void;
  notes: string;
  setNotes: (value: string) => void;
  disabled?: boolean;
}) {
  const notesInvalid = stockRequestNotesInvalid(notes);
  return (
    <>
      <div>
        <Label htmlFor={`${idPrefix}-quantity`}>Quantity to request <span className="text-destructive">*</span></Label>
        <Input
          id={`${idPrefix}-quantity`}
          type="number"
          inputMode="numeric"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value.replace(/[^0-9]/g, ""))}
          placeholder={`1 to ${MAX_STOCK_REQUEST_QUANTITY}`}
          max={MAX_STOCK_REQUEST_QUANTITY}
          min={1}
          step={1}
          className="mt-1.5 h-11 bg-card"
          disabled={disabled}
        />
        {quantity !== "" && !stockRequestQuantityValid(quantity) && (
          <p className="m-0 mt-1 text-xs text-destructive">Enter a whole number from 1 to {MAX_STOCK_REQUEST_QUANTITY}.</p>
        )}
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-notes`}>Notes for IMS <span className="text-destructive">*</span></Label>
        <Textarea
          id={`${idPrefix}-notes`}
          placeholder="Why is the stock needed? e.g. Weekend bazaar, expecting double the usual sales."
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          maxLength={500}
          rows={4}
          className="mt-1.5 resize-none bg-card"
          disabled={disabled}
        />
        <div className="mt-1 flex justify-between gap-2 text-xs">
          <span className="text-destructive">{notesInvalid ? "Notes cannot contain < or >." : ""}</span>
          <span className="text-muted-foreground tabular-nums">{notes.length}/500</span>
        </div>
      </div>
    </>
  );
}
