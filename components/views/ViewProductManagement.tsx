"use client";

import { setUrlTab, useUrlTab } from "@/lib/useUrlTab";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "@/lib/toast";

import type { Product, Variation, ProductCategory } from "@/components/module-pos/types";
import { VariationTable } from "@/components/module-pos/VariationTable";
import { VariationFormDialog } from "@/components/module-pos/VariationFormDialog";
import { fetchPriceChanges, fetchPricingCatalog, type PriceChange, type PricingCatalog, PriceHistoryDialog, PriceHistoryTable } from "@/components/module-pos/PriceHistory";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { compactSubtabClass, subtabClass, subtabListClass } from "@/components/ui/subtab-styles";
import { apiClient } from "@/components/module-pos/api";
import { useAuth } from "@/context/AuthContext";
import { useMyLocations } from "@/lib/useMyLocations";
import { POS_MODULES } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

import { SeniorPwdDiscountCard } from "@/components/module-pos/SeniorPwdDiscountCard";
import { Bone, ProductManagementSkeleton } from "@/components/shared/PageSkeleton";

/** api-pos pricing rows as the screen's products and variations ("SKU|Packaging|Size" names split). */
function toPricingRows(pricing: PricingCatalog): { products: Product[]; variations: Variation[] } {
  const products: Product[] = [];
  const variations: Variation[] = [];

  pricing.products.forEach((p) => {
    products.push({
      id: p.productId?.toString() || "0",
      name: p.productName || "Unknown",
      category: (p.productCategory as ProductCategory) || "Ube Halaya",
      description: p.productDescription || "",
      isActive: !!p.isActive,
      createdAt: new Date().toISOString(),
    });

    p.variations?.forEach((v) => {
      let sku = v.variationName || "";
      let packagingType = "Unknown";
      let size = "Unknown";

      if (sku.includes("|")) {
        const parts = sku.split("|");
        sku = parts[0];
        packagingType = parts[1] || "Unknown";
        size = parts[2] || "Unknown";
      }

      variations.push({
        id: v.variationId?.toString() || "0",
        productId: p.productId?.toString() || "0",
        packagingType,
        size,
        price: Number(v.currentPrice) || 0,
        sku,
        isActive: !!v.isActive,
      });
    });
  });

  return { products, variations };
}

