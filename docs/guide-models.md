# Keep your models

At the end of this chapter your designs are in the hub with their photos, files and license, ready to print again.

A **model** in the hub is one design with all that belongs to it: photos, files, colors, license and, if you sell it, its price. A
**loose file** is a single file that isn't part of a model yet. Both are under **Library** > **Models**, each on its own tab.

| You want to | Use |
|---|---|
| Print a file once | A loose file. [Make your first print](guide-first-print.md) shows how. |
| Keep a design, print it again or sell it | A model |

To add and change models your account needs the right to edit them. Members, admins and owners have it. A viewer can only look.

## Add a model from your own files

1. Open **Library** > **Add model** and go to **Or add one by hand**.
2. Type a **Name**. It is the only field you must fill in.
3. Under **License**, choose **Own design** if you made it. If somebody else did, choose what their page says, or **Unknown**.
4. Drop your photos and files on the box at the right. A ZIP works too: the hub unpacks it.
5. Press **Create model**.

The model's page opens. If a file was left out, a message names it and says why.

The hub takes STL, 3MF, OBJ, STEP, G-code, Fusion 360 (`.f3d`) and OpenSCAD (`.scad`) files, and photos.

## Add a model from the web

1. Open **Library** > **Models** and press **Add by link**.
2. Paste the address of the model's page and press **Preview**.
3. Read what the hub found: the name, the designer, the license and the files. Choose a **Category** if you like.
4. Press **Import model**.

If the license forbids selling prints, a red box says so. You can still print the model for yourself: tick **Import anyway**.

What comes along depends on the site:

| Site | What the hub brings |
|---|---|
| Thingiverse | Everything, files too. The hub needs a free App Token first, in **Settings**, **Accounts and model sites**. |
| Creality Cloud | Details and photos. For the files it needs your account, in the same place. |
| Thangs, MyMiniFactory | Details and photos. You download the files yourself. |
| Cults3D | Details and photos, once an API key is in **Settings**, **Accounts and model sites**. You download the files yourself. |
| Printables, MakerWorld | Only the link and the name. These sites ask that only people read them, so the hub never does. |
| Another page, or a link straight to a file | What the page says about itself, and the model files it links to |

If the files didn't come, download them on the site. Then open the model in the hub, tab **Files**, and drop them there. For Printables and
MakerWorld, also set the designer and the license on the tab **License and credit**.

### Find models

**Library** > **Find models** has a tab for Thingiverse, Creality Cloud, MakerWorld and Printables.

- **Thingiverse and Creality Cloud:** type a word and press **Search**. At first you see only licenses that allow selling. Choose
  **Any license** or **Personal use only** to see others. Press a result to import it.
- **MakerWorld and Printables:** the search opens on the site itself, in a new tab. Paste the link of what you find below the search box.

### The browser add-on

The add-on puts a button **Add to hub** on model pages. It brings the name, designer and license, also from Printables and MakerWorld. After
you downloaded the files, **Send files** hands them to the hub.

It works in Firefox, Chrome and Edge. It isn't in the browsers' stores yet, so for now you need the file from whoever runs your hub.
**Admin** > **Devices**, **Browser add-on** says how to put it in, and **Make a key** there connects it to the hub.

## A model's page

Press a model to open its page.

