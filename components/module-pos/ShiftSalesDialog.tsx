"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";

import { apiClient } from "@/components/module-pos/api";
import { Button } from "@/components/ui/button";
import type { StartingCashRecord } from "@/components/views/ViewStartingCash";

/** One payment a shift counts, with who rang up the sale (api-pos#72). */
export interface ShiftSale {
  orderId: number;
  orderNumber?: string | null;
  paidAt: string;
  amount: number;
  paymentMethod?: string | null;
  isCash: boolean;
  changeGiven: number;
  keptChange: number;
  /** The employee's name, or "Unknown employee" for an older sale with no recorded operator. */
  rungUpBy: string;
}

interface ShiftSalesResponse {
  openedBy: string;
  closedBy?: string | null;
  receipts: number;
  cashSales: number;
  nonCashSales: number;
  sales: ShiftSale[];
}

const peso = (n: number) =>
  `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" });

/**
 * Every sale in one branch shift and who rang it up. Several employees can sell into the same shift;
 * the opener and closer are shown separately because they are not necessarily the ones who sold.
 */
export function ShiftSalesDialog({ shift, onClose }: { shift: StartingCashRecord; onClose: () => void }) {
  const [data, setData] = useState<ShiftSalesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiClient.instance
      .get<ShiftSalesResponse>(`/api-pos/starting-cash/${shift.id}/sales`)
      .then((res) => active && setData(res.data))
      .catch((err) => {
        if (!active) return;
        const body = err?.response?.data;
        setError((typeof body === "string" && body) || body?.message || "Couldn't load this shift's sales.");
      });
    return () => {
      active = false;
    };
  }, [shift.id]);

  if (typeof document === "undefined") return null;

  const closedBy = shift.autoClosed ? "System (end of day)" : data?.closedBy || shift.endShiftCashierName || "Not closed yet";

  return createPortal(
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 99998, backgroundColor: "rgba(0, 0, 0, 0.6)" }} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shift-sales-title"
        style={{
          position: "fixed",
          top: "50%",
          left: "50%",
          transform: "translate(-50%, -50%)",
          zIndex: 99999,
          width: "94%",
          maxWidth: 760,
          maxHeight: "88vh",
          backgroundColor: "#ffffff",
          borderRadius: "var(--modal-top-radius, 1rem) var(--modal-top-radius, 1rem) var(--modal-bottom-radius, 1rem) var(--modal-bottom-radius, 1rem)",
          boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div style={{ padding: "16px 24px", borderBottom: "1px solid #e4e4e7", flexShrink: 0 }}>
          <h2 id="shift-sales-title" style={{ fontSize: 18, fontWeight: 600, margin: 0, color: "#18181b" }}>
            Shift sales · {shift.locationName || `Branch ${shift.locationId}`}
          </h2>
          <p className="text-xs text-muted-foreground mt-1 mb-0">
            {new Date(`${shift.businessDate}T00:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "short", day: "numeric" })}
            {" · "}Opened by <span className="font-medium text-foreground">{shift.cashierName}</span>
            {" · "}Closed by <span className="font-medium text-foreground">{closedBy}</span>
          </p>
        </div>

        <div style={{ padding: "16px 24px", overflowY: "auto", flex: 1 }}>
          {error ? (
            <p className="text-sm text-destructive m-0">{error}</p>
          ) : !data ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading sales…
            </div>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-3 mb-4 text-sm">
                <div className="rounded-lg border border-border px-3 py-2">
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Receipts</div>
                  <div className="font-semibold tabular-nums">{data.receipts}</div>
                </div>
                <div className="rounded-lg border border-border px-3 py-2">
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Cash sales</div>
                  <div className="font-semibold tabular-nums">{peso(data.cashSales)}</div>
                </div>
                <div className="rounded-lg border border-border px-3 py-2">
                  <div className="text-[11px] uppercase tracking-wider text-muted-foreground">GCash (not in drawer)</div>
                  <div className="font-semibold tabular-nums">{peso(data.nonCashSales)}</div>
                </div>
              </div>
              {data.sales.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-8 m-0">No sales in this shift yet.</p>
              ) : (
                <div className="rounded-lg border border-border overflow-x-auto">
                  <table className="w-full min-w-[560px] text-sm text-left border-collapse">
                    <thead>
                      <tr className="border-b border-border bg-muted/30 text-[11px] uppercase tracking-wider text-muted-foreground">
                        <th className="px-3 py-2 font-bold">Receipt</th>
                        <th className="px-3 py-2 font-bold">Time</th>
                        <th className="px-3 py-2 font-bold text-right">Amount</th>
                        <th className="px-3 py-2 font-bold">Payment</th>
                        <th className="px-3 py-2 font-bold">Rung up by</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.sales.map((s, i) => (
                        <tr key={`${s.orderId}-${i}`} className="border-b border-border/60 last:border-0">
                          <td className="px-3 py-2 font-medium">{s.orderNumber || `#${s.orderId}`}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{clock(s.paidAt)}</td>
                          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{peso(s.amount)}</td>
                          <td className="px-3 py-2">{s.paymentMethod || (s.isCash ? "Cash" : "—")}</td>
                          <td className={s.rungUpBy === "Unknown employee" ? "px-3 py-2 text-muted-foreground italic" : "px-3 py-2"}>
                            {s.rungUpBy}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-xs text-muted-foreground mt-3 mb-0">
                Everyone at the branch sells into this one shift and drawer. Refunds aren&apos;t listed here; they are in the
                shift&apos;s cash refunds.
              </p>
            </>
          )}
        </div>

        <div
          style={{
            padding: "12px 24px",
            borderTop: "1px solid #e4e4e7",
            display: "flex",
            justifyContent: "flex-end",
            backgroundColor: "#fafafa",
            flexShrink: 0,
          }}
        >
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </>,
    document.body
  );
}
