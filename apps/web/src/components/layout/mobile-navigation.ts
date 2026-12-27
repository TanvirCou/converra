import {
  chatViewPath,
  getWorkspaceDestination,
  workspacePath,
} from "@/lib/workspace-routes";

/**
 * Bottom navigation for phones and tablets. Desktop keeps the full sidebar
 * rail, so this list is deliberately short: the four destinations people move
 * between while triaging, plus an account sheet that carries everything else.
 *
 * Kept free of React so the destination/active-state rules stay unit-testable.
 */
export type MobileNavKey =
  | "chat"
  | "sales"
  | "dashboard"
  | "broadcasts"
  | "profile";

export type MobileNavLinkKey = Exclude<MobileNavKey, "profile">;

export interface MobileNavLink {
  key: MobileNavLinkKey;
  /** i18n key; `label` is the English fallback and the stable identifier. */
  labelKey: string;
  label: string;
  path: string;
}

export interface MobileNavPermissions {
  canViewSales: boolean;
  canViewDashboard: boolean;
  canSendBroadcasts: boolean;
}

/**
 * Only permitted destinations are rendered - a link the route guard would
 * bounce is worse than a shorter bar.
 */
export function buildMobileNavLinks(
  workspaceId: string,
  permissions: MobileNavPermissions,
): MobileNavLink[] {
  const links: MobileNavLink[] = [
    {
      key: "chat",
      labelKey: "nav.chat",
      label: "Chat",
      path: chatViewPath(workspaceId, "chats"),
    },
  ];

  if (permissions.canViewSales) {
    links.push({
      key: "sales",
      labelKey: "nav.sales",
      label: "Sales",
      path: workspacePath(workspaceId, "sales"),
    });
  }

  if (permissions.canViewDashboard) {
    links.push({
      key: "dashboard",
      labelKey: "nav.dashboard",
      label: "Dashboard",
      path: workspacePath(workspaceId, "dashboard"),
    });
  }

  if (permissions.canSendBroadcasts) {
    links.push({
      key: "broadcasts",
      labelKey: "nav.broadcast",
      label: "Broadcast",
      path: workspacePath(workspaceId, "broadcasts"),
    });
  }

  return links;
}

/**
 * Groups are a tab of the inbox, so they highlight Chat. Everything the account
 * sheet owns (team, audit, settings, notifications) highlights Profile.
 */
export function resolveActiveMobileNavKey(
  pathname: string,
): MobileNavKey | null {
  const { destination } = getWorkspaceDestination(pathname);

  switch (destination) {
    case "chat":
      return "chat";
    case "sales":
      return "sales";
    case "dashboard":
      return "dashboard";
    case "broadcasts":
      return "broadcasts";
    case "team":
    case "audit":
    case "settings":
    case "notifications":
    case "billing":
      return "profile";
    default:
      return null;
  }
}
