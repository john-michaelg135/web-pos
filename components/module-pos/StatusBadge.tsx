import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const tones = {
  neutral: "bg-zinc-500/10 text-zinc-600 dark:text-zinc-300",
  blue: "bg-blue-500/10 text-blue-600 dark:text-blue-300",
  purple: "bg-[#efe6f8] text-[#652a9d]",
  amber: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  green: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  red: "bg-destructive/10 text-destructive",
} as const;

export type StatusTone = keyof typeof tones;

export function StatusBadge({ tone, children, className }: { tone: StatusTone; children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex min-h-[26px] shrink-0 items-center whitespace-nowrap rounded-full px-3 text-[11px] font-bold", tones[tone], className)}>{children}</span>;
}
