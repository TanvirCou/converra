import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { platformApi } from "../../lib/api/billing";
import { Empty, Failed, Loading, muted, Pager, Table } from "./shared";

const ACTIONS: Record<string, string> = {
  "payment.approved": "Approved a payment",
  "payment.rejected": "Rejected a payment",
  "payment.online": "Online payment received",
  "plan.created": "Created a plan",
  "plan.updated": "Changed a plan",
  "subscription.changed": "Changed a workspace's plan",
  "company.suspended": "Suspended a workspace",
  "company.reactivated": "Reopened a workspace",
  "settings.site": "Changed website settings",
  "settings.billing": "Changed sign-up settings",
  "settings.payments": "Changed payment settings",
  "user.suspend": "Suspended a user",
  "user.restore": "Restored a user",
  "user.verify_email": "Confirmed a user's email",
  "user.grant_admin": "Gave super admin access",
  "user.revoke_admin": "Removed super admin access",
  "user.send_password_reset": "Sent a password reset link",
};

const show = (value: unknown) =>
  typeof value === "object" && value !== null
    ? JSON.stringify(value)
    : String(value);

export function Activity() {
  const [page, setPage] = useState(1);
  const { data, error } = useQuery({
    queryKey: ["platform", "audit", page],
    queryFn: () => platformApi.audit(page),
    placeholderData: keepPreviousData,
  });
  if (error) return <Failed message={error.message} />;
  if (!data) return <Loading />;
  if (data.total === 0)
    return <Empty>Changes made in this panel are listed here.</Empty>;
  return (
    <>
      <Table head={["When", "Who", "What", "Workspace", "Details"]}>
        {data.entries.map((entry) => (
          <tr key={entry.id}>
            <td className="whitespace-nowrap">
              {new Date(entry.createdAt).toLocaleString("en-GB", {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </td>
            <td>{entry.actorEmail ?? "System"}</td>
            <td>{ACTIONS[entry.action] ?? entry.action}</td>
            <td>{entry.companyName}</td>
            <td className={`max-w-md break-words text-xs ${muted}`}>
              {Object.entries(entry.details ?? {})
                .filter(([, value]) => value !== null && value !== "")
                .map(([key, value]) => `${key}: ${show(value)}`)
                .join(", ")}
            </td>
          </tr>
        ))}
      </Table>
      <Pager page={page} total={data.total} onPage={setPage} />
    </>
  );
}
