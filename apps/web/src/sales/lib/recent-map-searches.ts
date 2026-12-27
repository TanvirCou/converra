import { getCompanyId } from "@/lib/api/client";
import type { UnifiedMapPoint } from "@/sales/components/maps/BusinessMapFilters";

/** Each workspace has its own list. */
const key = () => `map-recent-searches:${getCompanyId()}`;
const MAX = 8;

/** Places picked from the map search on this device, newest first. */
export function getRecentSearches(): UnifiedMapPoint[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key()) || "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export function addRecentSearch(pt: UnifiedMapPoint) {
  try {
    // Phone numbers are not kept on the device
    const others = getRecentSearches().filter((p) => p.id !== pt.id);
    localStorage.setItem(
      key(),
      JSON.stringify([{ ...pt, phoneRaw: null }, ...others].slice(0, MAX)),
    );
  } catch {
    // Storage can be full or blocked: the search itself still works
  }
}

export function clearRecentSearches() {
  try {
    localStorage.removeItem(key());
  } catch {}
}
