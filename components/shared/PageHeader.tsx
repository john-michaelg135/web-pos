import type { ReactNode } from "react";

interface PageHeaderProps {
  title: string;
  /** A small pill beside the title, such as a status. */
  badge?: ReactNode;
  subtitle?: ReactNode;
  /** Buttons on the right, such as "New order". */
  actions?: ReactNode;
}

/** The title block at the top of a page, as in the Figma: title and badge over a grey subtitle, actions on the right. */
export function PageHeader({ title, badge, subtitle, actions }: PageHeaderProps) {
  return (
    <div className="flex shrink-0 flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 basis-full md:flex-1">
        <div className="flex items-center gap-2.5">
          <h1 className="text-headline-md font-bold tracking-tight text-foreground">{title}</h1>
          {badge}
        </div>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
