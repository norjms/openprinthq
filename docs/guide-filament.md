# Add your filament

At the end of this chapter the hub knows which filament you own, how much is left, and which spool sits in which printer.

A **spool** is one reel of filament on your shelf. Each spool you add gets its own number: #12 in the list, S12
on its label. The spools are kept in Spoolman, a program that the installer sets up with the hub. You don't have to open
it.

You need a hub that is installed and signed in ([Install OpenPrintHQ](guide-install.md)). To put a spool in a printer you
also need the printer in the farm ([Add your first printer](guide-add-printer.md)). A kitchen scale helps for spools that
are already open.

## Add a spool

1. In the menu, open **Print**, then **Filament**.
2. Press **Add spool**.
3. In **Find it in SpoolmanDB**, type at least three letters of the maker, material or color. SpoolmanDB is an open list of
   filaments.
4. If your filament is in the list, press it. It fills in the maker, material, color and, where known, the weights. If it
   says "Nothing found. Fill it in below.", go on by hand.
5. Check the other fields. The table below explains them.
6. Press **Add spool**.

You see "Added the spool." and the spool is at the top of the list, unless you sorted the list another way.

![The Filament page with its list of spools](guide/filament-list.jpg)

| Field | What to put in it |
|---|---|
| **Material** | PLA, PETG, ABS and so on. The only field you must fill in. |
| **Type** | A special kind, such as Matte or Silk. |
| **Maker** | The brand. |
| **Color name** | The name on the box. |
| **Color** | Press the colored box and pick the color. |
| **Location** | Where you keep it, such as Shelf A. Type a new place or pick one you used before. |
| **Filament when full (g)** | The weight of the filament on a new spool, without the reel. Often 1000. |
| **Filament left (g)** | Leave it empty for a full spool. For an open one, see below. |
| **Empty reel (g)** | The weight of the bare reel. You need it for weighing. If you don't know it, leave it empty. |
| **Price per kg** | Used for the cost of a print. |
| **Last dried** | The day you last dried it, if you did. |
| **How many** | How many equal spools to add, up to 50. |
| **Note** | Anything the next person should know. |

![The Add spool window](guide/filament-add.jpg)

### A spool that is already open

Add it as if it were full, then weigh it.

1. Put the spool on the scale with its reel.
2. In the list, press the button with the dots at the end of the spool's row.
3. Press **Weigh with the reel on**.
4. Type the weight under **On the scale (g)**.
5. Check **Empty reel (g)**. The window shows how much filament that leaves.
6. Press **Save**.

## Add several at once

For equal spools, set **How many** before you press the button. It then says, for example, **Add 5 spools**.

If only some could be added, the message says how many, and how many to add again.

## Import a list from a file

If your spools are in a spreadsheet, save it as a CSV file. That is a plain text file with commas between the columns, and
every spreadsheet program can make one. The first line names the columns:

```
material,brand,subtype,color_name,rgba,label_weight,remaining,cost_per_kg,storage_location,last_dried_at,note
PLA,Example Filament,Matte,Black,1A1A1A,1000,640,19.99,Shelf A,2026-12-01,
PETG,Example Filament,,Clear blue,3FA7D6,1000,1000,24.50,Shelf B,,for lamps
```

Only `material` is needed. `rgba` is the color as a six-character code, `label_weight` is the filament on a full spool and
`remaining` is what is left, both in grams. `last_dried_at` is the day you last dried it.

1. On the Filament page, press **Import**.
2. Choose your file.
3. Read the list. Lines that can't be used are at the top and say why. They are left out.
4. Press the button that says how many it will add, such as **Add 12 spools**.

Every line becomes a new spool, so don't import the same file twice.

**Spools from 3D Filament Profiles:** if you keep your list on that website, open **My Spools** there, press **Export**, then **Export My
Spools (CSV)**, and choose the file in the same window. Colors, weights, places and prices come along. A spool counts as 1 kg when new,
and prices are taken in the farm's own currency. Compare the list with your account before you press **Add**.

## Add your storage locations

A **location** is a place you keep filament in: a shelf, a cabinet or a dry box.

1. On the Filament page, open the tab **Locations**.
2. Press **Add location**.
3. Type a **Name**, such as Shelf A, and pick the **Kind**.
4. If it stands in another location, such as a dry box in a cabinet, pick that one under **Inside**.
5. Press **Add**.

To put a spool there, open the tab **Spools**, press the button with the dots in its row and choose **Put in a storage location**.
For several at once, tick them and press **Put in storage**.

