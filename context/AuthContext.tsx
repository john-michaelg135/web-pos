"use client";

import React, { createContext, useCallback, useContext, useMemo } from "react";
import type { PosAction } from "@/lib/permissions";
import type { Staff } from "@/lib/portal/client";
import { seesAllLocations } from "@/lib/portal/roles";
import { mayPerformAction, roleMayUseModule } from "@/lib/portal/modules";
import { clearRevisits } from "@/lib/revisit-cache";

type User = Staff & {
  /** Kept so existing callers that read a user id keep compiling; the Enterprise Portal sends no numeric id. */
  id: string;
  /** Admin, CEO and General Manager: every location, full rights in the Modules they hold. */
  isSuperUser: boolean;
  locationId?: number;
};

type AuthContextType = {
  user: User | null;
  isLoading: boolean;
  logout: () => void;
  /** Is `moduleName` one the Enterprise Portal allowed? The action never narrows it. */
  can: (moduleName: string, action?: PosAction) => boolean;
  canRead: (moduleName: string) => boolean;
  /** Modules the Portal granted that this POS Role may not use: their tab shows, the page says "no permission". */
  restricted: string[];
  /** The granted and restricted Modules as one string: kept page data is keyed by it (api-pos#94). */
  grants: string;
};

type Value = { staff: Staff | null; modules: string[]; restricted?: string[] };

const NONE: string[] = [];
const StaffContext = createContext<Value>({ staff: null, modules: [], restricted: NONE });

/** Fed by the root layout with the Staff member and Modules the guard validated for this page. */
export const StaffProvider = ({
  staff,
  modules,
  restricted = NONE,
  children,
}: Value & { children: React.ReactNode }) => {
  const value = useMemo(() => ({ staff, modules, restricted }), [staff, modules, restricted]);

  return <StaffContext.Provider value={value}>{children}</StaffContext.Provider>;
};

/** Signing out of POS signs the Staff member out of the Enterprise Portal. */
const logout = () => {
  // api-pos#94: kept page data goes now, in this tab and every other one.
  clearRevisits();
  const form = document.createElement("form");

  form.method = "POST";
  form.action = "/api/portal/logout";
  document.body.appendChild(form);
  form.submit();
};

export const useAuth = (): AuthContextType => {
  const { staff, modules, restricted = NONE } = useContext(StaffContext);

  const user = useMemo<User | null>(
    () => (staff ? { ...staff, id: staff.username, isSuperUser: seesAllLocations(staff.role) } : null),
    [staff],
  );

  const can = useCallback(
    (moduleName: string, action: PosAction = "read") =>
      !!staff &&
      modules.includes(moduleName) &&
      roleMayUseModule(staff.role, moduleName) &&
      mayPerformAction(staff.role, moduleName, action),
    [staff, modules],
  );

  const grants = useMemo(() => JSON.stringify([[...modules].sort(), [...restricted].sort()]), [modules, restricted]);

  return { user, isLoading: false, logout, can, canRead: can, restricted, grants };
};
