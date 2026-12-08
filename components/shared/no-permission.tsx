import { Lock } from "lucide-react";

/**
 * Shown in place of a page whose Module the Enterprise Portal granted but this POS Role may not use.
 * The Portal's grant is visible (the tab shows); POS's Role rules still decide (api-pos refuses the data too).
 */
export function NoPermission({ module }: { module: string }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center space-y-4 px-6 text-center animate-page-in">
      <div className="flex size-14 items-center justify-center rounded-full bg-muted">
        <Lock className="size-6 text-muted-foreground" aria-hidden />
      </div>
      <div className="space-y-2">
        <h2 className="text-title-sm font-semibold text-foreground">
          This account does not have permission to use this feature
        </h2>
        <p className="mx-auto max-w-sm text-sm text-muted-foreground">
          {module} is granted to you in the Enterprise Portal, but your POS Role cannot use it. Ask an
          Administrator to change your Role if you need it.
        </p>
      </div>
    </div>
  );
}
