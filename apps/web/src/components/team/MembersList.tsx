import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import {
  type AssignableRole,
  type CompanyMember,
  dayjs,
  GRANTABLE_PERMISSIONS,
  type MemberPermissions,
  ROLE_RANK,
} from "@converra/shared";
import { Settings2, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Avatar,
  AvatarFallback,
  Badge,
  ConfirmationDialog,
  EllipsisMenu,
  ServerDataTable,
} from "@/components/ui";
import type { EllipsisMenuItem } from "@/components/ui/ellipsis-menu";
import {
  useCompanyMembers,
  useRemoveMember,
  useResetMemberPermissions,
  useUpdateMemberPermissions,
  useUpdateMemberRole,
} from "@/hooks/useTeam";
import { MemberPermissionsDialog } from "./MemberPermissionsDialog";
import { assignableRoles, ROLE_ICONS } from "./roles";
import { AccessBadge } from "./AccessBadge";
import type { MembersListProps } from "./types";
import { useTranslation } from "react-i18next";

export function MembersList({
  companyId,
  currentUserId,
  currentUserRole,
  search,
  roleFilter,
  onSearchChange,
  onRoleFilterChange,
}: MembersListProps) {
  const { t } = useTranslation();

  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20,
  });
  const membersQuery = useCompanyMembers(companyId, {
    search,
    role: roleFilter,
    limit: pagination.pageSize,
    offset: pagination.pageIndex * pagination.pageSize,
  });
  const updateRole = useUpdateMemberRole();
  const updatePermissions = useUpdateMemberPermissions();
  const resetPermissions = useResetMemberPermissions();
  const removeMember = useRemoveMember();
  const [menuOpenFor, setMenuOpenFor] = useState<string | null>(null);
  const [pendingRemove, setPendingRemove] = useState<string | null>(null);
  const [permissionMember, setPermissionMember] =
    useState<CompanyMember | null>(null);

  useEffect(() => {
    setPagination((current) =>
      current.pageIndex === 0 ? current : { ...current, pageIndex: 0 },
    );
  }, [roleFilter, search]);

  const handleRoleChange = async (userId: string, newRole: AssignableRole) => {
    try {
      await updateRole.mutateAsync({ companyId, userId, role: newRole });
      setMenuOpenFor(null);
    } catch {
      // Mutation state renders the server policy error.
    }
  };

  const handlePermissionsSave = async (permissions: MemberPermissions) => {
    if (!permissionMember) return;
    await updatePermissions.mutateAsync({
      companyId,
      userId: permissionMember.userId,
      permissions: Object.fromEntries(
        GRANTABLE_PERMISSIONS.map((key) => [key, permissions[key]]),
      ),
    });
    setPermissionMember(null);
  };

  const handlePermissionsReset = async () => {
    if (!permissionMember) return;
    await resetPermissions.mutateAsync({
      companyId,
      userId: permissionMember.userId,
    });
    setPermissionMember(null);
  };

  const handleConfirmRemove = async () => {
    if (!pendingRemove) return;
    try {
      await removeMember.mutateAsync({ companyId, userId: pendingRemove });
      setPendingRemove(null);
    } catch {
      // Keep the dialog open so the policy error remains visible.
    }
  };

  const actionMenu = (member: CompanyMember) => {
    const canManageTarget =
      member.userId !== currentUserId &&
      ROLE_RANK[currentUserRole] > ROLE_RANK[member.role];
    const canEditPermissions =
      currentUserRole === "owner" && member.role !== "owner";
    const items: EllipsisMenuItem[] = [];

    if (canManageTarget) {
      for (const role of assignableRoles(currentUserRole)) {
        if (role === member.role) continue;
        items.push({
          id: `make-${role}`,
          label: t(`team.makeRole.${role}`),
          icon: ROLE_ICONS[role],
          onClick: () => void handleRoleChange(member.userId, role),
        });
      }
    }
    if (canEditPermissions) {
      items.push({
        id: "permissions",
        label: t("team.editAccess", "Edit access"),
        icon: Settings2,
        onClick: () => {
          setPermissionMember(member);
          setMenuOpenFor(null);
        },
      });
    }
    if (canManageTarget) {
      items.push({
        id: "remove",
        label: t("team.removeMemberAction", "Remove member"),
        icon: Trash2,
        destructive: true,
        onClick: () => {
          setPendingRemove(member.userId);
          setMenuOpenFor(null);
        },
      });
    }

    return items.length ? (
      <EllipsisMenu
        items={items}
        ariaLabel={t("team.actionsFor", {
          defaultValue: "Actions for {{name}}",
          name: member.name || member.email,
        })}
        open={menuOpenFor === member.id}
        onOpenChange={(open) => setMenuOpenFor(open ? member.id : null)}
      />
    ) : null;
  };

  const columns: ColumnDef<CompanyMember>[] = [
    {
      id: "member",
      header: t("team.member", "Member"),
      size: 330,
      cell: ({ row }) => (
        <MemberIdentity
          member={row.original}
          isCurrentUser={row.original.userId === currentUserId}
        />
      ),
    },
    {
      accessorKey: "role",
      header: t("team.role", "Role"),
      size: 130,
      cell: ({ row }) => <MemberRole role={row.original.role} />,
    },
    {
      id: "access",
      header: t("team.access", "Access"),
      size: 160,
      cell: ({ row }) => <AccessBadge permissions={row.original.permissions} />,
    },
    {
      accessorKey: "joinedAt",
      header: t("team.joined", "Joined"),
      size: 150,
      cell: ({ row }) => (
        <time className="font-mono text-xs text-[#637571] dark:text-dark-text-secondary">
          {new Date(row.original.joinedAt).toLocaleDateString()}
        </time>
      ),
    },
    {
      id: "actions",
      header: "",
      size: 56,
      cell: ({ row }) => actionMenu(row.original),
    },
  ];

  const actionError =
    updateRole.error ||
    updatePermissions.error ||
    resetPermissions.error ||
    removeMember.error;
  const page = membersQuery.data;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {actionError && (
        <div
          role="alert"
          className="shrink-0 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300"
        >
          {actionError.message ||
            t("team.memberUpdateFailed", "Could not update this team member")}
        </div>
      )}

      <ServerDataTable
        columns={columns}
        data={page?.data ?? []}
        rowCount={page?.pagination.total ?? 0}
        pagination={pagination}
        onPaginationChange={setPagination}
        search={{
          value: search,
          onChange: onSearchChange,
          placeholder: t("team.searchPlaceholder", "Search by name or email…"),
          label: t("team.searchLabel", "Search team members"),
        }}
        toolbarActions={
          <label className="flex items-center gap-2 text-xs font-medium text-[#637571] dark:text-dark-text-secondary">
            <span className="hidden sm:inline">{t("team.role", "Role")}</span>
            <Select
              value={roleFilter}
              onValueChange={(value) => {
                onRoleFilterChange(value as MembersListProps["roleFilter"]);
              }}
            >
              <SelectTrigger
                aria-label={t("team.filterByRole", "Filter members by role")}
                className="h-9"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {t("team.allRoles", "All roles")}
                </SelectItem>
                <SelectItem value="owner">
                  {t("team.owners", "Owners")}
                </SelectItem>
                <SelectItem value="admin">
                  {t("team.admins", "Admins")}
                </SelectItem>
                <SelectItem value="moderator">
                  {t("team.moderators", "Moderators")}
                </SelectItem>
                <SelectItem value="member">
                  {t("team.membersLabel", "Members")}
                </SelectItem>
              </SelectContent>
            </Select>
          </label>
        }
        isLoading={membersQuery.isLoading}
        isFetching={membersQuery.isFetching}
        error={membersQuery.error}
        getRowId={(member) => member.id}
        renderCard={(member) => (
          <div className="p-4 text-sm">
            <div className="flex items-start justify-between gap-2">
              <MemberIdentity
                member={member}
                isCurrentUser={member.userId === currentUserId}
              />
              {actionMenu(member)}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[#eaf4f2] pt-3 dark:border-dark-border">
              <MemberRole role={member.role} />
              <AccessBadge permissions={member.permissions} />
              <time
                dateTime={member.joinedAt}
                className="ml-auto text-xs text-[#637571] dark:text-dark-text-secondary"
              >
                {t("team.joined", "Joined")}{" "}
                {dayjs(member.joinedAt).format("MMM D, YYYY")}
              </time>
            </div>
          </div>
        )}
        tableLabel={t("team.tableLabel", "Workspace members")}
        emptyTitle={
          search || roleFilter !== "all"
            ? t("team.noMembersMatch", "No members match this view")
            : t("team.noMembersYet", "No team members yet")
        }
        emptyDescription={
          search || roleFilter !== "all"
            ? t(
                "team.tryDifferentFilter",
                "Try a different search or role filter.",
              )
            : t(
                "team.inviteToCollaborate",
                "Invite someone to start collaborating in this workspace.",
              )
        }
        className="min-h-0 flex-1"
      />

      <MemberPermissionsDialog
        member={permissionMember}
        isSaving={updatePermissions.isPending || resetPermissions.isPending}
        error={updatePermissions.error || resetPermissions.error}
        onClose={() => setPermissionMember(null)}
        onSave={handlePermissionsSave}
        onReset={handlePermissionsReset}
      />
      <ConfirmationDialog
        open={pendingRemove !== null}
        onOpenChange={(open) => !open && setPendingRemove(null)}
        title={t("team.removeTeamMember", "Remove team member")}
        description={t(
          "team.removeTeamMemberDescription",
          "This member will immediately lose access to workspace conversations and data.",
        )}
        confirmText={t("team.removeMemberAction", "Remove member")}
        isDestructive
        isLoading={removeMember.isPending}
        onConfirm={handleConfirmRemove}
      />
    </div>
  );
}

function MemberIdentity({
  member,
  isCurrentUser,
}: {
  member: CompanyMember;
  isCurrentUser: boolean;
}) {
  const displayName = member.name || member.email;
  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar className="h-9 w-9 shrink-0">
        <AvatarFallback className="bg-[#dcefeb] text-xs font-bold text-brand-700">
          {initials}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <p className="truncate max-md:whitespace-normal max-md:wrap-anywhere font-semibold text-[#203631] dark:text-dark-text-primary">
            {displayName}
          </p>
          {isCurrentUser && (
            <Badge variant="outline" className="text-[9px]">
              You
            </Badge>
          )}
        </div>
        {member.name && (
          <p className="truncate max-md:whitespace-normal max-md:wrap-anywhere text-xs text-[#6f827e] dark:text-dark-text-secondary">
            {member.email}
          </p>
        )}
      </div>
    </div>
  );
}

function MemberRole({ role }: { role: CompanyMember["role"] }) {
  const { t } = useTranslation();
  const Icon = ROLE_ICONS[role];
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon className="h-3.5 w-3.5 text-[#637571]" />
      {t(`team.roles.${role}`)}
    </span>
  );
}
