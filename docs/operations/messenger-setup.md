# Facebook Messenger setup

How to connect Facebook Pages to a Converra workspace so that Messenger
conversations arrive in the shared inbox, can be answered by agents and by the
AI, and sit beside WhatsApp with their own icon and filter.

Messenger uses Meta's official Messenger Platform. Each workspace brings its
**own Meta app** (App ID and App Secret entered in Settings). Connecting Pages
you manage yourself needs no Business Verification and no App Review while
only people with a role on the app are messaging; see
[Going live](#6-going-live-messages-from-everyone) for real customers.

- [1. What you need](#1-what-you-need)
- [2. Server preparation (once per server)](#2-server-preparation-once-per-server)
- [3. Create the Meta app](#3-create-the-meta-app)
- [4. Connect in Converra](#4-connect-in-converra)
- [5. Test it](#5-test-it)
- [6. Going live: messages from everyone](#6-going-live-messages-from-everyone)
- [7. Local development with ngrok](#7-local-development-with-ngrok)
- [8. How it works](#8-how-it-works)
- [9. Troubleshooting](#9-troubleshooting)

---

## 1. What you need

| Item | Notes |
| --- | --- |
| A Facebook account | It must be an admin of the Page(s) you will connect. |
| One or more Facebook Pages | Customers message the Page, not a person. |
| A Meta developer account | Free, at [developers.facebook.com](https://developers.facebook.com). |
| A second Facebook account for testing | Messages from the Page's own admin are not a realistic test. |
| A Converra owner or admin login | Members cannot see or change Messenger settings. |
| A public HTTPS address for the API | Production: the app domain. Local: an ngrok or Cloudflare tunnel. |

---

## 2. Server preparation (once per server)

Skip what is already done. Every command below runs on the production server
from the project folder (`/opt/converra`). Drop
`-f compose.server.yml` if that file does not exist on your server. Local
equivalents are in [section 7](#7-local-development-with-ngrok).

### 2.1 Credential encryption key

The App Secret, the webhook verify token and each Page's access token are
stored encrypted (AES-256-GCM). The server needs a key to do that; without it
the Messenger dialog shows an amber "no encryption key" warning and refuses to
save.

Check whether one is configured:

```sh
grep -E "^CHANNEL_CREDENTIAL_(ENCRYPTION_KEYS_FILE|ACTIVE_KEY_VERSION)=" .env.production
```

If both are empty, create one:

```sh
mkdir -p secrets
printf 'v1:%s' "$(openssl rand -base64 32)" > secrets/channel_credential_encryption_keys
chmod 600 secrets/channel_credential_encryption_keys
sed -i 's|^CHANNEL_CREDENTIAL_ENCRYPTION_KEYS_FILE=.*|CHANNEL_CREDENTIAL_ENCRYPTION_KEYS_FILE=./secrets/channel_credential_encryption_keys|; s|^CHANNEL_CREDENTIAL_ACTIVE_KEY_VERSION=.*|CHANNEL_CREDENTIAL_ACTIVE_KEY_VERSION=v1|' .env.production
```

> **Back this file up somewhere safe.** If it is lost, every stored secret
> becomes unreadable: the Meta app and every Page must be entered and
> connected again. Never commit it.

### 2.2 Deploy

Deploy the release that contains Messenger with the normal deploy script. It
runs migration `112_add_meta_app_settings`, which adds the encrypted Meta app
tables.

```sh
cd /opt/converra && nohup bash scripts/deploy.sh > deploy.log 2>&1 & sleep 2; tail -f deploy.log
```

### 2.3 Channel storage indexes

Messenger conversations live in the channel-neutral tables, which need a set
of unique indexes per workspace. Build any that are missing (safe to repeat):

```sh
docker compose --env-file .env.production -f compose.production.yml -f compose.server.yml \
  exec -T api /usr/local/bin/secret-entrypoint \
  bun run /app/apps/api/dist/scripts/reconcile-channel-spine-indexes.js --apply
```

### 2.4 Enable Messenger for the workspace

Messenger is switched on per workspace through its channel-spine flags. The
provider is called `meta_cloud`.

> **Important.** `set-channel-spine-flags` writes the whole row: any flag you
> do not name is turned **off**, and `--providers` replaces the list. Always
> read the current row first and repeat what is already on.

Read the current flags:

```sh
docker compose --env-file .env.production -f compose.production.yml -f compose.server.yml \
  exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c \
  "SELECT c.name, f.company_id, f.dual_write_enabled, f.shadow_normalization_enabled, f.neutral_reads_enabled, f.write_authority, f.enabled_providers FROM channel_spine_workspace_flags f JOIN companies c ON c.id = f.company_id"'
```

Then, for a workspace that is already `neutral` with all three switches on
(add `telegram_bot` only if it was there):

```sh
docker compose --env-file .env.production -f compose.production.yml -f compose.server.yml \
  exec -T api /usr/local/bin/secret-entrypoint \
  bun run /app/apps/api/dist/scripts/set-channel-spine-flags.js \
  --company <company-uuid> --dual-write --shadow --reads \
  --authority neutral --providers telegram_bot,meta_cloud --dry-run
```

Drop `--dry-run` once the printed result is what you expect.

A workspace that has **no row**, or is still `legacy`, is on the older
WhatsApp-only path. Moving it to `neutral` changes how that workspace's
messages are stored and sent; follow the gates in
[channel-neutral-spine.md](channel-neutral-spine.md) first rather than
flipping it just for Messenger.

**New** workspaces have Messenger, Instagram and Telegram from the start, unless
`CHANNEL_SPINE_DEFAULT_PROVIDERS` in `.env.production` says otherwise.

### 2.5 Public address

Webhooks go to `CHANNEL_INGRESS_PUBLIC_URL` if set, otherwise to `APP_URL`.
In production `APP_URL` is `https://<APP_DOMAIN>`, which is correct; leave
`CHANNEL_INGRESS_PUBLIC_URL` unset. The Facebook login always returns to
`APP_URL/oauth/meta/callback`.

---

## 3. Create the Meta app

> The same steps, with every URL already filled in for this server and a
> copy button beside each, are in Converra itself: **Settings → Connections →
> Add connection → Messenger**. Finished steps are ticked there. Sections 3–6
> below are the reference version.

Meta changes its dashboard often; the names below are current at the time of
writing and the idea stays the same.

1. Go to [developers.facebook.com](https://developers.facebook.com) →
   **My Apps** → **Create App**.
2. **App type: Business.** (If you are offered use cases instead, choose
   **"Engage with customers on Messenger from Meta"**.) The type cannot be
   changed later.
3. Name it (for example *Converra Messenger*), give a contact email, choose your
   Business portfolio if you have one, and create it.
4. In the app dashboard, add two products:
   - **Messenger** → *Set up*.
   - **Facebook Login for Business** → *Set up*.
5. **Facebook Login for Business → Settings**: if the product is missing from
   the left menu, add it first (**Add Product → Facebook Login for Business →
   Set up**). Turn on **Client OAuth login** and **Web OAuth login**. Then, in
   **Valid OAuth Redirect URIs**:
   add the **OAuth redirect URI** shown in Converra's Messenger dialog
   (`https://<your-domain>/oauth/meta/callback`) and save.
6. **App settings → Basic** must also have a **Website** platform: at the
   bottom of the page, **+ Add platform → Website**, Site URL
   `https://<your-domain>/`, then Save changes. Without it Meta ignores the App
   Domain and the Facebook login stops with *Can't load URL — the domain of
   this URL isn't included in the app's domains*.
7. **App settings → Basic**: copy the **App ID** and the **App Secret**
   (*Show*). Keep the secret out of chat and email; it goes only into Converra.

Permissions Converra asks for when you log in: `pages_show_list`,
`pages_messaging`, `pages_manage_metadata`, `pages_read_engagement`,
`business_management`.

---

## 4. Connect in Converra

1. **Settings → Connections → Add connection → Messenger.** The *Connect
   Messenger* dialog opens.
2. Paste the **App ID** and **App Secret** → **Check with Meta** (it should
   name your app) → **Save**. The secret is encrypted; afterwards only its
   last four characters are shown.
3. The dialog now shows three values to copy:
   - **Callback URL** and **Verify token**
   - **OAuth redirect URI** (used in step 3.5)
4. In Meta: **Messenger → Messenger API settings → Configure webhooks**
   (on older dashboards: *Messenger → Settings → Webhooks*). Paste the
   **Callback URL** and **Verify token** → **Verify and save**.
5. Subscribe to these webhook fields:
   `messages`, `messaging_postbacks`, `message_deliveries`, `message_reads`,
   `message_echoes`, `message_reactions`.
6. Back in Converra's dialog: **Connect Facebook Pages** → log in with Facebook
   → select the Page(s) → allow every permission → back in Converra tick the
   Pages → **Connect**.
7. Each Page appears in Connections with a blue Messenger tile and a green
   **Connected** pill. Converra subscribes each Page to the app automatically;
   you do not need Meta's own *Add Page / Generate token* button.

Later changes (a new tunnel URL, a rotated secret) are made from the Page's
**⋮ → Meta app settings**, which opens the same dialog.

---

## 5. Test it

While the app is in **Development mode**, Meta delivers messages only from
people who have a role on the app.

1. Meta: **App roles → Roles → Add people** → add the second Facebook account
   as a **Tester**.
2. That account accepts the invite at
   [developers.facebook.com/requests](https://developers.facebook.com/requests).
3. From that account, message the Page.

What you should see:

- The conversation appears in the inbox with a blue Messenger badge and the
  Page's name as a small blue chip; the customer's name comes from Facebook.
- The header reads *Messenger · <Page name>*.
- **Inbox → All accounts → All Messenger** shows only Messenger threads.
- A reply typed in Converra arrives in Messenger.
- With AI on, the customer sees *typing…* and then the AI's answer, labelled
  *AI Assistant* in Converra.
- The Page card in Connections changes from *Connected <time>* to
  *Synced <time>* whenever Meta delivers an event.

---

## 6. Going live: messages from everyone

Development mode is enough for testing with Testers. For real customers:

1. Switch the app to **Live** (top of the dashboard). Meta first requires, in
   *App settings → Basic*:
   - **Privacy Policy URL:** `https://<your-domain>/api/legal/privacy`
   - **User data deletion → Data deletion instructions URL:**
     `https://<your-domain>/api/legal/data-deletion`
   - an **App icon** (512–1024 px; `apps/web/public/web-app-manifest-512x512.png`
     works) and a **Category**.

   Both pages are served by Converra itself. Set `LEGAL_CONTACT_EMAIL` (and
   optionally `LEGAL_COMPANY_NAME`) in `.env.production`, or `apps/api/.env`
   locally, so they name a real contact address, and read them once before
   relying on them. Locally, use the tunnel address in place of the domain.
2. Open **App Review → Permissions and Features** and check `pages_messaging`.
   Meta's documentation is not consistent on whether *Standard Access* is
   enough for your own Pages; if messages from people without a role on the
   app do not arrive, request **Advanced Access** for `pages_messaging`
   (Meta reviews this; Business Verification may be asked for).
3. Connecting **other businesses'** Pages always needs Advanced Access and
   Business Verification.

---

## 7. Local development with ngrok

Meta cannot reach `localhost`, so the API needs a public HTTPS address.

1. Start the stack (web on `5444`, API on `5445`).
2. Make sure the local `.env` has a credential key
   (`CHANNEL_CREDENTIAL_ENCRYPTION_KEYS=v1:<base64 32 bytes>` and
   `CHANNEL_CREDENTIAL_ACTIVE_KEY_VERSION=v1`) and that the workspace has
   `meta_cloud` enabled and its indexes built:

   ```powershell
   cd apps/api
   bun --env-file=.env src/scripts/set-channel-spine-flags.ts --company <uuid> --dual-write --shadow --reads --authority neutral --providers telegram_bot,meta_cloud
   bun --env-file=.env src/scripts/reconcile-channel-spine-indexes.ts --apply
   ```

3. Open a tunnel to the **API** port and keep the window open:

   ```powershell
   ngrok http 5445
   ```

   (or `cloudflared tunnel --url http://localhost:5445`, no account needed).
4. Put the tunnel address in `apps/api/.env`, with no trailing slash, and
   restart the API:

   ```
   CHANNEL_INGRESS_PUBLIC_URL=https://<name>.ngrok-free.dev
   ```

5. Continue from [section 3](#3-create-the-meta-app). The OAuth redirect stays
   `http://localhost:5444/oauth/meta/callback`; Meta allows `localhost`
   redirects while the app is in Development mode.

**When the tunnel address changes** (a free tunnel restarted): update
`CHANNEL_INGRESS_PUBLIC_URL`, restart the API, then paste the new Callback URL
into Meta's webhook settings again. The verify token stays the same.

Local limitation: sending a **photo or file** from Converra fails locally,
because Meta downloads the file from a link it cannot reach (local MinIO).
Text works; files work in production.

---

## 8. How it works

**Webhook.** One URL per workspace app:
`/api/channel-ingress/meta_cloud/<key>`. Only a hash of the key is stored.

- `GET` answers Meta's verification when the verify token matches.
- `POST` is accepted only with a valid `X-Hub-Signature-256` (HMAC-SHA256 of
  the body with the App Secret), and each entry is routed by Page ID to that
  Page's account. Events for unknown, paused or removed Pages are dropped.
- Once the signature is valid the answer is always `200`, even if one event
  cannot be applied; that event is logged instead, so Meta does not disable
  the webhook.

**What arrives.** Text, photos, video, voice notes, files, stickers,
locations and links; button taps (as the button's label); reactions;
delivery reports. Replies a teammate sends from Meta Business Suite appear as
outbound messages. Echoes of Converra's own sends are skipped, so nothing shows
twice. Duplicate deliveries are applied once.

**Customers.** Identified by their page-scoped ID. The name and picture come
from Meta's User Profile API, which needs the **Business Asset User Profile
Access** feature: Standard Access covers only people with a role on the app,
Advanced Access (App Review, usually Business Verification) covers everyone.
Without it, the name still comes from the Page's own conversation
(Conversations API); only the picture waits for Advanced Access, and is
fetched by itself once access is granted. A customer with neither shows as
"Facebook user · 1234" (last four digits of their ID). Attachments are copied from Meta's CDN (only Meta hosts, up to
25 MB) into Converra's storage, because Meta's links expire.

**Replies.**

- Sent with `messaging_type=RESPONSE` through the channel outbox.
- **24-hour rule:** Meta accepts replies only within 24 hours of the
  customer's last message. After that Converra refuses the send up front and
  says so; the customer has to write again.
- Messenger has no captions, so a caption is sent as a second message after
  the file.
- Rate limits are retried after a minute. Anything that may have reached
  Meta (a timeout, a 5xx) is never retried automatically, because Messenger
  has no idempotency key and a duplicate reply is worse than a held one.
- The AI replies through the same outbox and shows *typing…* first.
- A reply typed by a person, in Converra **or** in the Page's own inbox (Meta
  Business Suite, the Facebook app), pauses the AI for that customer, as a
  reply from the phone does on WhatsApp. Meta's automatic *Instant Reply* and
  *Away message* look the same to Converra, so turn them off in Business Suite
  when the AI is answering.

**Secrets.** App Secret, verify token, webhook key and Page tokens are
encrypted with the server key and bound to their workspace; they are never
returned to the browser. During login, Page tokens travel only inside an
encrypted, 15-minute ticket bound to the user. Saving or removing the app and
connecting Pages are recorded in the audit log without secrets.

**Code map.**

| Concern | Where |
| --- | --- |
| Meta app settings and secrets | `apps/api/src/services/meta-app.service.ts`, `apps/api/src/routes/meta-app.ts` |
| Facebook login, Page connect/pause/remove | `apps/api/src/services/meta-pages.service.ts` |
| Graph API calls | `apps/api/src/services/meta-graph.ts` |
| Webhook route | `apps/api/src/routes/meta-ingress.ts` |
| Event normalising, sending, 24-hour rule | `apps/api/src/channel-spine/providers/meta-messenger/` |
| Setup dialog | `apps/web/src/components/connections/MessengerSetupDialog.tsx` |
| Login return page | `apps/web/src/pages/MetaOAuthCallbackPage.tsx` |
| Database | migration `112_add_meta_app_settings` |

---

## 9. Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| Amber "no encryption key" warning in the dialog | Section 2.1, then restart the API. |
| "Messenger is not enabled for this workspace" | Section 2.4. |
| "Channel storage indexes are not ready" | Section 2.3. |
| **Verify and save** fails in Meta | The Callback URL is not reachable: tunnel stopped, wrong address in `CHANNEL_INGRESS_PUBLIC_URL`, or the API was not restarted after changing it. The URL in the dialog must start with the public address, not `localhost`. |
| Facebook login says *Can't load URL* (domain not included) | Add the App Domain, plus a **Website** platform with that Site URL, in App settings → Basic; make sure the Facebook Login for Business product is added. Wait a minute after saving. |
| Facebook login says the URL is blocked | Add the OAuth redirect URI from the dialog to *Facebook Login for Business → Settings → Valid OAuth Redirect URIs*. |
| Login works but no Pages are listed | The account is not an admin of the Page, or the Pages were not ticked in Facebook's dialog. Log in again and tick them. |
| Page shows **Error** after connecting | Webhook subscription failed. Finish section 4 steps 4–5, then remove the Page and connect it again. |
| Messages do not arrive | Sender has no role on the app while it is in Development mode (section 5); webhook field `messages` not subscribed; Page paused. |
| Customer shows as "Unknown" | Their privacy settings hide the name. Messages still arrive. |
| Reply fails with "24 hours" | The customer's last message is older than 24 hours. They must write again. |
| Reply fails, *page token invalid* | The Page's access was revoked in Facebook. Remove the Page and connect it again. |
| Photo/file reply fails locally | Expected; see section 7. |
| AI stops answering a customer right after their first message | The Page's *Instant Reply* (Business Suite) counted as a human reply and paused the AI. Turn Instant Reply off, then resume the AI on that chat. |
| Webhook stopped working after restarting ngrok | The address changed. Section 7, "When the tunnel address changes". |