Press **Label** in its row to print a label with a code. The same page has the labels for your printers' slots. With the phone app you scan a
spool and then a place, and the spool is there: see [Scan labels and tags](#scan-labels-and-tags).

A location that holds spools can't be deleted. Move them first.

## Say which printer a spool is in

This tells the hub which spool to take a print's filament from. It doesn't move any filament.

A **slot** is one place for a spool at a printer. On a Bambu Lab printer it is one of the places in an AMS, the box that
feeds several spools, or the holder outside it (**External spool**). On other printers it is the extruder, or a
toolhead when the printer has several. The slots are called what the printer calls them: **AMS 3H slot 5** on an H3C, **AMS-B slot 2** on
a P3C, and **Ext H8** for the outside holder of hotend 8.

1. Put the spool in the printer.
2. On the Filament page, press the button with the dots in the spool's row.
3. Press **Say where it is loaded**.
4. Pick the **Printer** and the **Slot**.
5. Press **Save**.

The column **Where** now shows the printer and the slot, and under it where the spool is kept otherwise. A slot holds one spool, and a spool is in one
slot. If you put it in another slot, it leaves the first by itself.

When you take the spool out of the printer, press **Remove** beside the slot. Pick the storage location it goes to, or
**No storage location**, and press **Remove**. **Cancel** leaves everything as it was. **Unlink**, under **Print**, **Farm overview**,
**Filament**, asks the same.

Good to know:

- Bambu Lab's own spools have a tag that the AMS reads. The hub finds those by themselves.
- On a Bambu Lab printer, the slot also gets the spool's material and color. Its flow calibration goes back to the
  default. If you calibrated that slot on the printer, choose your calibration there again.
- A Bambu Lab printer can't see what is on its outside holder. Open the printer's page and press the pencil under **External** to say what is on it.
  Then you can load it.
- Where **Load** is gray, as for an AMS-B or an outside holder of an H3C or P3C, the printer can't pull the filament in. Push it in by hand.
- If a Snapmaker U1 offers only **Extruder**, it was added without its model. Remove the printer and
  [add it again](guide-add-printer.md) with the model Snapmaker U1.

### When you change filament at the printer

The printer tells the hub which slots a print feeds from, also for a print you started or repeated on its own screen. The hub takes
the filament off the spool that is set for that slot **when the print ends**. It can't see that you put in another reel, unless the
reel has a Bambu Lab tag. So:

1. Change the spool.
2. Set the new one in the hub, as above. The old one leaves the slot by itself.

If you forget, the grams come off the old spool. Press **Edit** on both spools and correct **Filament left (g)**.

If a print feeds from a slot with no spool set, the hub makes a yellow alert: "... prints from ... and no spool is set there". Set the
spool before the print ends and all of it is counted. If the print ended first, a second alert says that its filament was not counted.
Then take the grams off by hand. The holder outside an AMS is a slot too, and easy to forget.

### When a roll runs low

When a loaded roll has less than 150 g left and no sealed roll of it is on the shelf, the hub makes an alert: "... filament is running
low". Press its label under the bell or on **Alerts**, or open it on your phone. Then choose:

- **Add to shopping list:** one more roll of the same filament goes on **Shop** > **Shopping list**, and the alert closes.
- **Archive the roll:** for a roll that is used up. It asks first. The roll leaves your stock and its slot, and keeps its history. To take it
  back, open **Filament**, switch to **Archive** and press **Put back**.
- **Dismiss for good:** no more of these alerts for this roll. To undo it, press **Alert again** under **Admin** > **Settings**,
  **Printing**, **Warnings during a print**. The 150 g are set there too.
- **Dismiss:** closes the alert this time.

You see only what your role may do. Archiving needs the right to change the stock.

## Dry filament

A Bambu Lab AMS that can heat dries the spools in it.

1. Open **Print**, **Printers**, and press the printer's name.
2. In the box **Filament**, press **Dry** beside the AMS.
3. Check the filament, the degrees and the hours. They start on what suits the most delicate filament in the unit.
4. Press **Dry**. The button then says **Drying**. Press it to stop.

An AMS HT goes up to 85 °C, the others to 65 °C. When it is done, the spools get the day in the column **Dried**. If you dried some elsewhere,
press **Dried today** in the menu of the spool. You need the right to control the printers.

The farm can also dry by itself. That switch is in the phone app: a printer, **Filament and drying**, **Automatic drying**.

## Which printers count filament by themselves

When a print ends, the hub takes what it used off the spool. This works only when the spool is linked to its slot.

| Printer | From the hub's queue | Started at the printer or from a slicer |
|---|---|---|
| Bambu Lab | Yes | Yes, when the hub finds the print's file. A print it has seen before is found by itself. |
| Klipper, such as a Voron or a Snapmaker U1 | Yes, each toolhead | Yes, each toolhead when the file says what each one takes |
| Prusa, OctoPrint, Duet | Yes | Yes, from what the file says it needs. On a Prusa, leave the USB stick in until the print is over: the hub reads the file there. |
| FlashForge, MKS, older Snapmaker | Yes, from what the file says it needs | No |

After a print with a "No", press **Edit** and type what is left in **Filament left (g)**, or weigh the spool.

Weigh the other spools now and then too. The count is an estimate, and a print can be missed, for example one that started and ended
while the hub was off. If only Spoolman was away, the print is taken off as soon as it is back.

## Print a label

A label has the spool's name and a code that your phone can scan. You need label paper and any printer that prints PDF
files.

1. Press the button with the dots in the spool's row, then **Print label**. For several spools, tick them and press
   **Labels**.
2. Pick the **Label size**. **Letter sheet of 30 (Avery 5160)** fills a normal sheet of paper.
3. Leave **File** at **PDF, one label on each page**.
4. Look at the address under **The code leads to**. It must be one your phone can open. If you change it, press
   **Use this address**.
5. Press **Open the file**. The PDF opens in a new tab.
6. Print it at 100 percent, not "fit to page".

One file holds 300 labels. With more ticked spools the window gives you one link for each 300.

Print one label first and scan it with your phone before you print the rest.

## Scan labels and tags

This needs the phone app, connected to your hub. You can scan three things: the labels you print here, the barcode on a filament box, and
**NFC tags**, small stickers that a phone reads when you hold it against them. If a button named here is missing, update the app.

- **Put a spool in a printer:** open **Stock**, press **Install**, scan the spool, then the label of the slot.
- **Put a spool away:** open the spool, press **Move** and scan the shelf or dry box.
- **Take it out:** open the spool, press **Taken out** and say where it goes.
- **Add a new spool by its barcode:** open **Stock**, press **Add spools** and scan the barcode on the box. If the hub doesn't know it, take a **Photo of
  the label** or fill it in. The hub remembers the barcode, for every phone.

### Tags and codes you already have

Scan it on the tab **Scan**. On an iPhone, press **Tag** first (app version 0.33.0 or newer). If the hub doesn't know it, the app asks what it is on:

- **A spool**
- **A printer slot**
- **A shelf, bin or dry box**
- **A filament**, for a swatch or a box, for every roll of it

From then on a scan opens it. The hub goes by the tag's own number, so an empty tag works too. A Bambu Lab spool has a tag on each side. Once a
printer or a reader has linked the spool, either one finds it.

### Write a tag

Open the spool, or the place under **Stock**, **Places**. Press **NFC tag** and hold the tag against the phone. From then on any phone held against it
opens that page. What a printer reads from the same tag stays on it.

Buy NTAG213, NTAG215 or NTAG216 stickers: Android phones and iPhones both read and write those. MIFARE Classic cards work on Android only.

A tag on a place you deleted, or on a spool you deleted, can be linked to something else: scan it again.

## See what runs low

- In the list, the bar under **Left** changes color when 15 percent or less is left. Press the head of the column **Left**
  to sort by it.
- The hub also warns you when a spool in a printer runs low. Open **Settings**, **Printing**, and set
  the grams at **Say a loaded spool is low at**. It starts at 150 g. There is no warning while an unopened spool of the
  same filament is on your shelf.
- Spools on the shelf give no warning. Look through the list before you order.

## Empty spools

Put a used-up spool in the archive. It leaves the list but keeps its number and history.

1. Press the button with the dots in its row, then **Archive**. When spools are at zero and not in a printer, a button
   such as **Archive 3 empty** does them all.
2. To see them, press **Archive** above the list. **Put back** returns one to your stock.

An owner can let the hub do this: tick **Archive a spool by itself when this much or less is left** and set the grams.

**Delete** can't be undone and removes the spool's history. Use it only for a spool you added by mistake. Its number may be given to a new
spool later, so throw the old label away and write the tag anew.

If you buy refills without a reel, choose **Put a refill on this reel** instead. The spool is full again and its label
stays good.

## If something goes wrong

| What you see | What to do |
|---|---|
| No **Add spool** button | You may only look. An owner can give you the permission "Adjust stock and create purchase orders" on the People page. |
| "Engine unreachable" and "Spoolman server is not reachable" | Spoolman is not running. Wait a minute and press **Retry**. If it stays, restart the computer that runs the hub. |
| "The file needs a column named "material"." | The first line of your file must name the columns, and one must be `material`. |
| A line in the import says that a color "isn't a code like 1F9D55" | Put the color's name under `color_name` and only the code under `rgba`. |
| "The spool held 1000 g. Check the reel's weight." | The scale shows more than a full spool. Correct **Empty reel (g)**. |
| **Say where it is loaded** is missing | There is no printer in the farm yet, or the spool is in the archive. |
| A spool stays full after prints | Check that it is linked to the right slot, then look at the table of printers above. |
| "This tag is too small for the link." | Use an NTAG213 or a bigger one. |
| "That tag is on spool ... Use another tag for the place" | A tag can stand for one thing. Take another one. |
| "... a print's filament was not counted" | No spool was set in the slot when the print ended. Set one for the next print, and take the grams of this one off by hand. |

## Next

- [Make your first print](guide-first-print.md)
