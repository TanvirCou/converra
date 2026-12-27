import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, ShieldCheck } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { QrImage } from "../../components/ui/qr-image";
import { platformApi } from "../../lib/api/billing";
import { card, muted } from "./shared";

/** Stands before the console until this device has given a code. */
export function TwoFactorGate({ state }: { state: "setup" | "code" }) {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const open = () => queryClient.invalidateQueries({ queryKey: ["platform"] });

  const setup = useMutation({
    mutationFn: () => platformApi.startTwoFactor(password),
    onSuccess: () => setPassword(""),
  });
  const enter = useMutation({
    mutationFn: () => platformApi.enterTwoFactorCode(code),
    onSuccess: (result) => {
      setCode("");
      if (result.recoveryCodes) setRecoveryCodes(result.recoveryCodes);
      else void open();
    },
  });

  if (recoveryCodes) {
    return (
      <Shell title="Save your recovery codes">
        <p className={muted}>
          If you lose your phone, one of these opens the console instead. Each
          works once. They are not shown again.
        </p>
        <ul className="grid grid-cols-1 gap-2 font-mono text-sm sm:grid-cols-2">
          {recoveryCodes.map((item) => (
            <li key={item} className="rounded-lg bg-brand-600/10 px-3 py-2">
              {item}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="h-11"
            onClick={() =>
              navigator.clipboard.writeText(recoveryCodes.join("\n")).then(
                () => toast.success("Copied."),
                () => toast.error("Select the codes and copy them."),
              )
            }
          >
            Copy codes
          </Button>
          <Button
            className="h-11 brand-fill text-white"
            onClick={() => void open()}
          >
            I saved them, open admin
          </Button>
        </div>
      </Shell>
    );
  }

  if (state === "setup" && !setup.data) {
    return (
      <Shell title="Turn on two-step sign-in">
        <p className={muted}>
          This console controls every workspace, so it needs a code from your
          phone as well as your password. Install Google Authenticator or a
          similar app first.
        </p>
        <Form
          onSubmit={() => setup.mutate()}
          error={setup.error}
          busy={setup.isPending}
          action="Continue"
        >
          <Label htmlFor="two-factor-password">Your password</Label>
          <Input
            id="two-factor-password"
            type="password"
            autoComplete="current-password"
            className="h-11"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Form>
      </Shell>
    );
  }

  return (
    <Shell
      title={setup.data ? "Scan this with your app" : "Enter your sign-in code"}
    >
      {setup.data && (
        <>
          <QrImage
            value={setup.data.uri}
            alt="QR code for your authenticator app"
            className="mx-auto h-52 w-52 rounded-xl bg-white p-2"
          />
          <p className={`text-sm ${muted}`}>
            Cannot scan it? Type this key into the app:
            <span className="mt-1 block break-all font-mono text-slate-900 dark:text-dark-text-primary">
              {setup.data.secret}
            </span>
          </p>
        </>
      )}
      <Form
        onSubmit={() => enter.mutate()}
        error={enter.error}
        busy={enter.isPending}
        action={setup.data ? "Turn on" : "Open admin"}
      >
        <Label htmlFor="two-factor-code">6-digit code</Label>
        <Input
          id="two-factor-code"
          autoComplete="one-time-code"
          autoFocus
          className="h-11 font-mono text-lg tracking-widest"
          required
          minLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
        {!setup.data && (
          <p className={`text-sm ${muted}`}>
            Without your phone, enter one of your recovery codes here.
          </p>
        )}
      </Form>
    </Shell>
  );
}

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center p-4 text-slate-900 brand-canvas dark:text-dark-text-primary">
      <div className={`${card} w-full max-w-md space-y-5 sm:p-7`}>
        <ShieldCheck
          aria-hidden="true"
          className="h-9 w-9 text-brand-700 dark:text-brand-300"
        />
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {children}
        <Link
          to="/workspaces"
          className="inline-block text-sm font-medium underline-offset-4 hover:underline"
        >
          Back to my workspaces
        </Link>
      </div>
    </main>
  );
}

function Form({
  onSubmit,
  error,
  busy,
  action,
  children,
}: {
  onSubmit: () => void;
  error: Error | null;
  busy: boolean;
  action: string;
  children: ReactNode;
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      {children}
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error.message}
        </p>
      )}
      <Button
        type="submit"
        disabled={busy}
        className="h-11 w-full brand-fill text-white"
      >
        {busy && <Loader2 className="animate-spin" />} {action}
      </Button>
    </form>
  );
}
