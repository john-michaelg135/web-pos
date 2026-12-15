import { Suspense } from "react";
import { ManageSettingsSkeleton, ViewManageSettings } from "@/components/views/ViewManageSettings";

export const metadata = {
  title: "Bren Raphael's | Point of Sale System",
  description: "Manage → Settings: institutional orders, low stock, the automatic Sales Summary, pricing and access.",
};

// Issue #164. The page reads ?tab=, so it renders inside Suspense. The skeleton has the page's padding built in.
export default function ManageSettingsPage() {
  return (
    <div className="w-full px-6 pt-8 pb-7 md:px-8">
      <Suspense fallback={<ManageSettingsSkeleton />}>
        <ViewManageSettings />
      </Suspense>
    </div>
  );
}
