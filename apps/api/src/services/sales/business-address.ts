interface AddressFields {
  address: string | null;
  area: string | null;
  district: string | null;
  coordinateSource: string | null;
}

/**
 * The address the customer gave. Imported and courier businesses keep it in `area`, while their
 * `address` can be the map's name for the pin, even another shop's. Businesses added or edited
 * by hand have the right one in `address`.
 */
export function writtenAddress(b: AddressFields): string | null {
  const area = b.area?.trim();
  const isImported = /^(address|import|webhook)_/.test(
    b.coordinateSource || "",
  );
  if (!area || !isImported) return b.address || area || null;
  const needsDistrict =
    area.length <= 15 &&
    b.district &&
    !area.toLowerCase().includes(b.district.toLowerCase());
  return needsDistrict ? `${area}, ${b.district}` : area;
}
