"use client";

import { useCallback, useState } from "react";
import { useFuzzySearch } from "@/lib/fuzzy";
import type { Product, ProductCategory } from "@/components/module-pos/types";
import { PRODUCT_CATEGORIES } from "@/components/module-pos/types";
import { CustomSelect } from "@/components/module-pos/CustomSelect";

interface ProductTableProps {
  products: Product[];
}

export function ProductTable({ products }: ProductTableProps) {
  const [search,   setSearch]   = useState("");
  const [catFilter, setCatFilter] = useState<ProductCategory | "all">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("active");

  const searchText = useCallback((p: Product) => [p.name, p.id], []);
  const matched = useFuzzySearch(products, search, searchText);
  const filtered = matched.filter((p) => {
    const matchCat    = catFilter === "all" || p.category === catFilter;
    const matchStatus = statusFilter === "all" ||
                        (statusFilter === "active" && p.isActive) ||
                        (statusFilter === "inactive" && !p.isActive);
    return matchCat && matchStatus;
  });

  return (
    <div className="w-full min-w-0">

      {/* Filters */}
      <div className="grid grid-cols-2 sm:flex sm:flex-row gap-2 sm:gap-3 mb-4 sm:mb-5 sm:items-center">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name or ID…"
          maxLength={25}
          className="col-span-2 w-full sm:max-w-[200px] px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
        />
        <CustomSelect
          value={catFilter}
          onChange={(val) => setCatFilter(val as ProductCategory | "all")}
          className="w-full sm:w-48"
          options={[
            { value: "all", label: "All Categories" },
            ...PRODUCT_CATEGORIES.map((c) => ({ value: c, label: c }))
          ]}
        />
        <CustomSelect
          value={statusFilter}
          onChange={(val) => setStatusFilter(val as "all" | "active" | "inactive")}
          className="w-full sm:w-40"
          options={[
            { value: "all", label: "All Status" },
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
          ]}
        />
      </div>

      {/* Table */}
      {/* Phones: one card per product */}
      <ul className="md:hidden flex flex-col gap-2 m-0 p-0 list-none">
        {filtered.length === 0 ? (
          <li className="py-10 text-center text-sm text-gray-400 dark:text-gray-500">No products found.</li>
        ) : (
          filtered.map((p) => (
            <li key={p.id} className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900 dark:text-white m-0">{p.name}</p>
                <span className="inline-block mt-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-brand-50 dark:bg-brand-500/20 text-brand-600 dark:text-brand-400">
                  {p.category}
                </span>
              </div>
              <span className={`shrink-0 text-[10px] font-bold px-2.5 py-1 rounded-full ${
                  p.isActive
                    ? "bg-success-50 dark:bg-success-500/20 text-success-600 dark:text-success-400"
                    : "bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400"
                }`}>
                  {p.isActive ? "Active" : "Inactive"}
                </span>
            </li>
          ))
        )}
      </ul>
      <div className="hidden md:block bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800">
                <th className="px-5 py-3.5 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap">Product</th>
                <th className="px-5 py-3.5 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap">Category</th>
                <th className="px-5 py-3.5 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap">Status</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-5 py-10 text-center text-sm text-gray-400 dark:text-gray-500">
                    No products found.
                  </td>
                </tr>
              ) : (
                filtered.map((p) => (
                  <tr key={p.id} className="border-b border-gray-100 dark:border-gray-800 last:border-b-0 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
                    <td className="px-5 py-4">
                      <div className="text-sm font-semibold text-gray-900 dark:text-white">{p.name}</div>
                    </td>
                    <td className="px-5 py-4">
                      <span className="inline-block whitespace-nowrap text-xs font-medium px-2.5 py-1 rounded-full bg-brand-50 dark:bg-brand-500/20 text-brand-600 dark:text-brand-400">
                        {p.category}
                      </span>
                    </td>
                    <td className="px-5 py-4">
                      <span className={`text-xs font-bold px-4 py-1.5 rounded-full inline-flex items-center justify-center min-w-[80px] ${
                        p.isActive
                          ? "bg-success-50 dark:bg-success-500/20 text-success-600 dark:text-success-400"
                          : "bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400"
                      }`}>
                        {p.isActive ? "Active" : "Inactive"}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
