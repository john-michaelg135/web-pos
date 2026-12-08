import { Lock } from "lucide-react";

/**
 * Widths use arbitrary values: the theme's --spacing-sm (8px) makes Tailwind's max-w-sm 8px wide.
 *
 * Shown in place of a page whose Module the Enterprise Portal granted but this POS Role may not use.
 * The Portal's grant is visible (the tab shows); POS's Role rules still decide (api-pos refuses the data too).
 */
export function NoPermission({ module }: { module: string }) {
  return (
    <div className="flex min-h-[60vh] w-full flex-col items-center justify-center gap-4 px-6 text-center animate-page-in">
      <div className="flex size-14 items-center justify-center rounded-full bg-muted">
        <Lock className="size-6 text-muted-foreground" aria-hidden />
      </div>
      <div className="flex w-full max-w-[36rem] flex-col items-center gap-2">
        <h2 className="text-title-sm font-semibold text-foreground">
          This account does not have permission to use this feature
        </h2>
        <p className="text-sm text-muted-foreground">
          {module} is granted to you in the Enterprise Portal, but your POS Role cannot use it. Ask an
          Administrator to change your Role if you need it.
        </p>
      </div>
    </div>
  );
}
