<p align="center">
  <img src="docs/images/cover.jpg" alt="Converra: the open orders board on a computer and the rider's delivery list on a phone" width="100%">
</p>

<h1 align="center">Converra</h1>

<p align="center">
  Customer chats, orders, payments and deliveries in one workspace.<br>
  A multi-tenant SaaS for online shops, small food businesses and distributors in Bangladesh.
</p>

<p align="center">
  <img alt="TypeScript 5" src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-087EA4?logo=react&logoColor=white">
  <img alt="Bun and Hono" src="https://img.shields.io/badge/Bun_+_Hono-API-E36002?logo=hono&logoColor=white">
  <img alt="Go" src="https://img.shields.io/badge/Go-WhatsApp_worker-007D9C?logo=go&logoColor=white">
  <img alt="PostgreSQL 18" src="https://img.shields.io/badge/PostgreSQL-18-4169E1?logo=postgresql&logoColor=white">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/License-MIT-469d89"></a>
</p>

<p align="center">
  <a href="https://converra.pages.dev">Live demo</a> ·
  <a href="#features">Features</a> ·
  <a href="#how-an-order-moves">Workflow</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#documentation">Documentation</a>
</p>

Small businesses take orders in WhatsApp, Messenger, Instagram and Telegram, then lose track of them on somebody's phone. Converra puts those chats in one shared inbox and follows each order from the first message to the cash in hand. Every business gets its own separate workspace.

## Try the demo

The demo runs entirely in the browser: no sign-up, no server and no Docker. **Open <https://converra.pages.dev>** and press **Try live demo**. Buttons at the top switch between three sample businesses, each with its own chats, products, orders and deliveries:

| Button | Sample business | What to look at |
| --- | --- | --- |
| **Online shop** (opens first) | Meghla Fashion, clothes | Sizes and colours, Steadfast courier and own riders |
| **Distributor** | Meghna Distribution, supplies shops | Wholesale prices by quantity, dues by shop |
| **Online food** | Shondhya Kitchen, a home kitchen | Kitchen screen, orders for a set time, notes such as "Less spicy" |

To run it on your own computer:

```powershell
bun install
bun run --cwd apps/web dev:demo
```

Then open <http://localhost:5446>.

Things to try in the online shop:

1. Open **Inbox** and choose Nusrat Jahan's chat. The AI has written an order down.
2. Press **Review**, check the items, and approve.
3. Find the order under **Sales → Open orders** and drag it to the next step.
4. Record a payment, then give the delivery to a rider under **Sales → Deliveries**.

All data is invented, and a refresh starts it over. Connecting WhatsApp, live AI replies, spreadsheet imports and online payment are switched off there. [How the demo works, and how to host it for free](docs/demo.md).

## Features

| Area | What you get |
| --- | --- |
| **Shared inbox** | WhatsApp, Telegram, Messenger and Instagram together, with assignment, notes, tags, quick replies and broadcasts |
| **AI replies and orders** | Answers from your product list, compares a picture the customer sends with your products, and writes orders down with the day and time they are needed. A person approves each one before it counts. Part of the Professional plan |
| **Products** | Pictures, sizes, colours, add-ons and wholesale prices. Send a product with its picture and price in a chat |
| **Order board** | Drag orders from step to step, by mouse or touch. Each business type has its own steps. An online food business gets a kitchen screen. Orders for another day wait under Later, and new ones ring |
| **Payments and invoices** | Cash, bKash, Nagad, card or bank, in full or in parts, with dues. Invoices carry your logo, and can be printed or sent in the chat |
| **Stock** | Goes down with each order, comes back with a cancelled one, and warns when it runs low |
| **Delivery** | Your own riders with a phone page in Bangla or English, or Steadfast courier in one click |
| **Map and reports** | Customers and new prospects on a map, revenue over time, team activity |
| **Team access** | Owner, admin, moderator and member roles, with access you can change for one person, and an audit log |
| **SaaS** | Sign-up, free trial, plans with limits, PayStation or payment by hand, and a super admin panel |

[Every feature in detail](docs/features.md)

### Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/images/ai-order.jpg" alt="A chat in which the AI has written down an order for review"><br><b>The AI takes the order in the chat</b></td>
    <td width="50%"><img src="docs/images/review.jpg" alt="The dialog for checking an AI order before approval"><br><b>A person checks and approves it</b></td>
  </tr>
  <tr>
    <td><img src="docs/images/board.jpg" alt="Order board of an online shop, with orders for another day under Later"><br><b>Order board of an online shop</b></td>
    <td><img src="docs/images/kitchen.jpg" alt="Kitchen screen of a home kitchen, with needed times and item notes"><br><b>Kitchen screen of an online food business</b></td>
  </tr>
  <tr>
    <td><img src="docs/images/products.jpg" alt="Product list with pictures, sizes, colours and stock"><br><b>Products with pictures, sizes and colours</b></td>
    <td><img src="docs/images/invoice.jpg" alt="An invoice with the shop's logo"><br><b>Invoice, to print or send in the chat</b></td>
  </tr>
  <tr>
    <td><img src="docs/images/payments.jpg" alt="Payments received today and dues by customer"><br><b>Money received, and who still owes</b></td>
    <td><img src="docs/images/rider.jpg" alt="The rider's delivery list on a phone, in Bangla"><br><b>The rider's page, in Bangla</b></td>
  </tr>
  <tr>
    <td><img src="docs/images/map.jpg" alt="Customers and prospects on a map of Dhaka"><br><b>Customers and prospects</b> (map data © OpenStreetMap contributors)</td>
    <td><img src="docs/images/sales.jpg" alt="Sales overview with revenue over time"><br><b>Sales overview</b></td>
  </tr>
</table>

<details>
<summary>More screenshots</summary>

| | |
| --- | --- |
| ![Shared inbox](docs/images/inbox.jpg) Shared inbox | ![Stock list](docs/images/stock.jpg) Stock |
| ![Business type settings](docs/images/business-type.jpg) Business types | ![Dashboard](docs/images/dashboard.jpg) Team dashboard |

</details>

## How an order moves

```mermaid
flowchart TD
    A["Customer writes on WhatsApp, Telegram,<br/>Messenger or Instagram"] --> B["Shared inbox"]
    B --> C{"Who answers?"}
    C -->|AI| D["AI writes the order down"]
    C -->|Team| E["Member fills in the order"]
    D --> F{"Member checks it"}
    F -->|Reject| X["No order is made"]
    F -->|Approve| G["Order saved,<br/>stock goes down,<br/>summary ready to send"]
    E --> G
    G --> H["Order board"]
    H --> I{"Delivery"}
    I -->|Own rider| J["Rider's phone page"]
    I -->|Courier| K["Steadfast booking"]
    J --> L["Delivered"]
    K --> L
    L --> M["Payment recorded,<br/>invoice and reports"]

    classDef person fill:#fff3d6,stroke:#d9a441,color:#3d2c05
    classDef done fill:#d7efe7,stroke:#357d6a,color:#10352b
    class E,F person
    class G,L,M done
```

Prices, delivery charges and totals always come from Converra, never from the AI. A payment can also be recorded earlier, as an advance.

## Architecture

```mermaid
flowchart LR
    Browser["Web app<br/>React and Vite"]
    API["API<br/>Hono on Bun"]
    RT["Centrifugo<br/>live updates"]
    NATS["NATS<br/>messages and events"]
    ORC["Orchestrator<br/>Go"]
    WK["WhatsApp workers<br/>Go"]
    PG[("PostgreSQL<br/>one schema per workspace")]
    MS[("Meilisearch")]
    S3[("MinIO or R2<br/>media")]
    EXT["Telegram, Meta, Gemini,<br/>Steadfast, PayStation"]
    WA["WhatsApp"]

    Browser -->|REST| API
    RT -->|WebSocket| Browser
    API --> RT
    API <--> NATS
    NATS <--> ORC
    ORC -->|starts| WK
    WK <--> NATS
    WK <--> WA
    API <--> EXT
    API --> PG
    WK --> PG
    API --> MS
    API --> S3
    WK --> S3
```

