"use client";

import { useState, useEffect, useRef } from "react";
import { Label } from "@/components/ui/label";
import { PlacePicker } from "./PlacePicker";
import { matchPlace, type LocationField, type Place } from "./pwdQr";

const PSGC = "https://psgc.gitlab.io/api";
const NCR: Place = { code: "130000000", name: "Metro Manila (NCR)" };

const byName = (a: Place, b: Place) => a.name.localeCompare(b.name);

// The lists are the same for every form: read once per page load and shared.
const cache = new Map<string, Promise<Place[]>>();
function load(url: string, extra: Place[] = []): Promise<Place[]> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`PSGC ${res.status}`);
        return res.json();
      })
      .then((data: Place[]) => [...data, ...extra].sort(byName))
      .catch((err) => {
        cache.delete(url);
        throw err;
      });
    cache.set(url, p);
  }
  return p;
}
const loadProvinces = () => load(`${PSGC}/provinces/`, [NCR]);
const loadCities = (provCode: string) =>
  load(provCode === NCR.code ? `${PSGC}/regions/${NCR.code}/cities-municipalities/` : `${PSGC}/provinces/${provCode}/cities-municipalities/`);
const loadBarangays = (cityCode: string) => load(`${PSGC}/cities-municipalities/${cityCode}/barangays/`);

/** Place names to select programmatically (issue #168, from a scanned PWD ID). Each new id is resolved once. */
export interface LocationRequest {
  id: number;
  province?: string;
  city?: string;
  barangay?: string;
}

export interface LocationOutcome {
  id: number;
  /** Requested names that were not selected, and why. The field keeps its earlier value, or is empty. */
  unmatched: { field: LocationField; value: string; reason: string }[];
}

