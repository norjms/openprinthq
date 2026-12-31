# Stores: WooCommerce, Shopify and Etsy

**Shopify and Etsy are a preview.** The hub was only tried with pretend Shopify and Etsy shops so far, not with real ones.
WooCommerce is used with a real shop. If you connect a Shopify or Etsy shop, start with one product, look at it in the shop
before it goes live, and compare the first orders and the stock with what the shop itself shows.

The hub sells through any mix of WooCommerce, Shopify and Etsy, and does the same work for each:

- **Products:** "Push to stores" lists the product on every connected store it sells on, as a draft until it goes
  live. The Live switch shows or hides it everywhere. On the product page each store has its own row with a switch
  to keep the product off that store.
- **Stock:** one shared pool. Every store gets the same number: units buildable from the supplies on hand, minus
  every open order from any store, capped by the product's stock cap. It is pushed when it changes and every five
  minutes. Filament counts as none on hand while Spoolman is not connected. A product without any materials shows its stock
  cap, whether it can be made or not.
- **Orders:** each store's webhooks bring orders in, and a check every ten minutes catches anything missed. Paid
  orders go to the farm the same way for every store (order routing on the Farm page).
- **Weight and size:** given in grams and centimeters in the hub, and sent in the units each store uses.
- **Refusals:** when a store does not take a product, its reason stands on the product's page until it does.
- **Money:** prices are shown in the currency of the shop.
- **Shipping:** "Mark shipped" on the Orders page completes the order in WooCommerce, fulfils it in Shopify or marks
  it shipped on Etsy, with tracking if you give it.

Order statuses are shown in the hub's terms:

| Hub status | Shopify | Etsy |
| --- | --- | --- |
| pending | payment pending | payment processing |
| on-hold | authorized, partially paid | |
| processing | paid, not yet fulfilled | paid |
| completed | fulfilled | shipped or completed |
| `cancelled` | `cancelled` | `canceled` |
| refunded | refunded or voided | fully refunded |

- **To the printers:** with Settings, Shop and orders, Store orders on "Hub sends them", every paid order goes to the print queue
  by itself. With "Queue by hand" (a new hub starts so), press **Send to printers** on the order. The same button sends what
  could not go the first time; nothing is sent twice.
- **Canceled or refunded in full:** every print of the order that has not started leaves the queue. A running print goes on.
- **Refunded in part, or edited:** what was paid back or taken off is not made. If a whole item was in the queue already, its
  prints are pulled. If it was one of several pieces of an item, or the store does not say which item (Etsy never does), an
  alert asks you to take it out of the queue.
- **Test orders:** Shopify says which orders are tests. For WooCommerce the hub knows only a payment method with "test" in its
  name; a card service in test mode looks like a real sale.

## Pausing, disconnecting and changing a store

- **Pause:** Connections, Edit, untick "Sync with this service". Nothing goes to the store, and its orders can't be marked
  shipped, until you turn it on again. Orders placed meanwhile arrive then.
- **Disconnect:** the store stays as it is. Its open orders stay in the hub, where Orders lets you mark them shipped or
  cancel them. Only the hub changes: neither the store nor the customer is told.
- **Another store:** connect it with its own address. The hub sees that it is another store, forgets the old one's product,
  photo and category numbers, and the next push makes the products there afresh. Orders of the old store are kept as above.

The first time the hub checks a store, it takes in the open orders and what changed in the last 14 days (Shopify and Etsy:
the last 14 days). Orders that were finished before that take no parts from your stock.

## WooCommerce

1. In WooCommerce, open Settings, Advanced, REST API and add a key with **Read/Write** permissions. The test in the hub says
   so when a key may only read.
2. In the hub, open Connections, WooCommerce store, and fill in the address, the key and the secret.
3. On Sync health, run "Set up connected apps". WooCommerce then tells the hub of an order at once. Without it, orders come
   in with the check every ten minutes.
