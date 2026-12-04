import { ViewProbe } from "@/pages/pos/ViewProbe";

export const metadata = {
  title: "Bren Raphael's | Point of Sale System",
  description: "Probe: what changed at the branch and what to look at next.",
};

export default function ProbePage() {
  return (
    <div className="px-4 py-7 sm:px-8">
      <ViewProbe />
    </div>
  );
}
