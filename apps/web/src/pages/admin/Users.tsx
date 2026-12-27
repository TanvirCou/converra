import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { StateBadge } from "../../components/billing/StateBadge";
import { Button } from "../../components/ui/button";
import { ChoiceField } from "../../components/ui/choice-field";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { useAuth } from "../../contexts/auth-context";
import {
  formatDay,
  type PlatformUser,
  platformApi,
  type UserChange,
  type UserFilter,
} from "../../lib/api/billing";
import {
  Empty,
  Failed,
  Loading,
  muted,
  Pager,
  ReasonDialog,
  Table,
  usePlatformMutation,
  useSearch,
} from "./shared";

export function Users() {
  const { user: me } = useAuth();
  const [filter, setFilter] = useState<UserFilter | "all">("all");
  const [page, setPage] = useState(1);
  const { text, setText, term } = useSearch(() => setPage(1));
  const [managing, setManaging] = useState<PlatformUser | null>(null);
  const { data, error } = useQuery({
    queryKey: ["platform", "users", filter, term, page],
    queryFn: () =>
      platformApi.users({
        filter: filter === "all" ? undefined : filter,
        q: term,
        page,
      }),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-48">
          <ChoiceField
            label="Show"
            value={filter}
            onChange={(next) => {
              setFilter(next);
              setPage(1);
            }}
            options={[
              { value: "all", label: "Everyone" },
              { value: "admins", label: "Super admins" },
              { value: "suspended", label: "Suspended" },
              { value: "unverified", label: "Email not confirmed" },
            ]}
          />
        </div>
        <Input
          type="search"
          className="h-10 min-w-56 max-w-sm flex-1"
          placeholder="Search name or email"
          aria-label="Search users"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      {error && <Failed message={error.message} />}
      {!data && !error && <Loading />}
      {data?.total === 0 && <Empty>No user matches.</Empty>}
      {data && data.total > 0 && (
        <Table
          head={["User", "Workspaces", "Status", "Last active", "Joined", ""]}
        >
          {data.users.map((user) => (
            <tr key={user.id}>
              <td>
                <p className="font-semibold">{user.name}</p>
                <p className={`text-xs ${muted}`}>{user.email}</p>
              </td>
              <td>{user.workspaces.join(", ") || "None"}</td>
              <td>
                {user.suspendedAt ? (
                  <>
                    <StateBadge state="suspended" />
                    <p className={`mt-1 text-xs ${muted}`}>
                      {user.suspendedReason}
                    </p>
                  </>
                ) : user.emailVerified ? (
                  <StateBadge state="active" />
                ) : (
                  "Email not confirmed"
                )}
                {user.isPlatformAdmin && (
                  <p className="mt-1 text-xs font-semibold">Super admin</p>
                )}
              </td>
              <td className="whitespace-nowrap">
                {user.lastActiveAt ? formatDay(user.lastActiveAt) : "Never"}
              </td>
              <td className="whitespace-nowrap">{formatDay(user.createdAt)}</td>
              <td className="text-right">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setManaging(user)}
                >
                  Manage
                </Button>
              </td>
            </tr>
          ))}
        </Table>
      )}
      <Pager page={page} total={data?.total ?? 0} onPage={setPage} />
      {managing && (
        <ManageDialog
          user={managing}
          isSelf={managing.id === me?.id}
          onClose={() => setManaging(null)}
        />
      )}
    </>
  );
}

function ManageDialog({
  user,
  isSelf,
  onClose,
}: {
  user: PlatformUser;
  isSelf: boolean;
  onClose: () => void;
}) {
  const [suspending, setSuspending] = useState(false);
  const change = usePlatformMutation(
    (input: UserChange) => platformApi.changeUser(user.id, input),
    "User updated.",
    onClose,
  );
  const actions: {
    title: string;
    hint: string;
    button: string;
    run: () => void;
    show: boolean;
  }[] = [
    {
      title: "Password",
      hint: "Sends a link for choosing a new password.",
      button: "Send reset link",
      run: () => change.mutate({ action: "send_password_reset" }),
      show: true,
    },
    {
      title: "Email address",
      hint: "Confirm it yourself if the email never arrived.",
      button: "Mark as confirmed",
      run: () => change.mutate({ action: "verify_email" }),
      show: !user.emailVerified,
    },
    {
      title: "Super admin",
      hint: "Opens this panel, with every workspace and payment.",
      button: user.isPlatformAdmin ? "Remove access" : "Give access",
      run: () =>
        change.mutate({
          action: user.isPlatformAdmin ? "revoke_admin" : "grant_admin",
        }),
      show: !isSelf,
    },
    {
      title: "Sign-in",
      hint: user.suspendedAt
        ? "Lets this person sign in again."
        : "Signs this person out everywhere and blocks sign-in.",
      button: user.suspendedAt ? "Restore account" : "Suspend account",
      run: () =>
        user.suspendedAt
          ? change.mutate({ action: "restore" })
          : setSuspending(true),
      show: !isSelf,
    },
  ];
  if (suspending) {
    return (
      <ReasonDialog
        open
        title={`Suspend ${user.name || user.email}`}
        hint="Kept in the activity log and shown in this list."
        action="Suspend account"
        pending={change.isPending}
        onClose={() => setSuspending(false)}
        onSubmit={(reason) => change.mutate({ action: "suspend", reason })}
      />
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{user.name || user.email}</DialogTitle>
        </DialogHeader>
        <p className={`-mt-2 text-sm ${muted}`}>{user.email}</p>
        <ul className="divide-y divide-brand-700/10 dark:divide-white/10">
          {actions
            .filter((action) => action.show)
            .map((action) => (
              <li
                key={action.title}
                className="flex items-center justify-between gap-4 py-3.5"
              >
                <span className="text-sm">
                  <span className="font-semibold">{action.title}</span>
                  <span className={`block ${muted}`}>{action.hint}</span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={change.isPending}
                  onClick={action.run}
                >
                  {action.button}
                </Button>
              </li>
            ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
