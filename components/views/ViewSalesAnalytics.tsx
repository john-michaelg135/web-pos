"use client";

import { setUrlParam, setUrlTab, useUrlParam, useUrlTab } from "@/lib/useUrlTab";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Download, Info, Printer, Send, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import { POS_MODULES } from "@/lib/permissions";
import { isGeneralManager, isManager } from "@/lib/portal/roles";
import { useSalesReportTabs } from "@/components/module-pos/salesReportTabs";
import { DailyAutoSubmission } from "@/components/module-pos/DailyAutoSubmission";
import { useMyLocations } from "@/lib/useMyLocations";
import { apiClient } from "@/components/module-pos/api";
import { CustomSelect } from "@/components/module-pos/CustomSelect";
import {
  SalesReport,
  formatPeriod,
  salesReportXlsx,
  SALES_REPORT_NOTES,
  hasSummaryFilters,
  type SalesReportData,
  type SalesSummaryFilters,
} from "@/components/module-pos/SalesReport";
import {
  DailySalesReport,
  EmployeePerformanceReport,
  ExceptionsReport,
  InventoryReport,
  ProductPerformanceReport,
  REPORTS,
  RETAIL_OVERVIEW_ENABLED,
  RetailOverviewReport,
  reportEnabled,
  reportsForRole,
  scopeNotes,
  scopePeriodLabel,
  specializedReportXlsx,
  viewerFor,
  useReportOptions,
  type DrillDown,
  type ReportKey,
  type SpecializedReportData,
} from "@/components/module-pos/SpecializedReports";
import { MONEY_AUDIT_NOTES, MoneyAuditPrint, moneyAuditXlsx } from "@/components/module-pos/MoneyAuditReport";
import { PrintSignDialog } from "@/components/module-pos/PrintSignDialog";
import { useSalesReportSubmission, type SubmissionTarget } from "@/components/module-pos/salesReportSubmission";
import { OnlineSalesReport, OnlineSalesSummary, useOnlineSales } from "@/components/module-pos/OnlineSalesReport";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { subtabClass, subtabListClass } from "@/components/ui/subtab-styles";
import { ViewStartingCash, type StartingCashRecord } from "./ViewStartingCash";

import { SalesReportPageSkeleton } from "@/components/shared/PageSkeleton";

import { AUDIT_PERIOD_OPTIONS, MIN_REPORT_DATE, PERIOD_OPTIONS, manilaToday, presetRange, type AuditPeriodPreset } from "@/lib/reportPeriods";