4. Optional, for a WordPress you run yourself: press **WordPress add-on** on the WooCommerce card and put the file in
   `wp-content/mu-plugins`. The store then refuses a cart that can't be made from the supplies on hand, shows a link to the
   hub on each product, and may fetch photos from a hub on a private network. The file holds a key to the hub that may only
   read, so keep it private. A store that the installer set up has it already.

## Shopify (preview)

Tried with a pretend shop only so far. Start with one product and check the first orders in Shopify too.

1. In the [Shopify Dev Dashboard](https://dev.shopify.com/dashboard), create an app for your store. Give it these
   Admin API scopes:
   - `read_products`, `write_products`
   - `read_inventory`, `write_inventory`
   - `read_locations`
   - `read_publications`, `write_publications`: without them a product reaches Shopify but not the online shop
   - `read_orders`, `write_orders`
   - `read_merchant_managed_fulfillment_orders`, `write_merchant_managed_fulfillment_orders`
   - `read_customers`: optional. Without it, orders come in without the customer's name.
   The test in the hub names the ones that are missing.
2. Install the app on the store. The app and the store must be in the same organization.
3. In the hub, open Connections, Shopify store, and fill in:
   - the store name (`my-store.myshopify.com`);
   - the app's client ID and client secret.

   The hub trades them for an access token and renews it every day.
4. On Sync health, run "Set up connected apps". It registers the order webhooks, which Shopify signs with the
   app's client secret.

A store that still has a custom app from before 2026 can enter that app's Admin API access token (`shpat_...`),
with the app's API secret as the webhook secret, instead of a client ID and secret.

Stock goes to the store's main location, or to the location id you enter. Shopify fetches the photos from the hub, so the hub
needs an address that the internet can reach.

## Etsy (preview)

Tried with a pretend shop only so far. Start with one product and check the first orders on Etsy too.

1. At [etsy.com/developers/your-apps](https://www.etsy.com/developers/your-apps), create an app. Note its keystring
   and shared secret.
2. Add the hub's callback address as the app's redirect URI. The Etsy connection dialog shows it:
   `https://<hub>/oauth/etsy/callback`.
3. In the hub, open Connections, Etsy shop, enter the keystring and shared secret, and save.
4. Click Connect Etsy and approve the hub in the shop owner's Etsy account. The hub keeps itself signed in after
   that. If it is ever signed out (Etsy ends a sign-in that goes unused for 90 days), click Connect Etsy again.
5. Edit the Etsy connection again and pick the listing defaults that Etsy requires. Once the shop is connected,
   the category, shipping profile, return policy and processing time are lists to choose from.
   - Etsy category: type a word, such as vase, and pick one from Etsy's own list. The field then holds its number
     (taxonomy id)
   - shipping profile
   - processing time (readiness state)
   - who made it and when
   - return policy (optional)
6. In the Webhook portal for your app, add the webhook address that the Etsy connection shows (`https://<hub>/hooks/etsy`,
   with the team's name behind it for a second team) for `order.paid`,
   `order.canceled` and `order.shipped`. Copy its signing secret (`whsec_...`) into the Etsy connection's webhook
   secret.

How products appear on Etsy:

- **Colors:** each color is a variation with its own stock, price and SKU.
- **Description:** plain text, followed by the designer credit when the license asks for one.
- **Title and tags:** cut to Etsy's limits.
- **Pictures:** the first ten web pictures.
- **Fees:** Etsy charges its listing fee when a listing goes into the shop, and again each time it is renewed. The hub asks
  before it does the first, and leaves automatic renewal off: turn it on at Etsy if you want it. It never renews an expired
  listing.
- **Out of supplies:** Etsy takes no listing without stock, so the hub takes it out of the shop (inactive) until it can be
  made again. That costs nothing.
- **Sale price:** Etsy runs sales through its own promotions, so the hub sends the regular price only.

Etsy limits apps to 10 requests a second and 10,000 a day. The hub sends stock only when it changes.

## Other SKUs, and sets

An order line is matched by its SKU: a product's own, or one of its colors'. For a SKU that is neither, **Orders > Other
SKUs** says what it stands for: one product under another name, or a set (two of one, one of another). Each part then prints,
counts against stock and shows in reports. Lines of open orders that weren't known are read again when the list changes.

A line without a color in its SKU takes it from what the buyer picked, when an option names one of the product's colors.

## Text from the buyer

Whatever the buyer picked or typed is kept on the order line and shown under it: WooCommerce item meta (hidden keys, which
begin with `_`, are left out), Shopify custom attributes and Etsy variations with the personalization.

The field where the buyer types is added in the store itself: Etsy has personalization on each listing, Shopify a custom
text field in the theme's product page, and WooCommerce needs an add-on for product fields.

Tick **Made for each buyer** on a product's tab **Edit details** when every order needs a print file of its own. Its lines then wait
on the Orders page, and the usual file is never printed by itself.

A program can do that work with a team API key:

1. `GET /api/orders?status=processing&updated_since=2026-12-01T00:00:00Z`: the orders, each line with its `id`, `options`
   (`[{"name": "Engraving", "value": "Ann"}]`) and `file_id`.
2. Make the file, slice it and add it to the farm's files.
3. `PUT /api/orders/{order}/lines/{line}/file` with `{"file_id": 123}`. The line of a paid order goes to the farm with it.

## Orders in no store

**Orders > New order**, or `POST /api/orders`, makes an order that lives in the hub alone, numbered H-1001 and up. It waits
until you say that it is paid. Marking it shipped changes only its status here.

## The ordered color

A job for a color goes to the farm with that color on the slot it belongs to: the only filament of a one-color file, or the
one that isn't one of the product's fixed colors (**Materials** tab, "follows the color"). When that can't be told, the job
goes out with the file's own colors and the order's history says so.

## Instant quotes

A customer uploads a model in your WooCommerce shop and gets a price at once. A paid quote waits on the hub's Quotes page until
you approve it; then it is sliced in the chosen material and queued. Shopify and Etsy have no quotes.

1. On **Quotes, Settings**, set your markup, setup fee, minimum and the materials and colors you offer. Untick or remove what
   you have run out of: customers can pick everything that is listed.
2. The form is an add-on for WordPress. Press **Quote form for WordPress** and put the file in `wp-content/mu-plugins`, beside
   the WordPress add-on (see WooCommerce above). A store that the installer runs has it already, and takes files up to 50 MB.
3. Press **Open on the store**. In WordPress, publish the page "Custom 3D prints".

- **What is printed is what was paid for.** A quote can be changed in another tab after it went into the cart; the order keeps
  the pieces, the material and the price of the cart. The review shows the amount paid.
- **A quote that runs out** (Quote valid, days) leaves the cart before it is paid for, and the customer's file is deleted. An
  order that waits for its payment keeps the file for 30 days.
- **Canceled and refunded orders** take their quote with them: it leaves the review, and what waits in the print queue is
  pulled.
- **An approved quote that does not reach the print queue** goes back to the review with the reason, and an alert tells you.
- **Refusing** sends your reason to the customer as a note on the order. The refund is yours to make in WooCommerce. An order
  with nothing else on it is put on hold.
- **Upload limit:** the smaller one of the hub's (Largest file) and WordPress's own, which is often as low as 2 MB. The form
  says which. Raise `upload_max_filesize` and `post_max_size` in your PHP settings if you need more.

## Parts, boxes and other things you buy

Parts are counted in [InvenTree](https://inventree.org), a separate program that you run yourself; the installer does not set
it up. Connect it on Connections with its address and an API token. Filament, finished pieces and prints for stock work without
it. Without it, orders take no parts off anything.

- **Shopping list:** what open orders, the print queue and each product's buffer need and nobody has, and every part at its
  "Low at" number.
- **Create purchase orders** makes one order per supplier in InvenTree, in the supplier's packs, for the products the page
  shows. Check and place them there. Parts without a supplier in InvenTree are named, not ordered.
- **When something arrives:** receive the order in InvenTree, or add the pieces on the Inventory page. Add new spools on the
  Filament page, then press **Take off the list** on the Shopping list if somebody had asked for that filament.
