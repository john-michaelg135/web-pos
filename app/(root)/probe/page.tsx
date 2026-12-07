import { Suspense } from "react";
import { ProbeSkeleton, ViewProbe } from "@/components/views/ViewProbe";

export const metadata = {
  title: "Bren Raphael's | Point of Sale System",
  description: "Probe: what changed at the branch and what to look at next.",
};

// The page reads ?alert= (Copilot's link to the alert it explains). The skeleton has the page's padding built in.
export default function ProbePage() {
  return (
    <Suspense fallback={<ProbeSkeleton />}>
      <div className="w-full px-6 pt-8 pb-7 md:px-8">
        <ViewProbe />
      </div>
    </Suspense>
  );
}
