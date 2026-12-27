import { getCompanyId } from "@/lib/api/client";

/**
 * Sales screens address each other as `/dashboard/...`. Turn that into the
 * page of the workspace being viewed; anything else is returned unchanged.
 */
export function salesPath(
  href: string,
  workspaceId: string | null = getCompanyId(),
): string {
  const match = /^\/dashboard(\/[^?#]*)?([?#].*)?$/.exec(href);
  if (!match || !workspaceId) return href;
  return `/w/${encodeURIComponent(workspaceId)}/sales${match[1] ?? ""}${match[2] ?? ""}`;
}
