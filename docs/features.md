# Features in detail

How each part of Converra behaves, with its rules and limits. For a quick tour, see the [README](../README.md).

- [Inbox](#inbox)
- [Chats and customers together](#chats-and-customers-together)
- [Orders](#orders)
- [AI orders](#ai-orders)
- [Payments and invoices](#payments-and-invoices)
- [Stock](#stock)
- [Delivery riders](#delivery-riders)
- [Courier booking](#courier-booking)
- [Maps and imports](#maps-and-imports)
- [Workspaces, plans and the super admin](#workspaces-plans-and-the-super-admin)

## Inbox

WhatsApp linked devices, Telegram bots, Messenger, Instagram, assignment, notes, tags, quick replies, groups, scheduled messages, broadcasts, AI replies, SLA, analytics, audit log.

More on the messaging side: [messaging-platform.md](messaging-platform.md).

## Chats and customers together

A chat's contact panel shows that customer's business and orders, matched by phone number or linked by hand. A business opens its chat.

## Orders

- **New order** in a chat saves the customer, the order and the map pin together, then prepares a summary to send.
- The same form opens from **Sales → Orders** and from a customer's page, for orders taken by phone or at the counter.
- Each workspace picks its business type (online shop, distributor, online food or other), names its own order steps and sets its usual delivery charges under **Sales → Settings**. An online shop and an online food business see "Customers" where the others see "Businesses".
- Products can have one picture, options, wholesale prices and a sold-out mark. A member can send a product in a chat with its picture, name and price.
- A board (the kitchen screen of an online food business) shows every open order. Drag an order to another step, or press its button for the next one. On a touch screen, hold the order first. Finished steps appear at the bottom of the screen while you drag, and a move can be undone from the message that follows.
- An order can be for a set day, with or without a time (Bangladesh time). The board puts what is due first on top and keeps orders for another day under **Later** until that day. The time also shows on the rider's page, on the invoice and in the note for the courier. The AI writes it down when a customer says it.
- Each item can have its own note, such as "less spicy" or the words on a cake.
- The board rings when a new order comes in while it is open. Each device can turn the sound off.

## AI orders

When AI replies are on and the workspace has active products, the AI quotes prices from the product list and writes an order down from the chat, also from a voice note. Prices, delivery charges and totals come from Converra, not from the AI. The order waits in the chat and under **Sales → AI orders** until a member who may manage orders approves, corrects or rejects it. If the customer changes it during the check, the member has to open it again. What a customer says about a payment is shown but never recorded. Turn it off under **Sales → Settings**. A separate switch there, off at first, lets the AI send a product's picture when a customer asks to see it.

When a customer sends a picture of a product, the AI compares it with the names, codes and pictures under **Sales → Products** and answers with the price and stock from there. It says so when something is only similar. What is not there is looked up in the catalog synced from the WhatsApp Business app (**Settings → WhatsApp catalog**).

## Payments and invoices

Orders show what is paid and due. Members record cash, bKash, Nagad, card, bank or courier payments, in parts, as an advance in a chat order, or in one sum for all of a customer's orders. A transaction ID can be used once, refunds are kept, and an entry made by mistake is undone but stays listed. **Sales → Payments** shows money received and who owes, ten at a time, and finds a customer who owes by name or phone. Orders from before this feature, and imported ones, are not counted as due until a payment is recorded on them. Each order can have a numbered invoice with the workspace's logo, to print, save as PDF or send in the customer's chat; its business details and the bKash number are under **Sales → Settings**.

## Stock

**Sales → Stock** counts the products you choose; the rest can always be sold. An order takes its goods out, and a cancelled, returned or deleted one puts them back. When there is not enough, the order is refused until the member saves it anyway. Goods received, lost and counted again are recorded with who did it. The AI does not take orders for more than there is. Stock is per product, not per size or colour.

## Delivery riders

**Sales → Deliveries** gives open orders to your own riders. A rider needs no account: a private link opens a phone page (Bangla or English) with only their deliveries, where they call, open the map, and mark an order delivered or not delivered. Cash they collect counts as paid by the customer and as cash with the rider until a member receives it. A new link ends the old one. Orders already sent with a courier are not listed.

## Courier booking

With Steadfast connected under **Sales → Settings**, an order page and **Sales → Deliveries** have **Send with Steadfast**. One click sends the customer, address, items, note and the amount due to collect; **Change details** edits them first. The tracking code and later statuses return to the order, by webhook at once and by a check every day at 5:00 PM Bangladesh time. An order is never sent twice: when Steadfast does not answer, the next try first asks whether it has the parcel. Steadfast offers no way to cancel from here, so cancel the parcel in its portal and then press **Take back from courier**.

## Maps and imports

Overview dashboard, businesses, products, orders, Google and Open Street maps with prospect search, open-order pins and live routes, Excel/CSV import with geocoding, Steadfast sync and webhooks.

## Workspaces, plans and the super admin

- **Workspaces:** Self-service sign-up, trial, plans with limits and features, online payment through PayStation, payments by hand with approval, read-only mode after a plan ends, reminder emails to the owner 3 days before the end, at the end and when it turns read-only, a setup guide for new workspaces.
- **Super admin:** `/admin`: revenue and sign-ups, workspaces, users, payments and checkouts, plans and prices, contact messages, settings, activity log.
- **Website:** Home, features, pricing (live prices), about, FAQ, contact, privacy, terms, refunds.

Plan states and online payment: [plans-and-payments.md](plans-and-payments.md).
