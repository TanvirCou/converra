import { salesPath } from "@/sales/compat/paths";
import { splitPhones } from "@/sales/components/ui/PhoneLink";
import type { Say } from "@/sales/customer-words";
import { clientOrdersLabel, type UnifiedMapPoint } from "./BusinessMapFilters";

interface MapPopupActions {
  say: Say;
  canAddBusiness: boolean;
  canEditBusiness: boolean;
  onView: () => void;
  onRoute: () => void;
  onConvert: () => void;
  onRestore: () => void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function statusBadge(pt: UnifiedMapPoint, say: Say) {
  const orders = `${pt.orderCount} Order${pt.orderCount === 1 ? "" : "s"}`;
  if (pt.markerColor === "yellow") {
    return el("div", "map-popup-badge-yellow", clientOrdersLabel(pt, say));
  }
  if (pt.markerColor === "green") {
    return el("div", "map-popup-badge", clientOrdersLabel(pt, say));
  }
  if (pt.markerColor === "gray" || pt.isArchived) {
    return el(
      "div",
      "map-popup-badge-gray",
      `📁 ${say("Archived Client")} (${orders})`,
    );
  }
  return el(
    "div",
    "map-popup-badge-red",
    pt.isClient ? say("🔴 Client (0 Orders)") : "🔴 New Prospect (0 Orders)",
  );
}

function infoRow(label: string, value: HTMLElement) {
  const row = el("div", "map-popup-info-row");
  row.append(el("span", "map-popup-info-label", label), value);
  return row;
}

function phoneValue(phone: string) {
  const value = el("span", "map-popup-phones");
  for (const { label, dial } of splitPhones(phone)) {
    if (!dial) {
      value.append(el("span", "", label));
      continue;
    }
    const link = el("a", "map-popup-phone", label);
    link.href = `tel:${dial}`;
    link.title = `Call ${label}`;
    value.append(link);
  }
  return value;
}

function actionButton(className: string, text: string, onClick: () => void) {
  const button = el("button", `map-popup-btn ${className}`, text);
  button.type = "button";
  button.onclick = (e) => {
    e.stopPropagation();
    onClick();
  };
  return button;
}

/** Everything about one pin, used as the popup content on both the Google and the OpenStreetMap map. */
export function buildMapPopup(
  pt: UnifiedMapPoint,
  actions: MapPopupActions,
): HTMLElement {
  const isActiveClient =
    pt.markerColor === "green" || pt.markerColor === "yellow";
  const isArchived =
    !isActiveClient && (pt.markerColor === "gray" || Boolean(pt.isArchived));

  const info = el("div", "map-popup-info");
  if (pt.phoneRaw) info.append(infoRow("Phone", phoneValue(pt.phoneRaw)));
  info.append(
    infoRow(
      "Coordinates",
      el(
        "span",
        "map-popup-coords",
        `${pt.latitude.toFixed(5)}, ${pt.longitude.toFixed(5)}`,
      ),
    ),
  );

  const buttons = el("div", "map-popup-actions");
  if (isArchived && actions.canEditBusiness) {
    buttons.append(
      actionButton(
        "map-popup-btn-green",
        "🔄 Restore Account",
        actions.onRestore,
      ),
    );
  }
  if (isActiveClient || isArchived) {
    const view = el(
      "a",
      `map-popup-btn ${isArchived ? "map-popup-btn-plain" : "map-popup-btn-green"}`,
      isArchived ? "View Past Records →" : "🏢 View Account & Orders →",
    );
    view.href = salesPath(`/dashboard/businesses/${pt.id}`);
    view.onclick = (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return; // let the browser open a new tab
      e.preventDefault();
      actions.onView();
    };
    buttons.append(view);
  } else if (actions.canAddBusiness) {
    buttons.append(
      actionButton(
        "map-popup-btn-green",
        actions.say("➕ Convert to Client"),
        actions.onConvert,
      ),
    );
  }
  buttons.append(
    actionButton(
      "map-popup-btn-route",
      "🚗 Show Route from My Location",
      actions.onRoute,
    ),
  );

  const popup = el("div", "map-popup-inner");
  popup.append(
    el("div", "map-popup-title", pt.name),
    el(
      "div",
      "map-popup-sub",
      [pt.category, pt.address].filter(Boolean).join(" • "),
    ),
    statusBadge(pt, actions.say),
    info,
    buttons,
  );
  return popup;
}
