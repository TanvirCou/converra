import {
  ASSIGNABLE_ROLES,
  type AssignableRole,
  type CompanyMemberRole,
  ROLE_RANK,
} from "@converra/shared";
import {
  Crown,
  type LucideIcon,
  Shield,
  ShieldCheck,
  ShieldHalf,
} from "lucide-react";

export const ROLE_ICONS: Record<CompanyMemberRole, LucideIcon> = {
  owner: Crown,
  admin: ShieldCheck,
  moderator: ShieldHalf,
  member: Shield,
};

/** Roles somebody may give: up to their own. */
export const assignableRoles = (role: CompanyMemberRole): AssignableRole[] =>
  ASSIGNABLE_ROLES.filter((other) => ROLE_RANK[other] <= ROLE_RANK[role]);
