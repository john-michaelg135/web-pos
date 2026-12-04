import type { MyLocation } from "@/lib/useMyLocations";

/**
 * The branch this device's register rings sales up under (issue #42).
 *
 * Each branch has one drawer and one shift a day, shared by whoever is signed in. A manager
 * assigned to several branches who covers another branch's register must sell into that
 * branch's drawer, not their primary branch's, or the covered drawer comes up short in the
 * Money Audit. The choice is kept per device, because the register stays at its branch
 * while staff sign in and out.
 */
export const REGISTER_BRANCH_KEY = "pos:register-branch";

/** The saved branch if the user is still assigned to it, else their primary (or first) branch. */
export function pickRegisterBranch(locations: MyLocation[], savedId: number | null): MyLocation | null {
  return (
    locations.find((l) => Number(l.locationId) === savedId) ??
    locations.find((l) => l.isPrimary) ??
    locations[0] ??
    null
  );
}

export function readRegisterBranch(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const saved = Number(window.localStorage.getItem(REGISTER_BRANCH_KEY));
    return Number.isInteger(saved) && saved > 0 ? saved : null;
  } catch {
    return null;
  }
}

export function saveRegisterBranch(locationId: number) {
  try {
    window.localStorage.setItem(REGISTER_BRANCH_KEY, String(locationId));
  } catch {
    // Private mode or storage full: the choice lasts until the page reloads.
  }
}
