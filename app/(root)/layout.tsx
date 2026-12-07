import { RootShell } from "@/components/shared/RootShell";
import { loadMyLocationsEarly } from "@/lib/portal/my-locations-server";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // Not awaited: the frame streams at once and the branch lookup follows when api-pos answers (issue #68).
  return <RootShell earlyLocations={loadMyLocationsEarly()}>{children}</RootShell>;
}