export function ViewSalesAnalytics() {
  const { user: authUser, isLoading: authLoading, canRead } = useAuth();
  const { scope: locScope, locations: myLocations, isLoading: locLoading, isUnassigned } =
    useMyLocations();
  const router = useRouter();
  const [isMounted, setIsMounted] = useState(false);
  const [preset, setPreset] = useState<AuditPeriodPreset>("this-month");
  const [dateFrom, setDateFrom] = useState(() => presetRange("this-month").from);
  const [dateTo, setDateTo] = useState(() => presetRange("this-month").to);
  const [reportData, setReportData] = useState<SalesReportData | null>(null);
  // Print / PDF first asks for a signature; it is placed on the printout's sign-off line.
  const [isSigning, setIsSigning] = useState(false);
  const [signature, setSignature] = useState<string | null>(null);
  const [savedSignature, setSavedSignature] = useState<string | null>(null);
  // Submit: sign, then email the reviewed report to the owner (Managers and General Managers).
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitTarget, setSubmitTarget] = useState<SubmissionTarget>({});
  const [reportReload, setReportReload] = useState(0);
  const [reportChanged, setReportChanged] = useState(false);

  useEffect(() => {
    const signerKey = authUser?.username;
    if (!signerKey || typeof window === "undefined") return;
    setSavedSignature(window.localStorage.getItem(`sales-report-signature:${signerKey}`));
  }, [authUser?.username]);

  const saveSignature = (value: string) => {
    const signerKey = authUser?.username;
    if (!signerKey) return;
    window.localStorage.setItem(`sales-report-signature:${signerKey}`, value);
    setSavedSignature(value);
  };

  const [locationName, setLocationName] = useState<string | null>(null);
  const [filterLocation, setFilterLocation] = useState<number | undefined>(undefined);
  const [locations, setLocations] = useState<{ id: number; name: string }[]>([]);
  const [moneyAuditRecords, setMoneyAuditRecords] = useState<StartingCashRecord[]>([]);

  const isManagerUser = isManager(authUser?.role);
  const { tabs, canMoneyAudit, canOnlineSales, canSubmitReport } = useSalesReportTabs();
  const activeTab = useUrlTab(tabs.map(tab => tab.value), "analytics");

  // Report selector (issue #57): the Sales Summary is the original report; the server decides the
  // menu and enforces it, and the role's own rule fills in until it answers.
  const reportOptions = useReportOptions(undefined);
  const roleReports = reportsForRole(authUser?.role);
  // A turned-off report (the Retail Overview) is left out of the menu and can't be opened, even
  // from a ?report= link, so it is never requested.
  const availableReports = (reportOptions ? roleReports.filter((r) => reportOptions.reports.includes(r)) : roleReports).filter(reportEnabled);
  const reportViewer = viewerFor(authUser?.role);
  const activeReport = useUrlParam<ReportKey>("report", availableReports, "sales-summary");
  const [dailyDate, setDailyDate] = useState(() => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10)); // today in Manila
  const [summaryFilters, setSummaryFilters] = useState<SalesSummaryFilters>({});
  const [specialData, setSpecialData] = useState<SpecializedReportData | null>(null);
  const isSummary = activeReport === "sales-summary";
  // "All dates" has no bounds; CREOMS needs both, so it reads from the first day with sales to today.
  const onlineFrom = dateFrom || MIN_REPORT_DATE;
  const onlineTo = dateTo || presetRange("this-month").to;
  const summaryFiltered = hasSummaryFilters(summaryFilters);
  const showOnlineSummary = canOnlineSales && activeTab === "analytics" && isSummary && !summaryFiltered;
  // Read alongside the in-store figures, not after them: the in-store report never waits for it.
  const onlineSummary = useOnlineSales(onlineFrom, onlineTo, showOnlineSummary);
  const openReport = (target: DrillDown) => {
    setSpecialData(null);
    if (target.businessDate) setDailyDate(target.businessDate);
    if (target.locationId != null) setFilterLocation(target.locationId);
    setUrlParam("report", target.report);
  };

  const submission = useSalesReportSubmission({
    open: isSubmitting,
    target: submitTarget,
    onReportChanged: () => {
      // Show the updated figures; the manager reviews them and submits again.
      setIsSubmitting(false);
      setReportChanged(true);
      setReportReload((n) => n + 1);
    },
  });

  const handlePresetChange = (next: AuditPeriodPreset) => {
    setPreset(next);
    if (next === "custom") return; // keep the current dates as the starting point
    const range = next === "today" ? { from: manilaToday(), to: manilaToday() } : presetRange(next);
    setDateFrom(range.from);
    setDateTo(range.to);
  };

  // Report days are Philippine days (UTC+8), whatever time zone the browser is in.
  const getStartOfDay = (dateStr: string) =>
    dateStr ? new Date(dateStr + "T00:00:00+08:00").toISOString() : undefined;
  const getEndOfDay = (dateStr: string) =>
    dateStr ? new Date(dateStr + "T23:59:59.999+08:00").toISOString() : undefined;

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // Populate the location selector according to the user's runtime scope.
  // Super users (scope "all") pick from every location; assigned users are
  // constrained to their branch(es) and locked to their (single) branch.
  useEffect(() => {
    if (locLoading) return;

    const populateLocations = async () => {
      if (locScope === "assigned") {
        const scoped = myLocations.map((l) => ({
          id: l.locationId,
          name: l.locationName || "Store",
        }));
        setLocations(scoped);
        if (scoped.length === 1) {
          setLocationName(scoped[0].name);
          setFilterLocation(scoped[0].id);
        } else if (scoped.length > 1) {
          // Multi-branch (e.g. a manager) — default to first, still selectable.
          setFilterLocation((prev) => prev ?? scoped[0].id);
        }
        return;
      }

      // Super user: fetch all locations for the selector.
      try {
        const { data } = await apiClient.apiPos.locationsList();
        setLocations(
          data
            .filter((l) => l.isActive)
            .map((l) => ({ id: Number(l.locationId), name: l.locationName || "Store" }))
        );
      } catch (err) {
        console.error("Failed to fetch locations:", err);
      }
    };

    void populateLocations();
  }, [locScope, locLoading, myLocations]);

  const hasAccess = !!authUser && canRead(POS_MODULES.SALES_REPORTS);

  useEffect(() => {
    if (!authLoading && !hasAccess) router.replace("/no-access");
  }, [authUser, authLoading, hasAccess, router]);

  if (authLoading || locLoading) return <SalesReportPageSkeleton />;
  if (!hasAccess) return null;
  if (!isMounted) return <SalesReportPageSkeleton />;

  // Non-super user with no assigned branch: gate the location-scoped report.
  if (isUnassigned) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center px-6">
        <h2 className="text-lg font-semibold text-foreground">No location assigned</h2>
        <p className="text-sm text-muted-foreground mt-1 max-w-sm">
          You haven&apos;t been assigned to a branch yet. Ask an administrator to
          assign your location in Location Management to view sales reports.
        </p>
      </div>
    );
  }

  // Location scoping:
  //  - super users: free selector across all locations (default "All Locations")
  //  - assigned to 1 branch: locked to that branch, no selector
  //  - assigned to N branches: selector limited to those branches
  const isLocked = locScope === "assigned" && myLocations.length === 1;
  const canPickAll = locScope === "all";
  const showLocationSelector = canPickAll || (locScope === "assigned" && myLocations.length > 1);

  const auditLocation = isManagerUser && locScope === "assigned" ? myLocations[0] : undefined;
  const branchName = isLocked
    ? locationName ?? myLocations[0]?.locationName ?? "Unknown"
    : filterLocation
      ? locations.find((l) => l.id === filterLocation)?.name || "Unknown"
      : null;
  // Daily Sales closes one branch: the selected one, else the first the viewer may see.
  const isDaily = activeTab === "analytics" && activeReport === "daily-sales";
  const dailyLocation = filterLocation ?? (locScope === "assigned" ? myLocations[0]?.locationId : locations[0]?.id);
  const dailyBranchName = isLocked
    ? branchName
    : locations.find((l) => l.id === dailyLocation)?.name ?? myLocations.find((l) => l.locationId === dailyLocation)?.locationName ?? null;
  const locationLabel = activeTab === "money-audit" && auditLocation
    ? `Store - ${auditLocation.locationName || "Unknown"}`
    : isDaily
      ? `Store - ${dailyBranchName ?? "Unknown"}`
      : branchName
        ? `Store - ${branchName}`
        : "All Locations";

  const reportMeta = {
    periodLabel: formatPeriod(getStartOfDay(dateFrom) ?? null, getEndOfDay(dateTo) ?? null),
    branchLabel: branchName ?? "All branches",
    preparedBy: authUser?.name || authUser?.username || "",
  };
  // Managers' Money Audit is always their own branch, whatever the branch selector shows.
  const auditMeta = {
    ...reportMeta,
    branchLabel: auditLocation ? auditLocation.locationName || "Unknown" : reportMeta.branchLabel,
  };

  const downloadFile = (content: string | Blob, filename: string) => {
    // CSV text gets a BOM so Excel reads the peso sign and accents correctly.
    const blob = typeof content === "string"
      ? new Blob(["﻿" + content], { type: "text/csv;charset=utf-8" })
      : content;
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const reportFileStem = (kind = activeTab === "money-audit" ? "money-audit" : "sales-report") => {
    const branchLabel = kind === "money-audit" ? auditMeta.branchLabel : kind === "daily-sales" ? dailyBranchName ?? "branch" : branchName ?? "all-branches";
    const branch = branchLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    const period = kind === "daily-sales" ? dailyDate : dateFrom || dateTo ? `${dateFrom || "start"}_to_${dateTo || "today"}` : "all-dates";
    return `${kind}_${branch}_${period}`;
  };

  const handleDownloadReportXlsx = () => {
    if (!isSummary) {
      if (!specialData) return;
      downloadFile(specializedReportXlsx(specialData, reportMeta.preparedBy), `${reportFileStem(activeReport)}.xlsx`);
      return;
    }
    if (!reportData) return;
    downloadFile(salesReportXlsx(reportData, reportMeta), `${reportFileStem()}.xlsx`);
  };
  const keep = <K extends SpecializedReportData["key"]>(key: K) =>
    (data: Extract<SpecializedReportData, { key: K }>["data"] | null) =>
      setSpecialData(data ? ({ key, data } as SpecializedReportData) : null);

  // Every report but the Retail Overview can be signed and emailed to the owner.
  const submittable = activeReport !== "overview";
  const submitReady = isSummary ? !!reportData : !!specialData && specialData.key === activeReport;
  const openSubmit = () => {
    if (isSummary) {
      if (!reportData) return;
      // The snapshot the manager reviewed: this period, this branch scope, these figures.
      setSubmitTarget({
        report: "sales-summary",
        dateFrom: getStartOfDay(dateFrom),
        dateTo: getEndOfDay(dateTo),
        locationId: filterLocation,
        fingerprint: reportData.fingerprint,
      });
    } else {
      if (!specialData || specialData.key === "overview") return;
      const scope = specialData.data.scope;
      const exceptions = specialData.key === "exceptions" ? specialData.data : null;
      setSubmitTarget({
        report: specialData.key,
        // Daily Sales: the business day the report was read for, at its branch.
        dateFrom: specialData.key === "daily-sales" ? scope.periodFrom ?? undefined : getStartOfDay(dateFrom),
        dateTo: specialData.key === "daily-sales" ? scope.periodTo ?? undefined : getEndOfDay(dateTo),
        locationId: specialData.key === "daily-sales" ? dailyLocation : filterLocation,
        fingerprint: scope.fingerprint,
        eventType: exceptions?.eventType ?? undefined,
        eventStatus: exceptions?.status ?? undefined,
      });
    }
    setReportChanged(false);
    submission.begin();
    setIsSubmitting(true);
  };
  const submitNeedsDates = !isDaily && (!dateFrom || !dateTo);
  const activeLabel = REPORTS.find((r) => r.key === activeReport)?.label ?? "Sales Report";
  const submitTitle = isSummary ? "Sales Report" : activeLabel;
  const submitNotes = isSummary ? SALES_REPORT_NOTES : specialData && specialData.key !== "overview" ? scopeNotes(specialData.data.scope) : [];
  const submitPeriod = isSummary || !specialData ? reportMeta.periodLabel : scopePeriodLabel(specialData.data.scope);
  const submitBranch = isSummary || !specialData ? reportMeta.branchLabel : specialData.data.scope.branchLabel;

  const handleDownloadMoneyAuditXlsx = () => {
    downloadFile(moneyAuditXlsx(moneyAuditRecords, auditMeta), `${reportFileStem("money-audit")}.xlsx`);
  };

  const printPage = (title: string) => {
    const originalTitle = document.title;
    document.title = title;
    setTimeout(() => {
      window.print();
      setTimeout(() => {
        document.title = originalTitle;
      }, 1000);
    }, 250);
  };

  const dateInputs = (
    <div className="flex items-center gap-2">
      <Input
        type="date"
        min={MIN_REPORT_DATE}
        max={dateTo || undefined}
        value={dateFrom}
        onChange={(e) => {
          const val = e.target.value;
          if (val && val < MIN_REPORT_DATE) return;
          setPreset("custom");
          setDateFrom(val);
        }}
        onClick={(e) => (e.target as HTMLInputElement).showPicker?.()}
        className="w-[150px] cursor-pointer"
      />
      <span className="text-muted-foreground text-sm">to</span>
      <Input
        type="date"
        min={dateFrom || MIN_REPORT_DATE}
        value={dateTo}
        onChange={(e) => {
          const val = e.target.value;
          if (val && val < MIN_REPORT_DATE) return;
          setPreset("custom");
          setDateTo(val);
        }}
        onClick={(e) => (e.target as HTMLInputElement).showPicker?.()}
        className="w-[150px] cursor-pointer"
      />
    </div>
  );

  return (
    <div className="w-full min-h-full py-8 px-6 md:px-8 space-y-6 animate-page-in print:py-2 print:px-0 print:m-0 print:w-full print:max-w-none print:bg-white">
      <div className="flex flex-col gap-5 print:hidden">
        <div className="flex flex-col gap-1 min-w-0">
          <h1 className="text-headline-md font-bold tracking-tight text-foreground">Sales Report</h1>
          <div className="flex items-center gap-2 mt-1 flex-wrap min-w-0">
            <p className="text-sm text-muted-foreground">
              {activeTab === "analytics"
                ? REPORTS.find((r) => r.key === activeReport)?.description
                : activeTab === "online"
                  ? "Online storefront sales from CREOMS, by product and size."
                  : "Starting cash, sales and the end-of-shift count for each shift."}
            </p>
            <Badge variant="secondary" className="text-primary bg-primary/10 font-bold text-xs truncate max-w-[200px]">
              {activeTab === "online" ? "Online storefront" : locationLabel}
            </Badge>
            {showLocationSelector && activeTab !== "online" && !(activeTab === "money-audit" && isManagerUser) && (
              <div className="w-48 ml-1 shrink-0">
                <CustomSelect
                  value={isDaily ? String(dailyLocation ?? "") : filterLocation ? String(filterLocation) : "All"}
                  onChange={(val) => setFilterLocation(val === "All" ? undefined : Number(val))}
                  options={[
                    // Only super users get the "All Locations" aggregate option; Daily Sales is one branch.
                    ...(canPickAll && !isDaily ? [{ value: "All", label: "All Locations" }] : []),
                    ...locations.map((l) => ({ value: String(l.id), label: `Store - ${l.name}` })),
                  ]}
                />
              </div>
            )}
          </div>
        </div>

        {/* Toolbar on its own row so the period controls never squeeze the title and location badge. */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {activeTab === "analytics" && (
              <>
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Report</span>
                <div className="w-[230px] shrink-0">
                  <CustomSelect
                    aria-label="Report"
                    value={activeReport}
                    onChange={(val) => {
                      setSpecialData(null);
                      setUrlParam("report", val);
                    }}
                    options={REPORTS.filter((r) => availableReports.includes(r.key)).map((r) => ({ value: r.key, label: r.label }))}
                  />
                </div>
              </>
            )}
            {isDaily ? (
              <>
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Business day</span>
                <Input
                  type="date"
                  aria-label="Business day"
                  min={MIN_REPORT_DATE}
                  value={dailyDate}
                  onChange={(e) => e.target.value && e.target.value >= MIN_REPORT_DATE && setDailyDate(e.target.value)}
                  onClick={(e) => (e.target as HTMLInputElement).showPicker?.()}
                  className="w-[160px] cursor-pointer"
                />
              </>
            ) : (
              <>
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Period</span>
                {/* CustomSelect has a 180px minimum width; a narrower box lets it overlap the next control. */}
                <div className="w-[180px] shrink-0">
                  <CustomSelect
                    value={preset}
                    onChange={(val) => handlePresetChange(val as AuditPeriodPreset)}
                    options={activeTab === "money-audit" ? AUDIT_PERIOD_OPTIONS : PERIOD_OPTIONS}
                  />
                </div>
                {(preset === "custom" || activeTab === "money-audit") && dateInputs}
              </>
            )}
          </div>
          {/* Same two exports on both tabs, each in its report template. */}
          <div className={cn("flex items-center gap-3", activeTab === "online" && "hidden")}>
            {(() => {
              const isAudit = activeTab === "money-audit";
              const ready = isAudit ? true : isSummary ? !!reportData : !!specialData;
              return (
                <>
                  <Button
                    variant="outline"
                    className="gap-2"
                    disabled={!ready}
                    onClick={isAudit ? handleDownloadMoneyAuditXlsx : handleDownloadReportXlsx}
                  >
                    <Download className="h-4 w-4" />
                    Excel
                  </Button>
                  {!isAudit && submittable && canSubmitReport && (
                    <Button
                      variant="outline"
                      className="gap-2"
                      disabled={!submitReady || submitNeedsDates || (isSummary && summaryFiltered)}
                      title={isSummary && summaryFiltered ? "Clear the filters to submit the whole report" : submitNeedsDates ? "Pick a period with a start and end date to submit it" : "Sign and email this report to the owner"}
                      onClick={openSubmit}
                    >
                      <Send className="h-4 w-4" />
                      Submit
                    </Button>
                  )}
                  <Button
                    className="gap-2"
                    disabled={!ready}
                    onClick={() =>
                      !isAudit && !isSummary
                        ? printPage(`${reportFileStem(activeReport)} | ${REPORTS.find((r) => r.key === activeReport)?.label}`)
                        : setIsSigning(true)
                    }
                  >
                    <Printer className="h-4 w-4" />
                    Print / PDF
                  </Button>
                </>
              );
            })()}
          </div>
        </div>
      </div>

      {activeTab === "analytics" && isSummary && (
        <div className="flex flex-wrap items-center gap-3 print:hidden" aria-label="Sales Summary filters">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Filters</span>
          <div className="w-[200px] shrink-0">
            <CustomSelect
              aria-label="Category"
              value={summaryFilters.category ?? ""}
              onChange={(val) => setSummaryFilters((f) => ({ ...f, category: val || undefined }))}
              options={[{ value: "", label: "All categories" }, ...(reportOptions?.categories ?? []).map((c) => ({ value: c, label: c }))]}
            />
          </div>
          <div className="w-[200px] shrink-0">
            <CustomSelect
              aria-label="Payment method"
              value={summaryFilters.paymentMethod ?? ""}
              onChange={(val) => setSummaryFilters((f) => ({ ...f, paymentMethod: val || undefined }))}
              options={[{ value: "", label: "All payment methods" }, ...(reportOptions?.paymentMethods ?? []).map((m) => ({ value: m, label: m }))]}
            />
          </div>
          {reportOptions?.cashiers && (
            <div className="w-[200px] shrink-0">
              <CustomSelect
                aria-label="Cashier"
                value={summaryFilters.cashierId ? String(summaryFilters.cashierId) : ""}
                onChange={(val) => setSummaryFilters((f) => ({ ...f, cashierId: val ? Number(val) : undefined }))}
                options={[{ value: "", label: "All cashiers" }, ...reportOptions.cashiers.map((c) => ({ value: String(c.staffId), label: c.name }))]}
              />
            </div>
          )}
          {summaryFiltered && (
            <>
              <Button variant="ghost" size="sm" onClick={() => setSummaryFilters({})}>Clear filters</Button>
              <p className="basis-full text-xs text-muted-foreground m-0">
                Filtered figures count only matching order lines; a transaction counts once if any of its lines match. An order belongs to the one payment method recorded on it. Pending refunds aren&apos;t filtered. Clear the filters to submit the report.
              </p>
            </>
          )}
        </div>
      )}

      {reportChanged && activeTab === "analytics" && (
        <div role="status" className="flex items-start gap-3 rounded-xl border border-border bg-primary/5 p-4 text-sm print:hidden">
          <Info className="h-4 w-4 shrink-0 mt-0.5 text-primary" />
          <p className="m-0 flex-1 text-foreground">
            The report&apos;s figures changed after you opened Submit, so nothing was sent. The report below is updated:
            review it, then click <strong>Submit</strong> again.
          </p>
          <button type="button" aria-label="Dismiss" className="text-muted-foreground hover:text-foreground" onClick={() => setReportChanged(false)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(tab) => {
          // "Today" is the Money Audit's only; the other tabs go back to the default period.
          if (tab !== "money-audit" && preset === "today") handlePresetChange("this-month");
          setUrlTab(tab);
        }}
        className="space-y-6"
      >
        <TabsList className={cn(subtabListClass, "print:hidden")}>
          {tabs.map((tab) => (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              className={subtabClass}
            >
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="analytics" className="subtab-content mt-0">
          {activeTab === "analytics" && activeReport === "daily-sales" && (
            dailyLocation ? (
              <DailySalesReport key={reportReload} date={dailyDate} locationId={dailyLocation} preparedBy={reportMeta.preparedBy} onData={keep("daily-sales")} viewer={reportViewer} />
            ) : (
              <p className="rounded-2xl border border-border bg-card p-10 text-center text-sm text-muted-foreground m-0">Pick a branch to see its business day.</p>
            )
          )}
          {activeTab === "analytics" && activeReport === "product-performance" && (
            <ProductPerformanceReport key={reportReload} dateFrom={getStartOfDay(dateFrom)} dateTo={getEndOfDay(dateTo)} locationId={filterLocation} preparedBy={reportMeta.preparedBy} onData={keep("product-performance")} />
          )}
          {activeTab === "analytics" && activeReport === "inventory" && (
            <InventoryReport key={reportReload} dateFrom={getStartOfDay(dateFrom)} dateTo={getEndOfDay(dateTo)} locationId={filterLocation} preparedBy={reportMeta.preparedBy} onData={keep("inventory")} />
          )}
          {activeTab === "analytics" && activeReport === "employee-performance" && (
            <EmployeePerformanceReport key={reportReload} dateFrom={getStartOfDay(dateFrom)} dateTo={getEndOfDay(dateTo)} locationId={filterLocation} preparedBy={reportMeta.preparedBy} onData={keep("employee-performance")} />
          )}
          {activeTab === "analytics" && activeReport === "exceptions" && (
            <ExceptionsReport key={reportReload} dateFrom={getStartOfDay(dateFrom)} dateTo={getEndOfDay(dateTo)} locationId={filterLocation} preparedBy={reportMeta.preparedBy} onData={keep("exceptions")} />
          )}
          {RETAIL_OVERVIEW_ENABLED && activeTab === "analytics" && activeReport === "overview" && (
            <RetailOverviewReport dateFrom={getStartOfDay(dateFrom)} dateTo={getEndOfDay(dateTo)} locationId={filterLocation} preparedBy={reportMeta.preparedBy} onData={keep("overview")} onOpen={openReport} viewer={reportViewer} />
          )}
          {/* api-pos #64: the all-locations Sales Summary the POS emails itself at 10 PM; the General Manager's scope. */}
          {isSummary && activeTab === "analytics" && isGeneralManager(authUser?.role) && (
            <div className="mb-6"><DailyAutoSubmission /></div>
          )}
          {isSummary && (
          <SalesReport
            dateFrom={getStartOfDay(dateFrom)}
            dateTo={getEndOfDay(dateTo)}
            locationId={filterLocation}
            onData={setReportData}
            signature={signature}
            reloadKey={reportReload}
            filters={summaryFilters}
            afterKeyFigures={
              showOnlineSummary ? (
                <OnlineSalesSummary
                  from={onlineFrom}
                  to={onlineTo}
                  loaded={onlineSummary}
                  inStoreNetSales={reportData ? reportData.current.netSales : null}
                  branchLabel={branchName}
                />
              ) : undefined
            }
            {...reportMeta}
          />
          )}
        </TabsContent>

        {canOnlineSales && (
          <TabsContent value="online" className="subtab-content mt-0">
            {activeTab === "online" && <OnlineSalesReport from={onlineFrom} to={onlineTo} />}
          </TabsContent>
        )}

        {canMoneyAudit && (
          <TabsContent value="money-audit" className="subtab-content space-y-6 mt-0">
            {/* On paper the templated report replaces the interactive table. */}
            <MoneyAuditPrint records={moneyAuditRecords} meta={auditMeta} signature={signature} />
            <div className="print:hidden">
            <ViewStartingCash
              embedded
              locationId={isManagerUser && locScope === "assigned"
                ? myLocations[0]?.locationId
                : filterLocation ?? (locScope === "assigned" && myLocations.length > 0 ? myLocations[0].locationId : undefined)}
              dateFrom={dateFrom}
              dateTo={dateTo}
              onRecordsChange={setMoneyAuditRecords}
            />
            </div>
          </TabsContent>
        )}
      </Tabs>

      <PrintSignDialog
        open={isSigning}
        onOpenChange={setIsSigning}
        title={activeTab === "money-audit" ? "Money Audit Report" : "Sales Report"}
        notes={activeTab === "money-audit" ? MONEY_AUDIT_NOTES : SALES_REPORT_NOTES}
        signerName={reportMeta.preparedBy}
        savedSignature={savedSignature}
        onSaveSignature={saveSignature}
        onConfirm={(signed) => {
          setSignature(signed);
          setIsSigning(false);
          // printPage waits a moment, so the signature is on the page and the dialog has closed.
          printPage(`${reportFileStem()} | ${activeTab === "money-audit" ? "Money Audit Report" : "Sales Report"}`);
        }}
      />

      {canSubmitReport && (
        <PrintSignDialog
          open={isSubmitting}
          onOpenChange={setIsSubmitting}
          title={submitTitle}
          notes={submitNotes}
          signerName={reportMeta.preparedBy}
          savedSignature={savedSignature}
          onSaveSignature={saveSignature}
          onConfirm={() => undefined}
          submission={{
            details: [
              ["Report", `${submitTitle} (signed PDF)`],
              [isDaily ? "Business day" : "Period", submitPeriod],
              ["Branch", submitBranch],
              ["Signed by", `${reportMeta.preparedBy}${authUser?.role ? ` (${authUser.role === "POS Manager" ? "Manager" : authUser.role})` : ""}`],
            ],
            recipient: submission.settings?.recipient ?? null,
            unavailable: submission.settingsError ?? (submission.settings && !submission.settings.ready ? submission.settings.message : null),
            loading: !submission.settings && !submission.settingsError,
            phase: submission.phase,
            onSubmit: (signed) => void submission.submit(signed),
            onRetry: () => void submission.submit(null),
            onCheckStatus: () => void submission.lookUp(),
            onResend: () => {
              if (window.confirm("Send this report again? If the first email did go out, the mailer recognises it and won't send the owner a second copy.")) {
                void submission.submit(null, { resendUncertain: true });
              }
            },
          }}
        />
      )}

    </div>
  );
}

export default ViewSalesAnalytics;
