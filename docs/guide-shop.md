# Sell what you print

This chapter connects your store to the hub, puts a model on sale, and takes an order from paid to shipped.

You need:

- a model you may sell, with photos
- a printer in the farm ([Add your first printer](guide-add-printer.md)) that has made a good print ([Make your first print](guide-first-print.md))
- a store. Without one you can still write orders yourself, see [An order from no store](#an-order-from-no-store)

Only people with the right for it, such as an owner or admin, can connect a store and put products on sale.

## Connect a store

| Your store | What to know |
|---|---|
| The WooCommerce store that came with the hub | Already connected. It can only be chosen while you install the hub. |
| A WooCommerce store of your own | The steps are below. |
| Shopify, Etsy | A preview: only tried with pretend shops so far. Start with one product, and compare your first orders with what the shop shows. |

**The store that came with the hub:** open the store's address with `/wp-admin` behind it and press **Sign in with OpenPrintHQ**. Choose a theme there, and set up a way to be paid.

**A WooCommerce store of your own:**

1. In WordPress, open **WooCommerce**, **Settings**, **Advanced**, **REST API**. Add a key with **Read/Write** permission.
2. In the hub, open **Admin** > **Connections**.
3. On the card **WooCommerce store**, press **Connect**.
4. Fill in the **Address**, the **API key** (the consumer key) and the **API secret** (the consumer secret).
5. Press **Save and test**. The card should say **working**.
6. Open **Admin** > **Sync health**. Under **Run now**, press **Set up connected apps**. Now orders arrive at once. Without it they can take ten minutes.

**Shopify and Etsy:** follow the steps in [Stores](stores.md#shopify-preview).

### Change, pause or disconnect it

- **Change it:** on the store's card, press **Edit**. Leave a key empty to keep the saved one.
- **Pause it:** press **Edit**, untick **Sync with this service** and save. Orders placed meanwhile arrive when you turn it on again.
- **Disconnect it:** press **Disconnect**. The store itself doesn't change. You can still finish or cancel its open orders in the hub, but the store and the customer aren't told.

## Put a model on sale

Every model in the library is a product too. It isn't in any store until you send it there.

1. Open **Library** > **Models** and press the model.
2. Tab **Edit details**: fill in **Product title**, **Price** and **Shipping weight (g)**. The **SKU** is the short code by which orders find the product. Press **Save**.
3. Tab **Photos**: add your pictures. Tick **store** at each one to use. The one set to **Hero** is the main picture.
4. Tab **License and credit**: check the license. The hub refuses a design whose license doesn't allow selling prints.
5. Tab **Print**: at your **default** printer, press **Slice**, look at the result and press **Approve**. Orders print this file. If the tab says that no printer is set up, follow its link first.
6. Tab **Materials**: check **Filament per unit**. The weight comes from the sliced file.
7. Selling it in several colors? Tab **Colors**: press **+ Add color** for each, then **Save colors**.
8. At the top of the page, press **Push to stores (draft)**. The product is in your store now, but customers can't see it. **Edit** under the store's name opens it there.
9. Turn on **Live on stores**.

You should see **live** beside each store. Turn off the switch there to keep the product off that store. Turning off **Live on stores** hides it everywhere.

After a change, press **Update store listings**. Etsy charges its listing fee when a product goes live there. The hub asks you first.

![A product's page: its price, the Live on stores switch, and one row for each store](guide/models-page.jpg)

### The stock your store shows

Every store shows how many you can make from the filament and parts you have, minus what open orders need. It never goes above **Max stock shown on store** on the tab **Edit details**. Without materials it always shows that number.

## Who sends orders to the printers

A new hub doesn't print orders by itself. The setting is **Store orders**, in **Settings**, **Shop and orders**:

- **Queue by hand:** you press **Send to printers** on each order. Start with this.
- **Hub sends them:** every paid order goes to the print queue at once.

These prints start by themselves when a printer is free. Read [Get the printer ready first](guide-first-print.md#get-the-printer-ready-first) before you send one.

## Fill an order

1. Open **Shop** > **Orders**. A paid order says **processing**. If one is missing, press **Check stores now**.
2. Read the **Items**. What the customer picked or typed is under each one.
3. Press **Send to printers**.
4. Watch the column **Printing**. It says **printed** when everything on the order is done.
5. Pack it, then press **Mark shipped**. Type the **Carrier** and **Tracking number** if you have them, and press **Mark shipped** again. The store tells the customer.

**Your own steps:** press **Steps** to name what you do before shipping, such as checking and packing. Each open order then shows them to tick off.

![Orders from several stores, with what is printing and what is ready to ship](guide/shop-orders.jpg)

### Canceled and refunded orders

Cancel or refund in the store. The hub then takes the prints that haven't started out of the queue. One that is already printing goes on. The hub itself never gives money back.

### An order from no store

For a sale at a market or by phone, press **New order**. Type a name, choose the items and tick **It is paid** if it is. An unpaid order waits until you press **Paid**.

With WooCommerce, **Create order** on a product's page makes the order in your store, and can email the customer an invoice with a link to pay.

## Text from the customer

For a name or an engraving, each order needs its own print file. Tick **Made for each buyer** on the product's tab **Edit details** and save. Its orders now wait for you, and the usual file isn't printed. The field where customers type is something you add in the store itself.

**With an adjustable model.** That is an OpenSCAD file, ending in `.scad`, whose sizes and texts can be changed. Set it up once: on the model's tab **Files**, press **Adjust**, and choose the text at **Customer's text on an order goes into**. Then, for each order:

1. On the order, press **Make it**. The customer's words are filled in, with the model in 3D beside them.
2. Check the words. The hub warns you when they are too long.
3. Press **Save it on the order**.
4. Press the file's name behind **Made:** to download it.
5. Upload it to **Loose files**, which is a link there, and slice it, without the tick that adds it to the queue. See [Let the farm slice it](guide-first-print.md#way-b-let-the-farm-slice-it).
6. Back on the order, press **Give it its own file**, choose the sliced file and press **Use this file**.

With **Queue by hand**, press **Send to printers** now. The customer's model is also in the product's tab **Files**, but slicing the product leaves it out.

**Without one,** change and slice the model on your computer, upload it to **Loose files** and go on at step 6.

## Keep finished pieces on the shelf

On a product's tab **Edit details**, **Finished stock** counts what is ready to sell. Give each color a **Lowest stock** and press **Save stock**. When fewer are left, the missing ones go into the print queue as held jobs, which wait for someone to release them. A piece is counted when its plate passes the check.

Orders are still printed, whatever is on the shelf. Take off what you sell from it yourself.

## Give instant quotes

A customer uploads a model in your store and sees a price at once. Only WooCommerce can do this.

1. Open **Shop** > **Quotes**, tab **Settings**. Set the **Markup (x)**, **Setup fee** and **Minimum order**, and the materials and colors you offer. Press **Save**.
2. In a WordPress of your own, add the form first: [Instant quotes](stores.md#instant-quotes) says how. The store that came with the hub has it.
3. Press **Open on the store**.
4. In WordPress, publish the page "Custom 3D prints".

A paid quote waits on the tab **To review**. Look at the file first. **Approve and print** slices it and puts it in the queue. **Refuse...** sends your reason to the customer. An order with nothing else on it is then put on hold. You refund the money in WooCommerce.

The tab **Price calculator** works out a price for any file, for you alone.

## Parts and the shopping list

**Shop** > **Inventory** shows your filament, and parts such as magnets and boxes. Parts are counted in InvenTree, a separate program that you run yourself. With it, you add parts to a product on its tab **Materials**, and an order takes them off when it ships.

**Shop** > **Shopping list** says what to buy for open orders, the print queue and a few more of each live product. You set how many at **Keep supplies for (units)** on the product's tab **Edit details**. With InvenTree, **Create purchase orders** prepares an order for each supplier there. Nothing is bought until you place it.

## See how the shop does

Open **Shop** > **Reports** and choose the days at the top.

- **What sells** shows the pieces ordered over time, by tag, category or color.
- **Profit** compares each product's list price with its filament, printer time and parts.
- The other tabs are about the jobs of the print queue.

## If something goes wrong

| What you see | What to do |
|---|---|
| "the key may read the store but not change it" | Set the key to Read/Write in WooCommerce, then press **Test**. |
| "Can't go live: price is not set" or "no web images" | Add a price, or a photo with the tick at **store**. |
| "Can't go live: no approved slice for ..." | Slice and approve the model for that printer on its tab **Print**. |
| "license ... does not allow selling prints" | Get a commercial license from the designer and record it on **License and credit**. |
| The store shows 0 in stock | **Supplies** on the product's page says what is short. Add it to your stock. |
| "It is no longer in WooCommerce" | Someone deleted it there. Press **Update store listings**. |
| **Unknown SKU** on an order | Press **Say what it is** and choose the product, or the products of a set. |
| "... has no print-ready file" | Approve a slice for the product, then press **Send it again**. |
| "... is made for each buyer: give this line its own print file" | See [Text from the customer](#text-from-the-customer). |
| The customer typed nothing | Ask them, or give the order a file without text: **Give it its own file** is there too. |
| "Sent with the print file's own colors" | The hub can't tell which filament is the ordered color. Check the job before it prints. |
| "... is paused" when you mark an order shipped | Press **Edit** on the store's card, tick **Sync with this service** and save. |
| A quote is back in **To review** after you approved it | The reason is on it. Fix that and approve it again. |

## Next

- **Every detail of each store:** [Stores](stores.md).
- **Keep the filament count right:** [Add your filament](guide-filament.md).
- **Hear of a new order on your phone:** [Alerts](alerts.md).