interface LocationSelectsProps {
  province: string;
  setProvince: (v: string) => void;
  city: string;
  setCity: (v: string) => void;
  barangay: string;
  setBarangay: (v: string) => void;
  errors?: Record<string, string>;
  request?: LocationRequest | null;
  onResolved?: (outcome: LocationOutcome) => void;
  /** The cashier picked a value in this field. */
  onPicked?: (field: LocationField) => void;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function LocationSelects({
  province,
  setProvince,
  city,
  setCity,
  barangay,
  setBarangay,
  errors = {},
  request,
  onResolved,
  onPicked,
}: LocationSelectsProps) {
  const [provinces, setProvinces] = useState<Place[]>([]);
  const [cities, setCities] = useState<Place[]>([]);
  const [barangays, setBarangays] = useState<Place[]>([]);

  const [selectedProvCode, setSelectedProvCode] = useState<string>("");
  const [selectedCityCode, setSelectedCityCode] = useState<string>("");

  useEffect(() => {
    let live = true;
    loadProvinces().then((data) => { if (live) setProvinces(data); }).catch(console.error);
    return () => { live = false; };
  }, []);

  // Sync selectedProvCode if province prop is already provided
  useEffect(() => {
    if (province && provinces.length > 0 && !selectedProvCode) {
      const match = provinces.find((p) => p.name.toLowerCase() === province.toLowerCase());
      if (match) setSelectedProvCode(match.code);
    }
  }, [province, provinces, selectedProvCode]);

  useEffect(() => {
    if (!selectedProvCode) {
      setCities([]);
      return;
    }
    // A slower answer for an earlier province never replaces the current list.
    let live = true;
    loadCities(selectedProvCode).then((data) => { if (live) setCities(data); }).catch(console.error);
    return () => { live = false; };
  }, [selectedProvCode]);

  // Sync selectedCityCode if city prop is already provided
  useEffect(() => {
    if (city && cities.length > 0 && !selectedCityCode) {
      const match = cities.find((c) => c.name.toLowerCase() === city.toLowerCase());
      if (match) setSelectedCityCode(match.code);
    }
  }, [city, cities, selectedCityCode]);

  useEffect(() => {
    if (!selectedCityCode) {
      setBarangays([]);
      return;
    }
    let live = true;
    loadBarangays(selectedCityCode).then((data) => { if (live) setBarangays(data); }).catch(console.error);
    return () => { live = false; };
  }, [selectedCityCode]);

  // ── Selecting scanned names: each level is matched only within the list under its (new or kept) parent. ──
  const current = useRef({ province, city, barangay, selectedProvCode, selectedCityCode });
  const onResolvedRef = useRef(onResolved);
  // Declared before the request effect, so it reads this render's values.
  useEffect(() => {
    current.current = { province, city, barangay, selectedProvCode, selectedCityCode };
    onResolvedRef.current = onResolved;
  });
  const handled = useRef<number | null>(null);

  useEffect(() => {
    if (!request || handled.current === request.id) return;
    handled.current = request.id;
    let live = true;

    (async () => {
      const now = current.current;
      const unmatched: LocationOutcome["unmatched"] = [];
      const skip = (field: LocationField, value: string | undefined, reason: string) => {
        if (value !== undefined) unmatched.push({ field, value, reason });
      };
      const finish = () => { if (live) onResolvedRef.current?.({ id: request.id, unmatched }); };

      try {
        // Province: the scanned one, or the one already selected.
        const provs = await loadProvinces();
        let prov: Place | null;
        if (request.province !== undefined) {
          prov = matchPlace(provs, request.province);
          if (!prov) {
            skip("pwdProvince", request.province, "Not found in the province list: select it.");
            skip("pwdCity", request.city, "Select the province first, then the city.");
            skip("pwdBarangay", request.barangay, "Select the province and city first, then the barangay.");
            return finish();
          }
        } else {
          prov = provs.find((p) => p.code === now.selectedProvCode) ?? null;
          if (!prov) {
            skip("pwdCity", request.city, "The QR code has no province: select the province, then the city.");
            skip("pwdBarangay", request.barangay, "Select the province and city first, then the barangay.");
            return finish();
          }
        }
        const provChanged = prov.code !== now.selectedProvCode;

        // City: matched under that province. A changed province drops the old city (the cashier agreed to it).
        const cityList = await loadCities(prov.code);
        let cityPlace: Place | null = null;
        if (request.city !== undefined) {
          cityPlace = matchPlace(cityList, request.city);
          if (!cityPlace) skip("pwdCity", request.city, `Not found in ${prov.name}: select the city.`);
        } else if (!provChanged) {
          cityPlace = cityList.find((c) => c.code === now.selectedCityCode) ?? null;
        }
        const keepOldCity = !cityPlace && !provChanged && request.city !== undefined;
        if (keepOldCity) cityPlace = cityList.find((c) => c.code === now.selectedCityCode) ?? null;
        const cityChanged = (cityPlace?.code ?? "") !== now.selectedCityCode;

        // Barangay: matched under that city.
        let brgyName = cityChanged || provChanged ? "" : now.barangay;
        let brgyList: Place[] = [];
        if (cityPlace) {
          brgyList = await loadBarangays(cityPlace.code);
          // The QR's barangay belongs to the QR's city: never look for it under a different one.
          if (keepOldCity) skip("pwdBarangay", request.barangay, "Select the city first, then the barangay.");
          else if (request.barangay !== undefined) {
            const b = matchPlace(brgyList, request.barangay);
            if (b) brgyName = b.name;
            else skip("pwdBarangay", request.barangay, `Not found in ${cityPlace.name}: select the barangay.`);
          }
        } else {
          skip("pwdBarangay", request.barangay, "Select the city first, then the barangay.");
        }

        if (!live) return;
        // All levels at once, with their lists, so no cascading reset undoes a valid selection.
        setProvinces((p) => (p.length ? p : provs));
        setSelectedProvCode(prov.code);
        if (!sameName(now.province, prov.name) || provChanged) setProvince(prov.name);
        setCities(cityList);
        setSelectedCityCode(cityPlace?.code ?? "");
        setCity(cityPlace?.name ?? "");
        setBarangays(brgyList);
        setBarangay(brgyName);
        finish();
      } catch {
        skip("pwdProvince", request.province, "The location list couldn't load: select it when it appears.");
        skip("pwdCity", request.city, "The location list couldn't load: select it when it appears.");
        skip("pwdBarangay", request.barangay, "The location list couldn't load: select it when it appears.");
        finish();
      }
    })();

    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  return (
    <>
      <div>
        <Label>
          Province <span className="text-destructive">*</span>
        </Label>
        <PlacePicker
          places={provinces} invalid={!!errors.province} placeholder="Select Province"
          value={selectedProvCode}
          onValueChange={(val) => {
            setSelectedProvCode(val);
            const pName = provinces.find((p) => p.code === val)?.name || "";
            setProvince(pName);
            setSelectedCityCode("");
            setCity("");
            setBarangay("");
            onPicked?.("pwdProvince");
          }}
        />
        {errors.province && <p className="text-xs text-destructive mt-1">{errors.province}</p>}
      </div>

      <div>
        <Label>
          City / Municipality <span className="text-destructive">*</span>
        </Label>
        <PlacePicker
          places={cities} invalid={!!errors.city} placeholder={!selectedProvCode ? "Select Province first" : "Select City"}
          value={selectedCityCode}
          onValueChange={(val) => {
            setSelectedCityCode(val);
            const cName = cities.find((c) => c.code === val)?.name || "";
            setCity(cName);
            setBarangay("");
            onPicked?.("pwdCity");
          }}
          disabled={!selectedProvCode || cities.length === 0}
        />
        {errors.city && <p className="text-xs text-destructive mt-1">{errors.city}</p>}
      </div>

      <div>
        <Label>
          Barangay <span className="text-destructive">*</span>
        </Label>
        <PlacePicker
          places={barangays} invalid={!!errors.barangay} placeholder={!selectedCityCode ? "Select City first" : "Select Barangay"}
          value={barangays.find((b) => b.name === barangay)?.code || ""}
          onValueChange={(val) => {
            const bName = barangays.find((b) => b.code === val)?.name || "";
            setBarangay(bName);
            onPicked?.("pwdBarangay");
          }}
          disabled={!selectedCityCode || barangays.length === 0}
        />
        {errors.barangay && <p className="text-xs text-destructive mt-1">{errors.barangay}</p>}
      </div>
    </>
  );
}
