"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useSingleFlight } from "@/hooks/use-single-flight";
import { createPortal } from "react-dom";
import { Loader2, PackagePlus } from "lucide-react";
import { apiClient } from "@/components/module-pos/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StockRequestFields, stockRequestReady } from "@/components/module-pos/StockRequestFields";
import { CustomSelect, isCustomSelectMenu } from "@/components/module-pos/CustomSelect";
import { newClientRequestId } from "@/components/module-pos/StockRequestHistory";

export interface RequestBranch {
  locationId: number;
  locationName: string;
}

/** A stocked variation at a branch (GET inventory/stock?locationId=…). */
export interface RequestableVariant {
  variationId: number;
  productName: string;
  variationName: string;
  sku?: string | null;
}

export interface StockRequestDraft {
  variationId: number;
  locationId: number;
  quantity: string;
  notes: string;
  clientRequestId: string;
}

/** "Ube Halaya — Pouch · 250g · SKU UBE-250": enough to tell similar items apart. */
export function variantOptionLabel(v: RequestableVariant): string {
  const parts = v.variationName.includes("|")
    ? v.variationName.split("|").map((p) => p.trim())
    : [v.variationName.trim()];
  const sku = v.sku?.trim() || (v.variationName.includes("|") ? parts[0] : "");
  const name = (v.variationName.includes("|") ? parts.slice(1) : parts).filter(Boolean).join(" · ");
  return [v.productName, [name, sku ? `SKU ${sku}` : ""].filter(Boolean).join(" · ")].filter(Boolean).join(" — ");
}

const noSubscribe = () => () => {};

type Variants =
  | { key: string; status: "ready"; items: RequestableVariant[] }
  | { key: string; status: "error" };

/**
 * Stock Levels: a floating box-plus button (placed like Probe Copilot's launcher) that opens the
 * Request stock form with a branch and a product variant to choose. Same fields, validation and
 * submission as View Stock → Request stock.
 */
