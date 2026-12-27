import { CheckCircle2, ChevronDown, ExternalLink, Loader2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { TelegramMark } from "./channel-icons";

/** Mirrors the server's token shape so a typo fails before a network call. */
const BOT_TOKEN_PATTERN = /^\d{5,16}:[A-Za-z0-9_-]{30,128}$/;

function Command({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-[#10211d]/[0.07] px-1 py-0.5 font-mono text-xs text-[#10211d] dark:bg-white/10 dark:text-[#eef8f6]">
      {children}
    </code>
  );
}

function BotFatherLink() {
  return (
    <a
      href="https://t.me/BotFather"
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline dark:text-brand-300"
    >
      @BotFather
      <ExternalLink className="h-3 w-3" aria-hidden="true" />
    </a>
  );
}

const NEW_BOT_STEPS: ReactNode[] = [
  <>
    Open <BotFatherLink /> in Telegram and press <strong>Start</strong>. It is
    Telegram&apos;s own bot for making bots; the real one has a blue tick.
  </>,
  <>
    Send <Command>/newbot</Command>.
  </>,
  <>
    Send a name for the bot. Customers see it, so use your shop&apos;s name, for
    example <em>My Shop Support</em>.
  </>,
  <>
    Send a username. It must be unused and end in <Command>bot</Command>, for
    example <Command>myshop_support_bot</Command>.
  </>,
  <>
    BotFather replies with a token, a line like{" "}
    <Command>123456789:AAE…</Command>. Copy all of it.
  </>,
  <>
    Paste it below and press <strong>Connect</strong>.
  </>,
];

function relinkSteps(bot: string): ReactNode[] {
  return [
    <>
      Open <BotFatherLink /> with the Telegram account that made the bot.
    </>,
    <>
      Send <Command>/mybots</Command> and choose <strong>{bot}</strong>.
    </>,
    <>
      Press <strong>API Token</strong> and copy the token.
    </>,
    <>
      Paste it below and press <strong>Connect</strong>.
    </>,
  ];
}

function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="space-y-2.5">
      {items.map((item, index) => (
        <li key={index} className="flex gap-3">
          <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#2AABEE]/15 text-[11px] font-semibold text-[#0b6fa4] dark:text-[#7fcdf5]">
            {index + 1}
          </span>
          <span className="min-w-0 flex-1">{item}</span>
        </li>
      ))}
    </ol>
  );
}

interface TelegramConnectDialogProps {
  onSubmit: (input: { botToken: string; displayName?: string }) => void;
  onCancel: () => void;
  isConnecting: boolean;
  /** Server-side failure, already turned into a sentence. */
  error: string | null;
  connectedName: string | null;
  /** The archived bot being brought back, when that is why this opened. */
  relinking?: string | null;
}

