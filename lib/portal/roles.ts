/** The owner Roles, named as the Enterprise Portal returns them (the Portal renamed "Admin" to "Admin"). */
export const SUPER_ROLES: readonly string[] = ["Admin", "CEO"];

/** Whether the Module is among those the Enterprise Portal allowed; the action never narrows it. */
export function canUse(allowedModules: readonly string[], module: string): boolean {
  return allowedModules.includes(module);
}

export const isManager = (role: string | undefined) =>
  role === "Manager" || role === "POS Manager";

/** Admin and CEO open every page outside a Module and see every location. */
export const isSuperUser = (role: string | undefined) => !!role && SUPER_ROLES.includes(role);

/** A manager over every location, limited to the Modules the Enterprise Portal granted; never the Dashboard. */
export const isGeneralManager = (role: string | undefined) => role === "General Manager";

/** Admin, CEO and General Manager see every location and use the location selector. */
export const seesAllLocations = (role: string | undefined) =>
  isSuperUser(role) || isGeneralManager(role);

/** CREOMS online storefront sales are company-wide, so only the General Manager and the Owner (Admin, CEO) see them; branch Managers don't. */
export const seesOnlineSales = (role: string | undefined) => seesAllLocations(role);

/** Managers are prompted but may skip; administrators and General Managers are exempt; others must declare daily. */
export const startingCashRule = (
  role: string | undefined,
): "mandatory" | "optional" | "exempt" =>
  seesAllLocations(role) ? "exempt" : isManager(role) ? "optional" : "mandatory";

/**
 * Probe (issue #39), under OVERVIEW: AI insights and Unusual activity. Decided by Role, not by an
 * Enterprise Portal Module grant. Managers see their own branch; the General Manager and the Owner see every branch.
 */
export const PROBE_ROLES: readonly string[] = ["Manager", "POS Manager", "General Manager", ...SUPER_ROLES];

export const mayOpenProbe = (role: string | undefined) => !!role && PROBE_ROLES.includes(role);

/** The POS-PROBE role a POS role opens the probe as: the owner (Admin, CEO) or a manager; anyone else can't. */
export const probeRoleFor = (role: string | undefined): "owner" | "manager" | null =>
  isSuperUser(role) ? "owner" : isManager(role) ? "manager" : null;
