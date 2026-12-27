import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { ChoiceField } from "../../components/ui/choice-field";
import { platformApi } from "../../lib/api/billing";
import { CONTACT_TOPICS } from "../../lib/api/site";
import {
  card,
  Empty,
  Failed,
  Loading,
  muted,
  Pager,
  usePlatformMutation,
} from "./shared";

/** What visitors wrote in the website's contact form. */
export function Messages() {
  const [view, setView] = useState<"new" | "done">("new");
  const [page, setPage] = useState(1);
  const { data, error } = useQuery({
    queryKey: ["platform", "messages", view, page],
    queryFn: () => platformApi.messages(view === "done", page),
    placeholderData: keepPreviousData,
  });
  const mark = usePlatformMutation(
    (input: { id: string; handled: boolean }) =>
      platformApi.setMessageHandled(input.id, input.handled),
    "Message updated.",
  );
  return (
    <>
      <div className="w-44">
        <ChoiceField
          label="Show"
          value={view}
          onChange={(next) => {
            setView(next);
            setPage(1);
          }}
          options={[
            { value: "new", label: "New" },
            { value: "done", label: "Answered" },
          ]}
        />
      </div>
      {error && <Failed message={error.message} />}
      {!data && !error && <Loading />}
      {data?.total === 0 && (
        <Empty>
          {view === "new"
            ? "No new messages. The contact page sends them here."
            : "Nothing answered yet."}
        </Empty>
      )}
      <ul className="space-y-4">
        {data?.messages.map((message) => (
          <li key={message.id} className={card}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold">
                  {message.name}
                  {message.company && `, ${message.company}`}
                </h2>
                <p className={`text-sm ${muted}`}>
                  <a
                    href={`mailto:${message.email}`}
                    className="underline underline-offset-4"
                  >
                    {message.email}
                  </a>{" "}
                  {message.phone}
                </p>
              </div>
              <p className={`text-right text-sm ${muted}`}>
                {CONTACT_TOPICS[message.topic as keyof typeof CONTACT_TOPICS] ??
                  message.topic}
                <br />
                {new Date(message.createdAt).toLocaleString("en-GB", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </p>
            </div>
            <p className="mt-3 whitespace-pre-wrap break-words">
              {message.message}
            </p>
            <Button
              size="sm"
              variant="outline"
              className="mt-4"
              disabled={mark.isPending}
              onClick={() =>
                mark.mutate({ id: message.id, handled: view === "new" })
              }
            >
              {view === "new" ? "Mark as answered" : "Move back to new"}
            </Button>
          </li>
        ))}
      </ul>
      <Pager page={page} total={data?.total ?? 0} onPage={setPage} />
    </>
  );
}