export function RequestStockLauncher({
  branches,
  fixedLocationId,
  onSubmit,
}: {
  /** Branches the requester may request for (active stores and bazaars they're assigned to). */
  branches: RequestBranch[];
  /** The page's branch when it's already chosen; null on All Locations. */
  fixedLocationId: number | null;
  /** Sends the request; resolves true once IMS has it (or it's queued). */
  onSubmit: (draft: StockRequestDraft) => Promise<boolean>;
}) {
  const launcher = useRef<HTMLButtonElement>(null);
  // The button lives in <body>: the page wrapper's slide-in animation leaves a transform on it,
  // which would pin a fixed child to the page instead of the screen. Client-only, after hydration.
  const inBrowser = useSyncExternalStore(noSubscribe, () => true, () => false);
  const [open, setOpen] = useState(false);
  const [branchId, setBranchId] = useState("");
  const [variationId, setVariationId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [notes, setNotes] = useState("");
  const [clientRequestId, setClientRequestId] = useState(() => newClientRequestId());
  const submission = useSingleFlight();
  const submitting = submission.pending;
  const [variants, setVariants] = useState<Variants | null>(null);
  const [attempt, setAttempt] = useState(0);

  // The page's branch wins; on All Locations the requester picks one (never the first by default).
  const fixed = fixedLocationId != null && branches.some((b) => b.locationId === fixedLocationId) ? String(fixedLocationId) : "";
  const locationId = fixed || branchId;
  const [appliedFixed, setAppliedFixed] = useState(fixed);
  if (fixed !== appliedFixed) {
    setAppliedFixed(fixed);
    setVariationId("");
  }

  const openForm = () => {
    setBranchId("");
    setVariationId("");
    setQuantity("");
    setNotes("");
    setClientRequestId(newClientRequestId());
    setOpen(true);
  };

  const chooseBranch = (value: string) => {
    setBranchId(value);
    setVariationId(""); // a variant from another branch's list doesn't carry over
  };

  useEffect(() => {
    if (!open || !locationId) return;
    let stale = false;
    const key = `${locationId}:${attempt}`;
    apiClient.instance
      .get<RequestableVariant[]>("/api-pos/inventory/stock", { params: { locationId } })
      .then(({ data }) => {
        if (stale) return;
        const items = (Array.isArray(data) ? data : [])
          .map((d) => ({ variationId: Number(d.variationId), productName: d.productName ?? "", variationName: d.variationName ?? "", sku: d.sku }))
          .sort((a, b) => variantOptionLabel(a).localeCompare(variantOptionLabel(b)));
        setVariants({ key, status: "ready", items });
      })
      .catch(() => !stale && setVariants({ key, status: "error" }));
    return () => {
      stale = true;
    };
  }, [open, locationId, attempt]);

  const current = variants && variants.key === `${locationId}:${attempt}` ? variants : null;
  const items = current?.status === "ready" ? current.items : [];
  const variant = items.find((v) => String(v.variationId) === variationId) ?? null;
  const canSubmit = !!locationId && !!variant && stockRequestReady(quantity, notes) && !submitting;

  const submit = async () => {
    if (!canSubmit || !variant) return;
    if (!submission.begin()) return;
    try {
      const sent = await onSubmit({ variationId: variant.variationId, locationId: Number(locationId), quantity, notes, clientRequestId });
      if (sent) setOpen(false);
    } finally {
      submission.end();
    }
  };

  const fixedBranch = branches.find((b) => String(b.locationId) === fixed);
  const selectClass =
    "mt-1.5 w-full h-11 px-3 text-sm bg-card border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60";

  return (
    <>
      {inBrowser &&
        createPortal(
          <button
            ref={launcher}
            type="button"
            aria-label="Request stock"
            title="Request stock"
            onClick={openForm}
            // Always in the screen's lower-right corner (above the phone tab bar, h-16), under dialogs (z-[9999]).
            className="fixed bottom-[5.5rem] right-6 z-40 flex size-12 items-center justify-center rounded-full bg-[#5b2a86] text-white shadow-lg shadow-[#5b2a86]/30 transition hover:bg-[#4a2270] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b794d6] focus-visible:ring-offset-2 md:bottom-6"
          >
            <PackagePlus className="size-5" aria-hidden />
          </button>,
          document.body,
        )}
      <Dialog open={open} onOpenChange={(next) => !submitting && setOpen(next)}>
        <DialogContent
          className="w-[calc(100vw-2rem)] max-w-[32rem] flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0"
          // Picking from the variant menu (rendered outside the dialog) isn't a click outside.
          onInteractOutside={(e) => {
            if (isCustomSelectMenu(e.target)) e.preventDefault();
          }}
          onCloseAutoFocus={(e) => {
            // Back to the launcher, also when the click didn't focus it (Safari).
            e.preventDefault();
            launcher.current?.focus();
          }}
        >
          <DialogHeader className="shrink-0 px-6 py-4">
            <DialogTitle>Request stock</DialogTitle>
            <DialogDescription>Choose the item; IMS approves or rejects each request, and approved stock arrives under Receive Stock.</DialogDescription>
          </DialogHeader>

          <div className="min-h-0 space-y-5 overflow-y-auto px-6 py-5">
            <div>
              <label htmlFor="launcher-branch" className="text-sm font-medium">
                Branch <span className="text-destructive">*</span>
              </label>
              {fixedBranch ? (
                <p id="launcher-branch" className="m-0 mt-1.5 text-sm font-semibold">{fixedBranch.locationName}</p>
              ) : (
                <select id="launcher-branch" required value={branchId} onChange={(e) => chooseBranch(e.target.value)} disabled={submitting} className={selectClass}>
                  <option value="" disabled>Choose a branch</option>
                  {branches.map((b) => (
                    <option key={b.locationId} value={String(b.locationId)}>{b.locationName}</option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label htmlFor="launcher-variant" className="text-sm font-medium">
                Product variant <span className="text-destructive">*</span>
              </label>
              <CustomSelect
                id="launcher-variant"
                aria-describedby="launcher-variant-hint"
                className="mt-1.5"
                value={variant ? variationId : ""}
                onChange={setVariationId}
                disabled={!locationId || current?.status !== "ready" || items.length === 0 || submitting}
                placeholder={!locationId ? "Choose a branch first" : !current ? "Loading items…" : current.status === "error" ? "Items unavailable" : "Choose an item"}
                options={items.map((v) => ({ value: String(v.variationId), label: variantOptionLabel(v) }))}
              />
              <p id="launcher-variant-hint" className="m-0 mt-1 text-xs text-muted-foreground">
                {current?.status === "error" ? (
                  <span className="text-destructive">
                    The items couldn&apos;t be loaded.{" "}
                    <button type="button" onClick={() => setAttempt((n) => n + 1)} className="font-semibold underline underline-offset-2">Try again</button>
                  </span>
                ) : current?.status === "ready" && items.length === 0 ? (
                  "This branch has no stocked items to request."
                ) : (
                  "Items stocked at this branch."
                )}
              </p>
            </div>

            <StockRequestFields idPrefix="launcher" quantity={quantity} setQuantity={setQuantity} notes={notes} setNotes={setNotes} disabled={submitting} />
          </div>

          <DialogFooter className="shrink-0 gap-2 px-6 py-3">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={submitting}>Cancel</Button>
            <Button type="button" onClick={submit} disabled={!canSubmit}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {submitting ? "Sending to IMS…" : "Send request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