export function TelegramConnectDialog({
  onSubmit,
  onCancel,
  isConnecting,
  error,
  connectedName,
  relinking = null,
}: TelegramConnectDialogProps) {
  const [botToken, setBotToken] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [touched, setTouched] = useState(false);

  const trimmedToken = botToken.trim();
  const tokenLooksValid = BOT_TOKEN_PATTERN.test(trimmedToken);
  const showTokenError = touched && trimmedToken.length > 0 && !tokenLooksValid;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="mx-4 w-[calc(100vw-2rem)] max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl p-0 sm:w-full">
        <div className="border-b border-[#d5eae5] bg-[#f8faf8] p-5 dark:border-dark-border dark:bg-white/[0.025] sm:p-6">
          <DialogHeader className="text-left">
            <div className="mb-2 grid h-11 w-11 place-items-center rounded-xl bg-[#2AABEE] text-white">
              {connectedName ? (
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              ) : (
                <TelegramMark className="h-6 w-6" />
              )}
            </div>
            <DialogTitle className="text-xl">
              {connectedName
                ? "Telegram connected"
                : relinking
                  ? "Link this bot again"
                  : "Connect a Telegram bot"}
            </DialogTitle>
            <DialogDescription className="leading-6">
              {connectedName
                ? `${connectedName} is now delivering messages into this workspace inbox.`
                : relinking
                  ? `This brings ${relinking} back with its old conversations.`
                  : "Make a bot in Telegram, then paste its token here. It is free and takes about two minutes."}
            </DialogDescription>
          </DialogHeader>
        </div>

        {connectedName ? (
          <>
            <div className="p-5 text-sm leading-6 text-[#4b5d59] dark:text-[#a9bab6] sm:p-6">
              <p className="mb-3 font-semibold text-[#10211d] dark:text-[#eef8f6]">
                Try it now
              </p>
              <Steps
                items={[
                  "Open your bot in Telegram, from another account if you can.",
                  <>
                    Press <strong>Start</strong> and send a message. It appears
                    in your Inbox.
                  </>,
                  <>
                    To choose what the AI says, or to turn it off for this bot,
                    use <strong>AI Instructions</strong> on its card.
                  </>,
                ]}
              />
            </div>
            <DialogFooter className="gap-2 border-t border-brand-100 p-5 dark:border-white/[0.08] sm:p-6">
              <Button onClick={onCancel} className="bg-brand-600">
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setTouched(true);
              if (!tokenLooksValid) return;
              onSubmit({
                botToken: trimmedToken,
                displayName: displayName.trim() || undefined,
              });
            }}
          >
            <div className="space-y-5 p-5 sm:p-6">
              {error && (
                <p
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-400/20 dark:bg-red-400/[0.06] dark:text-red-300"
                >
                  {error}
                </p>
              )}

              <section className="rounded-xl border border-[#d5eae5] p-4 text-sm leading-6 text-[#4b5d59] dark:border-dark-border dark:text-[#a9bab6]">
                <h3 className="mb-3 font-semibold text-[#10211d] dark:text-[#eef8f6]">
                  {relinking ? "Get the token" : "Make your bot"}
                </h3>
                <Steps
                  items={relinking ? relinkSteps(relinking) : NEW_BOT_STEPS}
                />
                {!relinking && (
                  <p className="mt-3 border-t border-brand-100 pt-3 text-xs leading-5 dark:border-white/[0.08]">
                    Already have a bot? Send <Command>/mybots</Command> to
                    @BotFather, choose it, and press <strong>API Token</strong>.
                    A bot that already works with another service will stop
                    working there.
                  </p>
                )}
              </section>

              <div>
                <label
                  htmlFor="telegram-bot-token"
                  className="block text-sm font-medium"
                >
                  Bot token
                </label>
                <Input
                  id="telegram-bot-token"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={botToken}
                  onChange={(event) => setBotToken(event.target.value)}
                  onBlur={() => setTouched(true)}
                  placeholder="123456789:AAExampleTokenFromBotFather"
                  aria-invalid={showTokenError}
                  aria-describedby="telegram-bot-token-hint"
                  className="mt-1.5"
                />
                <p
                  id="telegram-bot-token-hint"
                  className={
                    showTokenError
                      ? "mt-1.5 text-xs text-red-600 dark:text-red-400"
                      : "mt-1.5 text-xs text-[#637571] dark:text-[#a9bab6]"
                  }
                >
                  {showTokenError
                    ? "That does not look like a BotFather token. Copy the whole line: numbers, a colon, then letters."
                    : "Anyone with this token controls the bot, so share it with nobody. We store it encrypted."}
                </p>
              </div>

              <div>
                <label
                  htmlFor="telegram-display-name"
                  className="block text-sm font-medium"
                >
                  Name{" "}
                  <span className="font-normal text-[#80928e]">(optional)</span>
                </label>
                <Input
                  id="telegram-display-name"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="Name shown to your team"
                  maxLength={100}
                  className="mt-1.5"
                />
              </div>

              {/* Offered before connecting, not after: a bot added to a group
                  with privacy mode on receives nothing, and the resulting
                  empty inbox looks like a product fault rather than a setting. */}
              <details className="group rounded-xl border border-amber-200 bg-amber-50 text-sm leading-6 text-amber-900 dark:border-amber-400/20 dark:bg-amber-400/[0.06] dark:text-amber-200">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold">
                  Will the bot be in group chats? One more setting
                  <ChevronDown
                    className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <div className="space-y-3 px-4 pb-4">
                  <p>
                    In groups, a new bot sees only commands and replies to it.
                    To receive every message:
                  </p>
                  <Steps
                    items={[
                      <>
                        Send <Command>/setprivacy</Command> to @BotFather.
                      </>,
                      <>
                        Choose this bot and press <strong>Disable</strong>.
                      </>,
                      "If the bot is already in a group, remove it and add it again.",
                    ]}
                  />
                  <p>Private chats work without this.</p>
                </div>
              </details>
            </div>

            <DialogFooter className="gap-2 border-t border-[#e2f0ed] p-5 dark:border-white/[0.08] sm:p-6">
              <Button type="button" variant="outline" onClick={onCancel}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isConnecting || !tokenLooksValid}
              >
                {isConnecting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Connecting
                  </>
                ) : (
                  "Connect"
                )}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