![The top of a model's page, with its photos, its price and the stores it is in. The tabs are below](guide/models-page.jpg)

| Tab | What you do there |
|---|---|
| **Overview** | Read the description and the print settings |
| **Edit details** | Name, category, description, price and private notes |
| **Colors**, **Materials** | The colors you sell it in, and what one piece takes |
| **Print** | Slice it for your printers and print it |
| **Files** | Everything you can download, add or replace |
| **Photos** | Add photos and choose the main one, the **Hero** |
| **License and credit** | Whose design it is, and proof of what you may do with it |
| **History** | What was changed, when and by whom |

**3D view**, beside the photos, shows the model in the model library, if your hub has that app.

To find a model again, use the search box and the lists at the top of **Models**. **Live** means that it is on sale in a store. **Select** picks
several at once.

### A new version of a file

1. On the tab **Files**, press **Replace** beside the old file.
2. Choose the new one.

The new file takes the old one's place, and the old one is gone. If a printer used the old file, it prints the new one from now on. That is
why a sliced file can only be replaced by a sliced file.

If you drop the new file on the tab instead, you keep both. The second gets a number, such as `part (2).stl`.

To keep every version, use a project: **Farm** > **Projects** keeps each one you send from OrcaSlicer.

## Slice and print a model

Slicing turns the model into the moves of one printer. The hub does it for each printer once and remembers the result.

### Once: tell the hub about your printer

1. Open **Print** > **Slicing**, tab **Printer profiles**.
2. Under **Printers your print farm reports**, press **Set up** and your printer's name. If it isn't there, press **Add printer**.
3. Choose the slicer and press **Next**. Then find your printer in the list and press it.
4. Check the nozzles, and what each usually has loaded. Press **Next**.
5. Check the **Name** and, on a Bambu Lab printer, **Build plate always fitted**. Press **Save**.

### Each time

1. Open the model, tab **Print**.
2. In your printer's box, press **Slice**. **More options** has the walls, the infill, the supports and how many copies fit on the plate.
3. Look at the picture, the time, the grams and any warning.
4. If it looks right, press **Approve**. If it doesn't, press **Discard**.
5. Check that the printer's plate is empty. Then press **Print**, set **How many** and press **Send to** your printer.

The job goes ahead of the ones that wait for that printer. Tick **The bed on** your printer **is clear: start now** only when you looked at it.

**A file you sliced yourself:** press **Upload sliced file...** in the printer's box. The printer then keeps that file until you choose another.

### The Slicing page

**Print** > **Slicing** shows this for all your models at once:

- **Review:** slices that wait for your look. **Approve** or **Discard** them one by one, or tick several.
- **All models:** every model on every printer. **Out of date** means that the files, the colors or the printer changed since. Slice it again.
- **Problems:** what failed, with the reason.
- **Settings:** how slicers on your computer send to this hub. See [Slicers, maker apps and lasers](guide-slicers.md).

![Slices that wait for review, each with its picture, time and grams](guide/models-review.jpg)

## Models you can adjust

Some designs come as an OpenSCAD file, which ends in `.scad`. It is a recipe with sizes and texts you can change: a box as long as your
drawer, or a sign with your name.

1. Add the `.scad` file to a model, like any other file. Its type on the tab **Files** is **Adjustable**.
2. Press **Adjust** beside it.
3. Change the sizes, texts and choices. The model beside them is made again a moment later.
4. Type a name for the new file, or leave it empty.
5. Press **Save as a new STL**.

The STL is in the model's files, and the script stays as it was. **Back to the script's values** undoes your changes. If a script uses
other scripts, add those to the same model.

If you sell such a model, choose under **Customer's text on an order goes into** which text takes the buyer's words. The order then offers
**Make it** with those words filled in.

## Loose files

**Upload files** on **Library** > **Models** puts files on the tab **Loose files**. There you can:

- slice a model or queue a sliced file
- press the dots beside a file for **Notes, tags and folder** and **Print on several printers**
- use a new file for jobs that already wait: the dots, **Use it for waiting jobs**. After an upload the page offers this by itself when an
  older version is in the queue.

**Turn loose files into a model:** tick them and press **Make it a model**. For several, the button says **Make one model from** and how many.
The license is **Unknown** until you set it, and until then the hub won't put the model in a store.

## Where the files are, and how to get rid of them

A model's files are in the hub's own library, on the computer that runs the hub. The farm gets a copy of what it prints. Loose files are in the
farm's library; when you make a model of one, the hub takes a copy. A backup holds the models' files when **Model files** is on: see
[What a backup holds](guide-backups.md#what-a-backup-holds).

- **Archive**, on the model's page, hides a model and keeps everything. **Restore from archive** brings it back.
- **Delete permanently...** lists what goes, the files in the farm included, and asks for the model's code. It can't be undone. It needs a right that
  members don't have. A model that is on sale, or that was ever ordered, can't be deleted.
- **Delete** beside a file on the tab **Files** removes that one file everywhere. This can't be undone either.

## If something goes wrong

| What you see | What to do |
|---|---|
| "you don't have permission to add and edit models ..." | Ask an owner to change your role on **People**. |
| "That ... link is not a model page; open the model and copy its link" | You copied a search or a profile. Open the model itself. |
| "Thingiverse only works with an App Token" | Make one as the page says, and save it in **Settings**, **Accounts and model sites**. |
| "Imported ...", but the tab **Files** is empty | The site gives files only to a signed-in person. Download them and drop them there. |
| "... was left out: ... is not a kind of file the hub uses" | Export the model as STL or 3MF, then add that. |
| "No printer is set up here yet." | [Tell the hub about your printer](#once-tell-the-hub-about-your-printer). |
| **Print** is missing in the printer's box | Nothing is approved for that printer yet. Slice and approve it, or upload a sliced file. |
| "Slicer offline" on **Printer profiles** | Wait a minute and open the page again. If it stays, tell whoever runs the hub. |
| "This hub can't make adjustable models yet." | The part that makes them isn't running. Update OpenPrintHQ, then open it again. |
| **Upload files** refuses a `.bgcode` file | Press **Upload files** on the tab **Loose files** instead. That one takes it. |

## Next

- [Slicers, maker apps and lasers](guide-slicers.md): slice on your own computer, or in the browser.
- [Add your filament](guide-filament.md), so a model knows what it costs.
- [Sell what you print](guide-shop.md): connect a store and put a model on sale.
