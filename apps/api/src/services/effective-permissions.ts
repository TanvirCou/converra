import { type MemberPermissions, resolvePermissions } from "@converra/shared";

/**
 * Resolve role defaults plus member-specific overrides.
 *
 * Kept dependency-free so read paths such as realtime membership caching do
 * not import the permission mutation service and create an initialization
 * cycle.
 */
export function getEffectivePermissions(
  role: "owner" | "admin" | "moderator" | "member",
  customPermissions: Partial<MemberPermissions> = {},
): MemberPermissions {
  return resolvePermissions(role, customPermissions);
}

export type { MemberPermissions } from "@converra/shared";