// Products and variations come from IMS (SCMS product sync); POS only sets their selling prices.
export default function ViewProductManagement() {
  const { user: authUser, isLoading: authLoading, canRead, can } = useAuth();
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(true);

  const [products, setProducts] = useState<Product[]>([]);
  const [variations, setVariations] = useState<Variation[]>([]);
  // Saved prices that replaced an earlier one; null when the count could not be loaded.
  const [priceChanges, setPriceChanges] = useState<number | null>(null);
  const [editVariation, setEditVariation] = useState<Variation | null>(null);
  const [historyVariation, setHistoryVariation] = useState<Variation | null>(null);
  const activeTab = useUrlTab(["pricing", "history"], "pricing");
  // Bumped after a price change so the history tab reloads.
  const [historyKey, setHistoryKey] = useState(0);
  const { scope, locations: myLocations } = useMyLocations();

  // Issue #81: one read gives the rows and the counts. api-pos scopes it: branch staff get what their
  // branches stock (once each), the owner the whole catalog so items can be priced before their first
  // delivery. No stock rows or price history are downloaded for it. Read once on arrival; a price
  // save updates its own row and the count instead of reading this again.
  useEffect(() => {
    let active = true;
    fetchPricingCatalog()
      .then((pricing) => {
        if (!active) return;
        const rows = toPricingRows(pricing);
        setProducts(rows.products);
        setVariations(rows.variations);
        setPriceChanges(Number.isFinite(pricing.priceChanges) ? pricing.priceChanges : null);
      })
      .catch((error) => {
        console.error("Failed to fetch products:", error);
        if (active) toast.error("Failed to load products.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => { active = false; };
  }, []);

  const hasAccess = !!authUser && canRead(POS_MODULES.PRODUCT_MANAGEMENT);

  // The detailed history is read only when the History tab is open, and kept until a price changes.
  const showingHistory = activeTab === "history";
  const [history, setHistory] = useState<{ key: number; rows: PriceChange[]; error: string | null } | null>(null);
  const historyLoaded = history?.key === historyKey;
  useEffect(() => {
    if (authLoading || !hasAccess || !showingHistory || historyLoaded) return;
    let active = true;
    fetchPriceChanges({}).then(
      (rows) => { if (active) setHistory({ key: historyKey, rows, error: null }); },
      () => { if (active) setHistory({ key: historyKey, rows: [], error: "Could not load the price history." }); },
    );
    return () => { active = false; };
  }, [authLoading, hasAccess, showingHistory, historyLoaded, historyKey]);

  const historyLoading = !historyLoaded;
  const locationLabel = scope === "assigned"
    ? myLocations.map((l) => l.locationName).filter(Boolean).join(", ") || "Your branch"
    : "All Locations";

  // Stats: an active item without a price stays off the sales screen until it gets one.
  const activeVariations = variations.filter((v) => v.isActive);
  const needsPrice = activeVariations.filter((v) => v.price <= 0).length;
  const stats = [
    { label: "Active Items", value: activeVariations.length, loading: isLoading, color: "text-foreground" },
    { label: "Priced", value: activeVariations.length - needsPrice, loading: isLoading, color: "text-primary" },
    { label: "Needs Price", value: needsPrice, loading: isLoading, color: needsPrice > 0 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground" },
    {
      label: "Price Changes",
      value: priceChanges == null
        ? <span className="text-sm text-muted-foreground">Unavailable</span>
        : priceChanges,
      loading: isLoading,
      color: "text-primary",
    },
  ];

  // Only the price is editable here; everything else is owned by IMS.
  async function handlePriceSubmit(data: Omit<Variation, "id">, productImage?: string) {
    const before = editVariation;
    if (!before) return;
    try {
      if (productImage || data.price !== before.price) {
        const { data: saved } = await apiClient.apiPos.productCatalogVariationsPriceUpdate(Number(before.id), {
          price: data.price,
          productImage,
        });
        // Refresh just this row and the count from the answer instead of reloading the catalog. The
        // image is not shown here, so an image-only save changes nothing on screen.
        const price = Number(saved?.currentPrice ?? data.price) || 0;
        if (price !== before.price) {
          setVariations((rows) => rows.map((v) => (v.id === before.id ? { ...v, price } : v)));
          // A price that replaces a real one is a change; the first real price is not.
          if (before.price > 0) setPriceChanges((n) => (n == null ? n : n + 1));
          setHistoryKey((k) => k + 1);
        }
      }
      toast.success("Variation updated.");
      setEditVariation(null);
    } catch (error) {
      console.error(error);
      toast.error("An error occurred while saving the variation.");
    }
  }

  // ── Access control ────────────────────────────────────────────────

  useEffect(() => {
    if (!authLoading && !hasAccess) {
      router.replace("/no-access");
    }
  }, [authUser, authLoading, hasAccess, router]);

  if (authLoading) return <ProductManagementSkeleton />;

  if (!hasAccess) return null;

  // ── Render ────────────────────────────────────────────────────────

  return (
    <div className="w-full min-h-full py-8 px-6 md:px-8 space-y-6 animate-page-in">
      {/* Header */}
      <div>
        <h1 className="text-headline-md font-bold tracking-tight text-foreground">
          Product Management
        </h1>
        <div className="flex items-center gap-2 mt-1 flex-wrap">
          <p className="text-sm text-muted-foreground">Set selling prices for products from IMS</p>
          <Badge variant="secondary" className="text-primary bg-primary/10 font-bold text-xs truncate max-w-[240px]">
            {locationLabel}
          </Badge>
        </div>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-4">
        {stats.map((s) => (
          <Card key={s.label}>
            <CardContent className="p-3 sm:p-5">
              <div className="text-[10px] sm:text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1 sm:mb-2 leading-tight">
                {s.label}
              </div>
              <div aria-busy={s.loading} className={cn("text-2xl sm:text-3xl font-bold", s.color)}>
                {s.loading ? <Bone className="h-8 w-14 rounded-lg sm:h-9" /> : s.value}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs value={activeTab} onValueChange={setUrlTab} className="space-y-6">
        <TabsList className={subtabListClass}>
          {[
            { value: "pricing", label: "Pricing Configuration", short: "Pricing" },
            { value: "history", label: "Price History", short: "History" },
          ].map((tab) => (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              className={cn(subtabClass, compactSubtabClass)}
            >
              <span className="md:hidden">{tab.short}</span>
              <span className="hidden md:inline">{tab.label}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        {/* Pricing */}
        <TabsContent value="pricing" className="subtab-content space-y-4">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-foreground">Pricing Configuration</h2>
            <p className="text-sm text-muted-foreground mt-1">
              Selling prices for each product variation. Use Edit to change what the branch charges and upload updated images.
            </p>
          </div>
          <VariationTable
            isLoading={isLoading}
            variations={variations}
            products={products}
            onEdit={setEditVariation}
            onHistory={setHistoryVariation}
          />

          {/* Issue #17: discounts sit just below the products */}
          <section aria-labelledby="discounts-heading" className="space-y-3 pt-4">
            <div>
              <h2 id="discounts-heading" className="text-xl font-bold tracking-tight text-foreground">Discounts and tickets</h2>
              <p className="text-sm text-muted-foreground mt-1">Benefits the registers apply at checkout.</p>
            </div>
            <SeniorPwdDiscountCard canEdit={can(POS_MODULES.PRODUCT_MANAGEMENT, "update")} />
          </section>
        </TabsContent>

        {/* Price history */}
        <TabsContent value="history" className="subtab-content space-y-4">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-foreground">Price History</h2>
            <p className="text-sm text-muted-foreground mt-1">
              Every selling price each item has had, with the price it replaced, when it changed and who changed it.
            </p>
          </div>
          <PriceHistoryTable
            key={historyKey}
            products={products}
            changes={history?.rows ?? []}
            isLoading={isLoading || historyLoading}
            error={history?.error ?? null}
          />
        </TabsContent>
      </Tabs>

      <PriceHistoryDialog
        variation={historyVariation}
        productName={historyVariation ? products.find((p) => p.id === historyVariation.productId)?.name : undefined}
        onClose={() => setHistoryVariation(null)}
      />

      <VariationFormDialog
        isOpen={editVariation !== null}
        onClose={() => setEditVariation(null)}
        onSubmit={handlePriceSubmit}
        initial={editVariation}
        products={products}
        existingSkus={variations.map((v) => v.sku.toUpperCase())}
      />
    </div>
  );
}
