"use client";

import { setUrlTab, useUrlTab } from "@/lib/useUrlTab";
import { useEffect, useState, useCallback, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { toast } from "@/lib/toast";
import { Loader2, Plus, Trash2 } from "lucide-react";

import { apiClient } from "@/components/module-pos/api";
import { readBranches } from "@/lib/branch-list";
import { readStaffDirectory, type PosUserRow } from "@/lib/staff-directory";
import { LocationResponseDto } from "@/components/module-pos/api/api";
import { CustomSelect } from "@/components/module-pos/CustomSelect";

import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { LocationManagementTabs } from "@/components/module-pos/LocationManagementTabs";
import { Tabs, TabsContent } from "@/components/ui/tabs";

import { BranchStaffSkeleton, BranchTableSkeleton, LocationManagementSkeleton, StaffTableSkeleton } from "@/components/shared/PageSkeleton";
import { cn } from "@/lib/utils";

// Table look shared with the Order Management list view.
const TABLE_CARD = "mt-4 bg-card border border-border rounded-xl shadow-sm overflow-hidden";
const TH = "px-5 py-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider";
const TR = "hover:bg-muted/10 transition-colors border-b border-border last:border-b-0";
const PILL = "inline-flex items-center text-[10px] font-bold uppercase px-2 py-0.5 rounded-[6px] border whitespace-nowrap";
const ACTION_BUTTON =
  "h-8 px-4 rounded-lg border border-primary/25 bg-transparent text-xs font-bold uppercase text-primary transition-colors hover:bg-primary/10 cursor-pointer";

type PillTone = "brand" | "indigo" | "teal" | "orange";

// Same tints as the order type badges (store / institutional / online / pre-order).
function pillStyle(tone: PillTone = "brand"): CSSProperties {
  if (tone === "brand") {
    return {
      background: "color-mix(in oklch, var(--primary) 10%, transparent)",
      color: "var(--primary)",
      borderColor: "color-mix(in oklch, var(--primary) 20%, transparent)",
    };
  }
  return {
    background: `var(--badge-${tone})`,
    color: `var(--badge-${tone}-foreground)`,
    borderColor: `color-mix(in oklch, var(--badge-${tone}-foreground) 20%, transparent)`,
  };
}

const LOCATION_TONE: Record<string, PillTone> = { store: "brand", bazaar: "indigo", commissary: "teal" };

/**
 * Where the staff directory stands (api-pos#84). It is read only once Staff or a branch roster needs it: "idle"
 * until then. "error" is not an empty directory: nothing is known, so no staffing rule may be relaxed on it.
 */
type DirectoryStatus = "idle" | "loading" | "ready" | "error";

/** Employees sharing a role at a one-per-role branch, as api-pos returns them with a 409 (api-pos#72). */
interface RosterConflict {
  role: string;
  employees: { assignmentId: number; authUserId: string; name: string }[];
}

/** The 409 api-pos sends when a branch would end up with two employees in one role. */
function rosterConflictOf(err: unknown): { message: string; conflicts: RosterConflict[] } | null {
  const response = (err as { response?: { status?: number; data?: { message?: string; conflicts?: RosterConflict[] } } })?.response;
  if (response?.status !== 409 || !Array.isArray(response.data?.conflicts)) return null;
  return { message: response.data?.message ?? "", conflicts: response.data.conflicts };
}

const sameRole = (a?: string | null, b?: string | null) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Best-effort human message from an unknown thrown value / axios-ish error. */
function errorMessage(err: unknown, fallback: string): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const e = err as { message?: string; error?: { title?: string } };
    return e.error?.title || e.message || fallback;
  }
  return fallback;
}

/**
 * Portal-based modal shell using inline styles for layout so it renders
 * correctly regardless of Tailwind utility availability. Mirrors the working
 * ProductFormDialog pattern.
 */