| Layer | Built with |
| --- | --- |
| Web | React 19, Vite, Tailwind CSS 4, TanStack Query, GSAP |
| API | Bun, Hono, Kysely, Zod |
| WhatsApp service | Go, whatsmeow |
| Data | PostgreSQL 18, NATS JetStream, Meilisearch, S3-compatible storage |
| Live updates | Centrifugo |

### How workspaces are kept apart

- Every workspace has its own PostgreSQL schema (`tenant_<id>`) for its contacts, chats, businesses and orders. Accounts, memberships, plans and payments are in `public`.
- The API checks membership, role permission and plan on every workspace request.
- Courier and Google server keys are stored encrypted, per workspace.
- The super admin panel asks for a code from an authenticator app.

## Getting started

You need [Bun](https://bun.sh) 1.2.18 or newer and [Docker Desktop](https://www.docker.com/products/docker-desktop/). On Windows Go is not needed, because the WhatsApp service is built inside Docker.

**1. Start everything.** The first run downloads and builds images, so it takes a while.

```powershell
powershell -ExecutionPolicy Bypass -File .\run-local.ps1
```

This creates `.env` with random secrets, starts the containers, prepares the database and opens the servers. On macOS or Linux, use `./dev-start.sh` instead (this needs Go).

**2. Open** <http://localhost:5444>.

**3. Create your admin account.** In a second terminal in this folder:

```powershell
$env:ADMIN_EMAIL='you@example.com'; $env:COMPANY_NAME='My Company'; bun run seed:admin
```

It prints a password once. Sign in, then change it. This account also sees **Super admin**.

<details>
<summary>Signing in to the super admin panel</summary>

It asks for a code from an authenticator app such as Google Authenticator. You set it up on the first visit and get recovery codes, so save them. It asks again on each device and every 12 hours. If you lose both the phone and the codes, run the command in step 3 again with `$env:RESET_TWO_FACTOR='1'`.

</details>

Next, add your [AI, map, courier, payment and email settings](docs/configuration.md).

### Commands

| Command | Purpose |
| --- | --- |
| `bun run dev` | API and web app, when the containers already run |
| `bun run db:migrate` | Apply database migrations |
| `bun run typecheck` | Check types |
| `bun run lint` | Check code style (the Go part needs Go) |
| `bun run test` | Unit tests (the Go part needs Go) |
| `docker compose down` | Stop the containers and keep the data |

## Project structure

```text
apps/
  web/                 Web app, public website and demo
    src/sales/         Sales screens
    src/site/          Public website
    src/demo/          Browser-only demo
  api/                 REST API and background jobs
    src/services/sales/     Orders, stock, payments, riders, courier
    src/services/billing/   Plans, PayStation, super admin
packages/
  database/            Database types and migrations
  shared/              Types and helpers used on both sides
  adapter-telegram/    Telegram connection
  ui/                  Shared components
services/              Go WhatsApp worker and orchestrator
infrastructure/        Docker, database and message queue setup
docs/                  Guides and API reference
```

## Going live

Follow the [deployment guide](docs/deployment.md) with `compose.production.yml` and `.env.production.example`.

> [!WARNING]
> - The development `docker-compose.yml` has known passwords. Never expose it to the internet.
> - WhatsApp linked devices use an unofficial client library. WhatsApp can restrict or ban numbers, above all for bulk messages.

## Documentation

| Guide | What it covers |
| --- | --- |
| [Features](docs/features.md) | How each feature behaves, with its rules |
| [Demo](docs/demo.md) | How the demo works, and hosting it |
| [Configuration](docs/configuration.md) | Settings, keys, ports, importing data |
| [Plans and payments](docs/plans-and-payments.md) | Plan states and PayStation |
| [Deployment](docs/deployment.md) | Running it on a server |
| [Technical overview](docs/overview.md) | Messaging design and conventions |
| [API reference](docs/apis/README.md) | REST endpoints and the MCP server |

Contributions are welcome: read [CONTRIBUTING.md](CONTRIBUTING.md) first. Report security problems as described in [SECURITY.md](SECURITY.md).

## License

MIT, see [LICENSE](LICENSE). Converra is based on the open-source WATeamInbox (OmniTeam) project by its contributors. Libraries under other terms are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
