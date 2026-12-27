# Configuration

What to set before you use Converra for a real business. For the first start, see the [README](../README.md#getting-started).

| What | Where |
| --- | --- |
| Plan names, prices, limits | **Super admin → Plans & pricing**. The starting prices (৳990, ৳2,490, ৳5,990) are examples. |
| PayStation, and details for paying by hand | **Super admin → Settings → Payments** |
| Trial days, open or closed sign-ups | **Super admin → Settings → Sign-ups** |
| Company name, email, phone, address on the website | **Super admin → Settings → Website** |
| Grace days after a period ends | `BILLING_GRACE_DAYS` in `.env` |
| Privacy, terms and refund texts | `apps/web/src/site/pages/LegalPage.tsx`. They are starting texts: have them checked before you go live. |
| Map keys | Per workspace under **Sales → Settings**, or shared for all in `.env` |
| Steadfast keys, callback URL and auth token | Per workspace under **Sales → Settings**. Live updates are refused until the same auth token is saved here and in Steadfast. |
| bKash number the AI gives customers | Per workspace under **Settings → AI Agent & Q&A**. Without one, the AI says the team will send it. |
| Channels new workspaces can connect besides WhatsApp | `CHANNEL_SPINE_DEFAULT_PROVIDERS` in `.env`. Telegram, Messenger and Instagram are on; workspaces that already exist are not changed. |
| AI replies | `GEMINI_API_KEY` in `.env`, then **Settings → AI agent** |
| Theme color | The `brand` scale at the top of `apps/web/src/index.css`, built on `#469d89` |
| Email | `MAIL_DRIVER` and its key in `.env`. The default `log` driver only writes emails to the API log. |

Restart the API after changing `.env`. Keep `CHANNEL_CREDENTIAL_ENCRYPTION_KEYS` safe: saved courier, map, channel and Gemini keys, and the super admin sign-in codes, cannot be read without it.

## Local ports

They were chosen so that Converra can run next to other projects that use the usual ports.

| Service | Address |
| --- | --- |
| Web app | <http://localhost:5444> |
| API | <http://localhost:5445/api> |
| PostgreSQL | `localhost:5447`, database `converra` |
| NATS | `localhost:5448`, monitoring on 5452 |
| Meilisearch | <http://localhost:5449> |
| MinIO | <http://localhost:5450>, console on 5453 |
| Centrifugo | <http://localhost:5451> |

## Bring data from GeoSales OS

This copies businesses, products and orders into one workspace. It only reads the old database, and running it again adds just what is new. The workspace id is in the address: `/w/<id>/…`.

```powershell
$env:GEOSALES_DATABASE_URL='postgresql://…'; $env:WORKSPACE_ID='…'; bun run import:geosales
```

Users and PINs are not copied (invite people under **Team**), and neither are API keys.