function ModalShell({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer: React.ReactNode;
}) {
  if (!open) return null;
  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      <div
        onClick={onClose}
        style={{ position: "fixed", inset: 0, zIndex: 99998, backgroundColor: "rgba(0, 0, 0, 0.6)" }}
      />
      <div
        style={{
          position: "fixed",
          top: "50%",
          left: "50%",
          transform: "translate(-50%, -50%)",
          zIndex: 99999,
          width: "100%",
          maxWidth: 460,
          maxHeight: "90vh",
          backgroundColor: "#ffffff",
          borderRadius: "var(--modal-top-radius, 1rem) var(--modal-top-radius, 1rem) var(--modal-bottom-radius, 1rem) var(--modal-bottom-radius, 1rem)",
          boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: "16px 24px",
            borderBottom: "1px solid #e4e4e7",
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0, color: "#18181b" }}>{title}</h2>
        </div>

        {/* Body */}
        <div style={{ padding: "20px 24px", overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: 16 }}>
          {children}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: "12px 24px",
            borderTop: "1px solid #e4e4e7",
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            backgroundColor: "#fafafa",
            borderRadius: "0 0 var(--modal-bottom-radius, 1rem) var(--modal-bottom-radius, 1rem)",
            flexShrink: 0,
          }}
        >
          {footer}
        </div>
      </div>
    </>,
    document.body
  );
}

