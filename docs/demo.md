# Live demo

The demo is at <https://converra.pages.dev>. It is the same app built another way: no server, no database and no login. Three sample businesses run inside the visitor's browser, all names invented: an online shop (Meghla Fashion), which opens first, a distributor (Meghna Distribution) and a home kitchen (Shondhya Kitchen). Buttons at the top switch between them, and a refresh starts over.

## How it differs from the full app

| | Demo | Full app |
| --- | --- | --- |
| Sign-in | None | Account and password |
| Data | Sample data in the browser, gone after a refresh | PostgreSQL, one schema per workspace |
| Needs | Any static host | Docker, or the production stack |
| Chats, orders, board, stock, payments, invoices, riders | Work on the sample data | Work |
| Sending a message | Appears on the screen only | Reaches the customer |
| Product pictures and photos in a chat | Stay in the browser | Kept in storage, and sent |
| AI replies, connecting WhatsApp, other files, imports, plan payments, API keys | Say that they are switched off | Work once configured |
| Steadfast booking | Pretends | Books a parcel |
| Map | OpenStreetMap, places already saved | Google Maps or Geoapify, with prospect search |

## Run or build it

```powershell
bun run --cwd apps/web dev:demo     # http://localhost:5446
bun run --cwd apps/web build:demo   # writes apps/web/dist-demo
```

Run `bun install` once first. Docker is not needed.

## Put it online

1. Build it with the second command above.
2. In Cloudflare, create a Pages project and choose to upload assets directly.
3. Upload the `apps/web/dist-demo` folder.

Pages serves `index.html` for every address by itself. Any other static host works if you set that rule there. The map uses OpenStreetMap's public tiles, which are meant for light use.

## Change it

- The code is in `apps/web/src/demo`, and the sample data in `data.json` there. That is the distributor; `sample-shop.ts` turns it into the other two, as `online-shop.ts` and `online-food.ts` describe them.
- The normal build leaves the demo out, and the demo build does not read `.env`.
- When you add an API call to a screen, add its answer in the demo too. Without one, the demo says that the feature is switched off.