/** The staff directory couldn't be read: not the same as no staff. */
function DirectoryError({ message, onRetry, className }: { message: string; onRetry: () => void; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center gap-2 text-center", className)}>
      <p className="text-sm text-destructive m-0">{message || "Couldn't load the staff list."}</p>
      <Button size="sm" variant="outline" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

export default function ViewLocationsManagement() {
  const activeTab = useUrlTab(["branches", "staff"], "branches");
  const { user } = useAuth();
  const router = useRouter();

  const isSuperUser = !!user?.isSuperUser;

  const [locations, setLocations] = useState<LocationResponseDto[]>([]);
  const [users, setUsers] = useState<PosUserRow[]>([]);
  const [loadingLocations, setLoadingLocations] = useState(true);
  const [pendingBranches, setPendingBranches] = useState<Set<number>>(new Set());
  const pendingBranchesRef = useRef(new Set<number>());
  const locationsRevision = useRef(0);
  const locationsRead = useRef(0);
  const [usersStatus, setUsersStatus] = useState<DirectoryStatus>("idle");
  const [usersError, setUsersError] = useState("");
  const loadingUsers = usersStatus === "idle" || usersStatus === "loading";
  const who = user?.username ?? "";

  // Branch dialog state
  const [branchDialogOpen, setBranchDialogOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<LocationResponseDto | null>(null);
  const [branchName, setBranchName] = useState("");
  const [branchType, setBranchType] = useState("Store");
  // "Allow multiple employees": follows the type (on for bazaars) until it is switched by hand.
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [allowMultipleTouched, setAllowMultipleTouched] = useState(false);
  const [rosterConflicts, setRosterConflicts] = useState<RosterConflict[]>([]);
  const [savingBranch, setSavingBranch] = useState(false);

  // Assignment dialog state
  const [assignDialogOpen, setAssignDialogOpen] = useState(false);
  const [assignUser, setAssignUser] = useState<PosUserRow | null>(null);
  const [assignLocationId, setAssignLocationId] = useState<string>("");
  const [savingAssign, setSavingAssign] = useState(false);

  // ── Access guard: super admins only ──
  useEffect(() => {
    if (!isSuperUser) {
      router.replace("/no-access");
    }
  }, [isSuperUser, router]);

  // After a change, the list is read fresh: one already on its way may predate it.
  const loadLocations = useCallback(async (fresh = false) => {
    const revision = locationsRevision.current;
    const read = ++locationsRead.current;
    try {
      if (!fresh) setLoadingLocations(true);
      const result = await readBranches({ fresh });
      if (revision !== locationsRevision.current || read !== locationsRead.current) return;
      setLocations((current) => result.map((branch) => {
        const pending = current.find((item) => item.locationId === branch.locationId);
        return pending && pendingBranchesRef.current.has(Number(branch.locationId))
          ? { ...branch, isActive: pending.isActive }
          : branch;
      }));
    } catch (err) {
      console.error("Failed to load locations:", err);
      toast.error("Failed to load branches.");
    } finally {
      if (!fresh) setLoadingLocations(false);
    }
  }, []);

  // The staff directory (api-pos#84). A refresh after a change keeps the rows on screen until the new ones arrive;
  // `fresh` skips a read already on its way, which may predate the change.
  const loadUsers = useCallback(async (fresh = false) => {
    setUsersStatus((status) => (status === "ready" ? "ready" : "loading"));
    try {
      setUsers(await readStaffDirectory({ who, fresh }));
      setUsersError("");
      setUsersStatus("ready");
    } catch (err: unknown) {
      console.error("Failed to load POS users:", err);
      setUsersError(errorMessage(err, "Failed to load POS users."));
      setUsersStatus("error");
    }
  }, [who]);

  // Branch rows come first, on their own. The directory waits until something shows it.
  useEffect(() => {
    if (!isSuperUser) return;
    const load = async () => {
      await loadLocations();
    };
    void load();
  }, [isSuperUser, loadLocations]);

  // Staff tab, or a dialog that shows or checks a branch's roster. A failed read waits for Retry.
  const needsUsers = activeTab === "staff" || (branchDialogOpen && !!editingBranch) || assignDialogOpen;
  useEffect(() => {
    if (!isSuperUser || !needsUsers || usersStatus !== "idle") return;
    const load = async () => {
      await loadUsers();
    };
    void load();
  }, [isSuperUser, needsUsers, usersStatus, loadUsers]);

  // The page (and its chosen tab) shows once the open tab's first rows are in; until then the skeleton, with
  // no tab chosen, as on the other pages. Later reads keep the page and load inside the tab.
  const [revealed, setRevealed] = useState(false);
  if (!revealed && isSuperUser && !loadingLocations && (activeTab !== "staff" || !loadingUsers)) setRevealed(true);

  // ── Branch handlers ──
  const openCreateBranch = () => {
    setEditingBranch(null);
    setBranchName("");
    setBranchType("Store");
    setAllowMultiple(false);
    setAllowMultipleTouched(false);
    setRosterConflicts([]);
    setBranchDialogOpen(true);
  };

  const openEditBranch = (branch: LocationResponseDto) => {
    setEditingBranch(branch);
    setBranchName(branch.locationName ?? "");
    setBranchType(branch.locationType ?? "Store");
    setAllowMultiple(!!branch.allowMultipleEmployees);
    setAllowMultipleTouched(true);
    setRosterConflicts([]);
    setBranchDialogOpen(true);
  };

  // After a branch change, api-pos sends the branch list to IMS (X-Scms-Sync: ok | failed) and
  // tells HRMS about store/bazaar changes (X-Hrms-Sync: ok | failed | off | skipped). The change
  // itself is saved either way; only a failure is worth a warning.
  const warnIfSyncFailed = (response: { headers?: unknown }) => {
    const headers = response.headers as Record<string, string | undefined> | undefined;
    const failed = [
      headers?.["x-scms-sync"] === "failed" ? "IMS" : null,
      headers?.["x-hrms-sync"] === "failed" ? "HRMS" : null,
    ].filter(Boolean);
    if (failed.length > 0) {
      toast.warning(`Saved, but ${failed.join(" and ")} ${failed.length > 1 ? "weren't" : "wasn't"} updated. Use "Sync branches" to send it again.`);
    }
  };

  // After an assignment, api-pos tells HRMS the person works at another store or bazaar
  // (X-Hrms-Sync: ok | failed | off | skipped) and passes on what HRMS did (X-Hrms-Outcome).
  // A move adds a note to the success toast; a failure, or a move HRMS couldn't make, gets a warning.
  const hrmsStaffSync = (headers: Headers, name: string): { moved: boolean; warning: string | null } => {
    const status = headers.get("x-hrms-sync");
    const outcome = headers.get("x-hrms-outcome");
    if (status === "failed") return { moved: false, warning: `Saved, but HRMS wasn't updated. Update ${name}'s branch in HRMS.` };
    if (status !== "ok") return { moved: false, warning: null };
    const warning =
      outcome === "not-linked" ? `HRMS has no employee linked to ${name}'s POS account, so it wasn't updated.`
      : outcome === "unknown-workplace" ? `HRMS doesn't have this branch yet. Use "Sync branches", then assign ${name} again.`
      : outcome === "closed-workplace" ? "This branch is closed in HRMS, so HRMS wasn't updated."
      : null;
    return { moved: outcome === "moved", warning };
  };

  type SyncReport = {
    scms?: { success?: boolean; locationCount?: number; message?: string };
    hrms?: { status?: "ok" | "failed" | "off" | "skipped"; branchCount?: number; message?: string };
  };

  // One line per system, e.g. "IMS: sent 9 locations · HRMS: sent 9 stores and bazaars".
  // IMS still receives the retired, hidden Commissary; leave it out of the count shown here so
  // both numbers match the branches on this page.
  const describeSync = (report: SyncReport) => {
    const imsCount = report.scms?.locationCount;
    const ims = report.scms?.success
      ? `IMS: sent ${imsCount === undefined ? "all" : Math.max(imsCount - 1, 0)} locations`
      : "IMS: not updated";
    const hrms =
      report.hrms?.status === "ok" ? `HRMS: sent ${report.hrms.branchCount ?? "all"} stores and bazaars`
      : report.hrms?.status === "off" ? "HRMS: not set up"
      : "HRMS: not updated";
    return `${ims} · ${hrms}`;
  };

  const [syncingBranches, setSyncingBranches] = useState(false);
  const syncBranches = async () => {
    try {
      setSyncingBranches(true);
      const { data } = await apiClient.instance.post<SyncReport>("/api-pos/locations/sync");
      const failed = data.scms?.success === false || data.hrms?.status === "failed";
      if (failed) toast.warning(describeSync(data));
      else toast.success(describeSync(data));
    } catch (err: unknown) {
      console.error("Failed to sync branches:", err);
      const report = (err as { response?: { data?: SyncReport } })?.response?.data;
      toast.error(report?.scms || report?.hrms ? describeSync(report) : errorMessage(err, "Couldn't reach IMS or HRMS. Try again in a moment."));
    } finally {
      setSyncingBranches(false);
    }
  };

  const saveBranch = async () => {
    const name = branchName.trim();
    if (!name) {
      toast.error("Branch name is required.");
      return;
    }
    try {
      setSavingBranch(true);
      if (editingBranch) {
        const response = await apiClient.apiPos.locationsUpdate(Number(editingBranch.locationId), {
          locationName: name,
          locationType: branchType,
          allowMultipleEmployees: allowMultiple,
        });
        toast.success("Branch updated.");
        warnIfSyncFailed(response);
      } else {
        const response = await apiClient.apiPos.locationsCreate({
          locationName: name,
          locationType: branchType,
          allowMultipleEmployees: allowMultiple,
        });
        toast.success("Branch created.");
        warnIfSyncFailed(response);
      }
      setBranchDialogOpen(false);
      // A renamed branch shows its new name in Staff once the directory is read again.
      await Promise.all([loadLocations(true), editingBranch && usersStatus !== "idle" ? loadUsers(true) : null]);
    } catch (err: unknown) {
      // Turning the option off while two employees share a role: nothing was saved; list who to move.
      const conflict = rosterConflictOf(err);
      if (conflict) {
        setRosterConflicts(conflict.conflicts);
        toast.error(conflict.message || "Some assignments need attention first.");
        return;
      }
      console.error("Failed to save branch:", err);
      toast.error(errorMessage(err, "Failed to save branch."));
    } finally {
      setSavingBranch(false);
    }
  };

  const toggleBranchActive = async (branch: LocationResponseDto) => {
    const id = Number(branch.locationId);
    if (pendingBranchesRef.current.has(id)) return;
    pendingBranchesRef.current.add(id);
    setPendingBranches(new Set(pendingBranchesRef.current));
    locationsRevision.current++;
    setLocations((current) => current.map((item) => item.locationId === branch.locationId
      ? { ...item, isActive: !branch.isActive } : item));
    try {
      const response = await apiClient.apiPos.locationsUpdate(id, {
        isActive: !branch.isActive,
      });
      toast.success(branch.isActive ? "Branch deactivated." : "Branch activated.");
      warnIfSyncFailed(response);
    } catch (err: unknown) {
      setLocations((current) => current.map((item) => item.locationId === branch.locationId
        ? { ...item, isActive: branch.isActive } : item));
      console.error("Failed to toggle branch:", err);
      toast.error("Failed to update branch status.");
    } finally {
      locationsRevision.current++;
      pendingBranchesRef.current.delete(id);
      setPendingBranches(new Set(pendingBranchesRef.current));
    }
    await loadLocations(true);
  };

  // ── Assignment handlers ──
  const openAssign = (user: PosUserRow) => {
    setAssignUser(user);
    // Preselect the current branch so reassigning starts from where they are.
    const current = user.locations[0];
    setAssignLocationId(current ? String(current.locationId) : "");
    setAssignDialogOpen(true);
  };

  const saveAssignment = async () => {
    if (!assignUser || !assignLocationId) {
      toast.error("Select a location.");
      return;
    }
    const wasReassign = assignUser.locations.length > 0;
    try {
      setSavingAssign(true);
      const res = await fetch("/api/pos-users/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authUserId: assignUser.authUserId,
          locationId: Number(assignLocationId),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const names = (body.conflicts as RosterConflict[] | undefined)
          ?.flatMap((c) => c.employees.map((e) => e.name))
          .join(", ");
        throw new Error(
          `${body.message || `Request failed (${res.status})`}${res.status === 409 && names ? ` Assigned now: ${names}.` : ""}`
        );
      }
      const hrms = hrmsStaffSync(res.headers, assignUser.fullName);
      toast.success(
        `${wasReassign
          ? `${assignUser.fullName} reassigned.`
          : `Location assigned to ${assignUser.fullName}.`}${hrms.moved ? " HRMS updated too." : ""}`
      );
      if (hrms.warning) toast.warning(hrms.warning);
      setAssignDialogOpen(false);
      await loadUsers(true);
    } catch (err: unknown) {
      console.error("Failed to assign location:", err);
      toast.error(errorMessage(err, "Failed to assign location."));
    } finally {
      setSavingAssign(false);
    }
  };

  const removeAssignment = async (assignmentId: number, userName: string) => {
    try {
      const res = await fetch(`/api/pos-users/assign?id=${assignmentId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || `Request failed (${res.status})`);
      }
      toast.success(`Removed a location from ${userName}.`);
      setRosterConflicts((current) =>
        current
          .map((c) => ({ ...c, employees: c.employees.filter((e) => e.assignmentId !== assignmentId) }))
          .filter((c) => c.employees.length > 1)
      );
      await loadUsers(true);
    } catch (err: unknown) {
      console.error("Failed to remove assignment:", err);
      toast.error(errorMessage(err, "Failed to remove assignment."));
    }
  };

  if (!isSuperUser || !revealed) {
    return (
      <LocationManagementSkeleton tab={activeTab} />
    );
  }

  const listedBranches = locations.filter((loc) =>
    Number(loc.locationId) !== 999 && loc.locationType?.toLowerCase() !== "commissary" &&
    loc.locationName?.trim().toLowerCase() !== "commissary"
  );
  const activeBranches = locations.filter((l) => l.isActive);

  // Who is assigned where, for the Branches roster and the one-per-role check.
  const rosterOf = (locationId: number | string | undefined) =>
    users.filter((u) => u.locations.some((l) => l.locationId === Number(locationId)));

  // The branch being managed: its staff by role, and (with the option switched off) the roles held by
  // more than one of them, which must be resolved before the change can be saved. A 409 from api-pos
  // (someone assigned in the meantime) adds its roles too.
  const branchStaff = editingBranch
    ? rosterOf(editingBranch.locationId).map((u) => ({
        assignmentId: u.locations.find((l) => l.locationId === Number(editingBranch.locationId))?.id ?? 0,
        name: u.fullName || u.username,
        role: u.role || "No role",
      }))
    : [];
  const staffByRole = Object.entries(
    branchStaff.reduce<Record<string, typeof branchStaff>>((groups, member) => {
      const key = Object.keys(groups).find((role) => sameRole(role, member.role)) ?? member.role;
      (groups[key] ??= []).push(member);
      return groups;
    }, {})
  ).sort(([a], [b]) => a.localeCompare(b));
  const conflictRoles = allowMultiple
    ? []
    : staffByRole
        .filter(([role, members]) => members.length > 1 || rosterConflicts.some((c) => sameRole(c.role, role)))
        .map(([role]) => role);
  const hasRosterConflict = conflictRoles.length > 0;
  // Switching "Allow multiple employees" off needs the roster to check; until it is read (or when it can't be),
  // the change waits. api-pos checks again on save either way.
  const rosterUnknown = usersStatus !== "ready";
  const needsRosterCheck = !!editingBranch && !!editingBranch.allowMultipleEmployees && !allowMultiple;
  const blockedOnRoster = needsRosterCheck && rosterUnknown;

  // Same rule api-pos enforces: a branch without "Allow multiple employees" takes one employee per role.
  const assignLocation = locations.find((l) => String(l.locationId) === assignLocationId);
  const assignBlockedBy =
    assignUser && assignLocation && !assignLocation.allowMultipleEmployees && usersStatus === "ready"
      ? rosterOf(assignLocation.locationId).filter(
          (u) => u.authUserId !== assignUser.authUserId && sameRole(u.role, assignUser.role)
        )
      : [];

  return (
    <div className="w-full py-8 px-6 md:px-8 space-y-6">
      <div>
        <h1 className="text-headline-md font-bold tracking-tight text-foreground">Location Management</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Manage branches and assign staff to the locations they work at.
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setUrlTab} className="w-full">
        <LocationManagementTabs />

        {/* ── Branches ── */}
        <TabsContent value="branches" className="mt-4">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 space-y-0">
              <div className="space-y-1.5 min-w-0">
                <CardTitle className="text-base">Branches</CardTitle>
                <p className="text-sm text-muted-foreground">
                  The stores and bazaars your business sells from. Switch a branch off to
                  hide it from sales and assignments without losing its history.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                {/* Sends every location (Commissary included) to IMS, and the stores and bazaars to HRMS:
                    for the first sync, or a retry after a failed automatic one. */}
                <Button size="sm" variant="outline" onClick={syncBranches} disabled={syncingBranches} className="gap-1.5">
                  {syncingBranches && <Loader2 className="w-4 h-4 animate-spin" />}
                  Sync branches
                </Button>
                <Button size="sm" onClick={openCreateBranch} className="gap-1.5">
                  <Plus className="w-4 h-4" /> Add Branch
                </Button>
              </div>
            </CardHeader>
          </Card>

          <div className={TABLE_CARD}>
              {loadingLocations ? (
                <BranchTableSkeleton />
              ) : listedBranches.length === 0 ? (
                <p className="text-sm text-muted-foreground py-8 text-center">
                  No branches yet. Add your first branch.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[640px]">
                    <thead>
                      <tr className="border-b border-border bg-muted/30">
                        <th className={`${TH} w-[32%]`}>Name</th>
                        <th className={`${TH} w-[22%]`}>Type</th>
                        <th className={`${TH} w-[24%]`}>Status</th>
                        <th className={TH}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {listedBranches.map((loc) => (
                        <tr key={loc.locationId} className={TR}>
                          <td className="px-5 py-4 text-sm font-medium text-muted-foreground align-middle">{loc.locationName}</td>
                          <td className="px-5 py-4 align-middle">
                            <span className={PILL} style={pillStyle(LOCATION_TONE[(loc.locationType ?? "").toLowerCase()])}>
                              {loc.locationType}
                            </span>
                          </td>
                          <td className="px-5 py-4 align-middle">
                            <div className="flex items-center gap-2">
                              <Switch
                                aria-label={`Active status for ${loc.locationName}`}
                                checked={!!loc.isActive}
                                disabled={pendingBranches.has(Number(loc.locationId))}
                                onCheckedChange={() => toggleBranchActive(loc)}
                              />
                              <span className="text-xs text-muted-foreground">
                                {loc.isActive ? "Active" : "Inactive"}
                              </span>
                            </div>
                          </td>
                          <td className="px-5 py-4 whitespace-nowrap align-middle">
                            <button type="button" onClick={() => openEditBranch(loc)} className={ACTION_BUTTON}>
                              Manage
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
          </div>
        </TabsContent>

        {/* ── Staff Assignment ── */}
        <TabsContent value="staff" className="mt-4">
          <Card>
            <CardHeader className="space-y-1.5">
              <CardTitle className="text-base">Staff Assignment</CardTitle>
              <p className="text-sm text-muted-foreground">
                Assign each employee the branch they work at. Each employee works
                at one branch, so reassigning replaces their current location.
                A branch takes one employee per role unless &ldquo;Allow multiple
                employees&rdquo; is on for it.
                Staff without an assignment are limited until a location is set.
                Super admins see all locations and don&apos;t need an assignment.
              </p>
            </CardHeader>
          </Card>

          <div className={TABLE_CARD}>
              {usersStatus === "error" ? (
                <DirectoryError message={usersError} onRetry={() => void loadUsers(true)} className="py-8" />
              ) : loadingUsers ? (
                <StaffTableSkeleton />
              ) : users.length === 0 ? (
                <p className="text-sm text-muted-foreground py-8 text-center">
                  No users found.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[720px]">
                    <thead>
                      <tr className="border-b border-border bg-muted/30">
                        <th className={`${TH} w-[28%]`}>Employee</th>
                        <th className={`${TH} w-[18%]`}>Role</th>
                        <th className={`${TH} w-[32%]`}>Assigned Location</th>
                        <th className={TH}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((u) => (
                        <tr key={u.authUserId} className={TR}>
                          <td className="px-5 py-4 text-sm font-medium text-muted-foreground align-middle">
                            <span>{u.fullName}</span>
                            <div className="text-[11px] text-muted-foreground mt-1 font-medium">{u.username}</div>
                          </td>
                          <td className="px-5 py-4 align-middle">
                            <span className={PILL} style={pillStyle()}>{u.role}</span>
                          </td>
                          <td className="px-5 py-4 align-middle">
                            {u.locations.length === 0 ? (
                              <span className={PILL} style={pillStyle("orange")}>Unassigned</span>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {u.locations.map((l) => (
                                  <span key={l.id} className="inline-flex items-center gap-1.5">
                                    <span className="inline-flex items-center rounded-[6px] border border-primary/20 bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                                      {l.locationName}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => removeAssignment(l.id, u.fullName)}
                                      className="inline-flex size-6 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                                      title="Remove assignment"
                                      aria-label={`Remove ${l.locationName}`}
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-5 py-4 whitespace-nowrap align-middle">
                            <button type="button" onClick={() => openAssign(u)} className={ACTION_BUTTON}>
                              {u.locations.length > 0 ? "Reassign" : "Assign"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
          </div>
        </TabsContent>
      </Tabs>

      {/* ── Branch dialog ── */}
      <ModalShell
        open={branchDialogOpen}
        onClose={() => setBranchDialogOpen(false)}
        title={editingBranch ? "Manage Branch" : "Add Branch"}
        footer={
          <>
            <Button variant="outline" onClick={() => setBranchDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={saveBranch} disabled={savingBranch || hasRosterConflict || blockedOnRoster}>
              {savingBranch && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
              {editingBranch ? "Save" : "Create"}
            </Button>
          </>
        }
      >
        <div className="space-y-1.5">
          <Label htmlFor="branch-name">Branch Name</Label>
          <Input
            id="branch-name"
            value={branchName}
            onChange={(e) => setBranchName(e.target.value)}
            placeholder="e.g. SM North Branch"
            maxLength={100}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Type</Label>
          <CustomSelect
            value={branchType}
            onChange={(type) => {
              setBranchType(type);
              if (!allowMultipleTouched) setAllowMultiple(type === "Bazaar");
            }}
            options={[
              { value: "Store", label: "Store" },
              { value: "Bazaar", label: "Bazaar" },
            ]}
          />
        </div>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <Label htmlFor="branch-allow-multiple">Allow multiple employees</Label>
            <p className="text-xs text-muted-foreground">
              Lets you assign two cashiers, two managers, or both to this branch. They share the branch&apos;s
              one shift and drawer. When off, the branch takes one employee per role.
            </p>
          </div>
          <Switch
            id="branch-allow-multiple"
            checked={allowMultiple}
            onCheckedChange={(checked) => {
              setAllowMultiple(checked);
              setAllowMultipleTouched(true);
              if (checked) setRosterConflicts([]);
            }}
          />
        </div>
        {editingBranch && (
          <div
            className={cn(
              "rounded-lg border p-3 text-xs space-y-2",
              hasRosterConflict ? "border-destructive/30 bg-destructive/5" : "border-border bg-muted/30"
            )}
          >
            <p className={cn("font-semibold m-0", hasRosterConflict ? "text-destructive" : "text-foreground")}>
              {hasRosterConflict
                ? "These employees share a role. Remove or reassign them before turning this off."
                : `Staff at this branch${rosterUnknown ? "" : ` (${branchStaff.length})`}`}
            </p>
            {usersStatus === "error" ? (
              <DirectoryError
                message={
                  needsRosterCheck
                    ? "Couldn't load who works here, so switching this off can't be checked yet."
                    : usersError
                }
                onRetry={() => void loadUsers(true)}
              />
            ) : loadingUsers ? (
              <BranchStaffSkeleton />
            ) : staffByRole.length === 0 ? (
              <p className="text-muted-foreground m-0">No one is assigned yet. Assign staff under the Staff Assignment tab.</p>
            ) : (
              staffByRole.map(([role, members]) => {
                const inConflict = conflictRoles.includes(role);
                return (
                  <div key={role} className="space-y-1">
                    <p className="font-medium text-foreground m-0">{role}</p>
                    {members.map((member) => (
                      <div key={member.assignmentId} className="flex min-h-6 items-center justify-between gap-2">
                        <span className="text-muted-foreground">{member.name}</span>
                        {inConflict && (
                          <button
                            type="button"
                            onClick={() => removeAssignment(member.assignmentId, member.name)}
                            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-muted-foreground transition-colors hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" /> Remove from branch
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })
            )}
          </div>
        )}
      </ModalShell>

      {/* ── Assignment dialog ── */}
      <ModalShell
        open={assignDialogOpen}
        onClose={() => setAssignDialogOpen(false)}
        title={`${assignUser && assignUser.locations.length > 0 ? "Reassign" : "Assign"} Location${assignUser ? ` — ${assignUser.fullName}` : ""}`}
        footer={
          <>
            <Button variant="outline" onClick={() => setAssignDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={saveAssignment} disabled={savingAssign || !assignLocationId || assignBlockedBy.length > 0 || usersStatus !== "ready"}>
              {savingAssign && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
              {assignUser && assignUser.locations.length > 0 ? "Reassign" : "Assign"}
            </Button>
          </>
        }
      >
        <div className="space-y-1.5">
          <Label>Location</Label>
          <CustomSelect
            value={assignLocationId}
            onChange={setAssignLocationId}
            placeholder="Select a location..."
            options={activeBranches.map((loc) => ({
              value: String(loc.locationId),
              label: `${loc.locationName} (${loc.locationType})`,
            }))}
          />
          {assignUser && assignUser.locations.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Currently at{" "}
              <span className="font-medium text-foreground">
                {assignUser.locations[0].locationName}
              </span>
              . Choosing a different branch replaces it.
            </p>
          )}
          {assignBlockedBy.length > 0 && assignUser && (
            <p className="text-xs text-destructive">
              {assignLocation?.locationName} takes one employee per role and already has a {assignUser.role}:{" "}
              <span className="font-medium">{assignBlockedBy.map((u) => u.fullName || u.username).join(", ")}</span>.
              Turn on &ldquo;Allow multiple employees&rdquo; for this branch, or move that employee first.
            </p>
          )}
          {activeBranches.length === 0 && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              No active branches. Add one under the Branches tab first.
            </p>
          )}
        </div>
      </ModalShell>
    </div>
  );
}
