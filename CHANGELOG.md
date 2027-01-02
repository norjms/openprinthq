# Changelog

Notable changes to OpenPrintHQ. Versions follow the tags of this repository.

## Unreleased: first public release

- **Your own colors**: pick an accent and a background color under Settings, Just for you, Appearance, from eight each or any color you
  like. Every page of the hub, the farm and Laser takes them at once, on each device you sign in on. Words stay readable with any color: one
  that would be too dark or too light is adjusted, and the page says so. A farm without the hub has the same choice in its own settings.
  Nothing changes for anyone who doesn't choose.
- A farm on its own: Revert under Appearance goes back to what was saved. Before, it kept what you had just tried.
- **A "filament is running low" alert can be dealt with right there**: add the same filament to the shopping list, archive the roll when it is
  used up (it asks first, and the archive can put it back), or dismiss it for good, for that roll only. Settings, Printing lists those rolls
  and turns their alerts on again. In the hub, the farm's pages and the phone app, also one that isn't updated. Before, it could only be dismissed.
- **Everyone on a hub can connect their own phone**, whatever their role. Before, it took the right to create API keys. The phone does
  what its person may do, on the printers picked for them, and stops when they leave. Devices shows each person their own phones, and
  shows owners and admins whose each one is.
- **Any loaded spool can print any filament**, when you pick it yourself: in the app's Send to hub and on Map filament. PLA for a PA11-CF
  plate is fine, and so is a spool the printer calls by another name. You are told, and nothing is refused or held: the file says how hot
  and how fast it prints. The pick stays with the job through a release, a retry and a reprint. Before, only the same material could be picked.
- Adding a printer profile with a name that is taken says so. Before, it only failed.
- PrusaSlicer and Creality Print in the browser are marked Experimental until somebody has used them with real machines, as the Windows
  programs are.
- Sublimation isn't offered under Crafts any more, because it has no tools yet. A hub that has it on keeps it until it is turned off.
- Slicing, Settings shows each printer's own address for other slicers, for a plate that has to go to one printer.
- openprinthq.com says that Falcon Design Space works for crystal projects only, as the hub does.
- **A plate, an alert or an alarm is cleared with a click where you see it.** Press "Needs the plate cleared", an error or an alert, on any
  page, and a small box clears it: cameras, the timeline, alarms, the bell, the queue and the phone apps, as the printer cards already
  did. Cleared in one place, its alert closes everywhere. An Apple TV now says which plate to clear, where it said "ready".
- **Release all looks before it releases**, as Release does. A job that no printer can take, or that would start on a plate nobody marked
  as cleared, stays held with the reason under it. Before, all of them went out.
- **Release in the phone app asks the same questions** as the hub's. The hub checks them too, so an app that isn't updated yet can't start a
  job on a plate nobody marked as cleared: it says why, and the job stays held.
- Orders: an item made for each buyer can be given its own file when the buyer typed nothing. Before, the button was missing and the order
  couldn't print.
- Orders, Make it: the customer's piece is left out when the product is sliced. Before, it could end up in the file that every buyer gets.
- `.bgcode` and `.g` files are taken by Upload files on Models and as an order's own file, as Loose files takes them.
- Pages that said more than they do say what they do: printer groups, print reports, instant quotes, the browser add-on, Graphic Art and the
  message broker. The farm's own alert card is called Print events to other services, so that it isn't taken for the one on Connections.
- The iPhone and iPad app is in the App Store: Get the app, the guide and openprinthq.com lead to it.
- The guide and openprinthq.com say what the installer is free for: your own hub, and helping a friend with theirs. Paid setup and
  hosting for others aren't included; for those, the hub and the farm can be installed by hand.
- **An owner you add can change the installation too**: its settings, updates and backups. Before, only whoever installed the hub could.
  People says so where the role is picked, it ends at once when the role does, and nobody can change the first owner's role or remove them.
- Any owner can turn off two-factor sign-in for someone who lost their phone and recovery codes. Before, only the first owner could.
- Installing by hand brings the hub's slicer too: `compose.example.yml` starts it, and the page says how. An existing `compose.yml` stays
  as it is; copy the `slicer` service and its three settings over to get slicing.
- A farm installed by hand can follow the hub's People page: `OPHQ_TEAM_MODE=1` in its `.env`, which new ones have. Before, the setting had
  no effect there, and everybody who could sign in to the farm could do everything in it.
- Shopify and Etsy are a preview: they were only tried with pretend shops so far. Connections, the product page and the guide say so.
- Add a printer marks the brands nobody has tried on a real printer "not tested yet". Tried are Bambu Lab, a Prusa MK4S and a
  Snapmaker U1. The guide has the list, and the apps show it when a printer is added.
- **One Settings page.** The hub's settings, the farm's settings and the ones that were a tab of Farm overview are together under Admin,
  Settings, in groups by what you want to do, with a box to find one. Everyone sees what they may change, as before. Old addresses and
  bookmarks open the right place. A farm without the hub keeps its own page.
- **One logo**, under Settings, Shop and orders: the phone app, the print reports and the farm's license page all show it. Before, the
  license page had its own, and reports had none. A hub without a logo takes over the one that was saved for the farm.
- The PDF of a print report holds the report alone, with headings in dark ink and the jobs from the first page on. Before, the hub's top bar
  was on it, some headings were too pale to read, and a long list left most of the first page empty. The printed filament list is alone on
  its paper too.
- Browser extension keys are gone from Settings. The Download Capture add-on and the tag writer take a farm key now: Submit for the
  add-on, Control for the tag writer. A key you made before keeps working, and is listed with your farm keys, where you can revoke it.
- Other ways to get alerts marks the farm's own link to the hub as This hub again, without a Delete button.
- Text size, solid cards and the aids for reading are each person's own now and count on every page. Before, they were the farm's, for
  everybody, and the text size did nothing.
- A print you start again on the printer's own screen is followed like any other: the last one's plate check and alert close, and its
  filament is taken off the spools in the slots it prints from.
- New alert: a print feeds from a slot without a spool. Set the spool before the print ends and its filament is counted.
- An alarm closes in the hub when the printer no longer reports it. Before, it stayed open until somebody dismissed it.
- A print started on a Prusa itself, or sent from PrusaSlicer, is counted: the farm reads the file on the printer when it is over.
- **Two-factor sign-in.** Each person can turn it on for their own login, in the menu under their initials. After the password they then type
  a code from an authenticator app, and ten recovery codes get them back in without the phone. People, Whole hub, shows who has it on, and an
  owner can turn it off for someone. Off until you turn it on. Needs the sign-in that comes with this version's installer.
- Cameras: one you add to a printer without its own is used for the photo at the end of a print, the plate check, timelapses, failure
  detection and the Discord bot. Before, only its live picture worked. The box Cameras says which camera of a printer they use.
- Cameras: "Save a still frame" saves the camera you are looking at. Before, it asked for the printer's own, whichever was shown.
- Cameras: a Bambu Lab printer whose video hangs still gives a picture to the camera wall. A webcam set up on an OctoPrint or Klipper
  printer later is found for photos and plate checks too.
- Guide: See your printers with a camera.
- Guide: Run the print queue and look back. Keep your models. Slicers, maker apps and lasers. Sell what you print. Add your filament says how to scan and
  write tags, dry a spool and use the external one.
- Guide: Use the phone and TV apps, and Connect other services.
- Guide: Slicers, maker apps and lasers says how the desktop app's sync matches a project's colors to what a printer has loaded.
- Guide: Slicers says how the desktop app keeps itself up to date, from its version 0.1.6 on.
- Slice, on the farm's files: it works for Prusa, Voron and Snapmaker printers. Before, every slice for them was refused, and most single
  models for a Bambu Lab printer failed on the wrong build plate. The window asks which plate is on a Bambu Lab printer, and OBJ files work.
- Slice knows the Prusa MINI, XL and CORE One L, the Voron 0.1, 0.2, Trident and Switchwire, and the Snapmaker J1 and Artisan. For a printer it
  can't slice for it says why, and what to do.
- A slice that fails says what is wrong and what to change, with the slicer's own line under it.
- A new hub can slice. The hub's slicer service is part of the farm's slicing image and the installer sets it up, so the Slicing page,
  a model's Slice button and instant quotes work from the start. A team can still connect one of its own.
- Slicing: without a slicer service the page takes your printers all the same, for files you sliced elsewhere, and a model's Print tab sends them.
- **Looking after printers.** A maintenance task you skip stays away until its interval is up again; before, it was back within the hour.
  A new hub gets each printer's tasks by itself. Hours count every print the farm has seen, not only the queue's. The guide has a chapter
  on maintenance, firmware, power and sensors.
- A sensor that goes past its limit is an alert in the hub, and reaches the phones and channels you picked. Before, its notification went nowhere.
- Turn off on a printer's plug says so when a print is on it or the nozzle is hot, and the farm refuses it until you say yes to that.
- Switching off the plug of a Klipper, Prusa or other printer that isn't a Bambu Lab works. Before, the plug went off and the page said there was an error.
- Settings, Updates leads to the installer's page for system updates and the restart.
- A phone connected with View only sees a spool, the storage places and what a label opens, instead of a refusal, and can change none of it.
- An Apple TV that is disconnected on the TV itself is gone from Devices too, and one missed answer no longer uses up its code.
  README and Devices no longer promise an Android TV app or a wall page for a browser: there is an Apple TV app.
- **Help, licenses and keys.** The API reference opens without the internet. The account menu leads to the license and the
  source of the version that runs, and Help to support by email and the privacy policy. Farm settings no longer hands
  out engine keys that worked nowhere: integration keys do that job, and old ones can still be revoked there. The rest
  of the British spelling is gone, and a check keeps it out.
- **Other services and settings say what is so.** The addresses for Home Assistant, Homepage and Prometheus in Farm settings
  were missing the farm's path, so none of them answered. A switch in Settings goes back when its change was refused.
  Saving a paused connection no longer tests it and calls it broken. Sync health names its background jobs in plain words
  and shows only the buttons this hub can use. Texts about teams, themes and features that do not exist are gone.
- Farm settings, Sensors, Connections: saving Home Assistant or the MQTT broker also tries it, and says when it does not answer, such as for a
  wrong password. Before, it only said "saved".
- Sync health: a job that failed says why in a sentence. The program's own words are under Details.
- Signing in works behind your own reverse proxy with a certificate of its own, too. Before, the hub answered with an error page there.
- A P3C's page shows its AMS-B with all seven slots, its humidity and a pencil on each. Before, it only showed the fitted hotends. Load is
  gray for a slot the printer can't pull filament from by itself: an AMS-B, or an external spool on an H3C or P3C. The phone app offers no
  load there either.
- Labels: with more than 300 ticked spools you get one file for each 300. Before, the rest was left out without a word.
- Label printers: Brother's 38 x 90 mm labels print. Before, that size always failed. Settings no longer says that the phone app adds label
  printers: it prints on the ones you add in the hub.
- A UPC barcode learned on an Android phone is known on an iPhone too, and the other way round.
- Filament: a spool you link to another slot leaves the one it was in, and keeps the storage location it came from. The list says "Kept in"
  beside a loaded one.
- The P3C's seven slots can be chosen for a spool, and the H3C's and P3C's slots have their names everywhere: AMS 3H slot 5, AMS-B slot 2,
  External H8. On an H2C with two AMS units the second one is called what its screen calls it, AMS C.
- A printer's page, Filament: the pencil is on the external spools too, so you can say what is on them and then load it. Drying starts on what
  suits the filament, stops at what the unit can do (65 °C, an AMS HT 85 °C), and says where automatic drying is turned on.
- Filament: emptying a spool's maker or price takes it off, and a CSV file brings the day a spool was dried along. When only some of several
  new spools could be added it says how many, and an error says what was wrong instead of "[object Object]".
- Filament: a print that ends while Spoolman is away is taken off its spool once it is back. The page says which prints aren't counted: those
  started on a Prusa itself.
- A tag or code of your own on a spool you deleted can be linked again. The next spool with that number starts as a new one.
- Reports, Filament no longer says that weighing a spool changes the prints made from it: it never did.
- Inventory, Filament: "Open Spoolman" is there only when Spoolman has an address your browser can open.
- Stores: missed WooCommerce orders are found on a store in any time zone. The first check of a store takes in its open orders and the last 14
  days, not every order it ever had, and orders that were finished before the hub came take no parts from your stock.
- Stores: connect another store in place of the first, such as the real one after a test store, and products are made there afresh with their
  photos. Before, the hub used the old store's numbers there. Open orders of a store that is gone can be marked shipped or canceled in the hub.
- Connections: the WooCommerce test says when its key may only read. The card says how to get orders at once, and has the WordPress add-on
  ready to download with your hub's address in it. Etsy categories are picked by name.
- A new hub hears from its farm by itself: a printer that reports an error, or goes offline while it prints, becomes an alert
  without anyone pressing "Set up connected apps". On a hub used only at home these messages never arrived before.
- Home and Farm overview: a hub without printers has a button that adds the first one.
- Slicing: where the hub has no slicer, the page says how to slice in the farm meanwhile.
- Installing by hand: `docs/install-by-hand.md` goes from an empty machine to a signed-in owner and a farm. A hub without a sign-in
  service says so instead of failing, and one that still has the example secret refuses setup. The compose files start as they are:
  secrets come from `.env`, and `farm/images.sh` writes the farm's images of the current version.
- Messages that sent people to "Settings, Connected services" name the page as it is: Admin, Connections.
- Alerts: a nightly backup that failed, or model files that were not copied, tell you by the phone app and by email. A failure at
  night is sent when quiet hours end, and the next good backup closes it.
- Alerts: a print sent from a slicer or started at the printer tells you how it ended, with a picture, and gets its plate check. Before, only
  jobs of the print queue did. The sound in the browser follows them too, and so does the alert for a printer that drops out in a print.
- Alerts: turning plate checks off no longer silences finished and failed prints.
- Alerts, What I get: what you turn off reaches you by email no more, also when you are on the hub's alert list.
- Alerts by email need a mail server: without one the page says so, and no mail counts as sent.
- Alerts, Send a test: email and your own phones are tried too, and each way says how it went.
- Alerts: quiet hours go by the hub's own time zone, which a new hub takes from your browser. They were in Chicago time.
- Farm settings, Other ways to get alerts: a channel gets exactly the kinds you ticked and can be changed later, Test says when it failed, and
  the link to the hub itself is named and can't be deleted by accident.
- Reports and Statistics: the success rate counts the prints that ended by themselves, and a canceled print is shown apart. The farm's pages, the
  hub's Reports and the phone app now say the same number.
- Reports in the farm: a custom period runs from the start of the first day to the end of the last by your own clock. It says how many prints have
  no filament weight, and which energy figures are a guess because the printer has no plug.
- Reports and Farm overview, History, say that they count the jobs of the print queue, not prints sent straight from a slicer.
- Statistics: reasons for failures are written out, and a print with several colors shows them all. What failed prints cost counts all of them.
- Timelapses: every print with a video is listed, not only those among the last 80.
- Projects: a part that could not be added, counted or taken off says why.
- Print queue: the next job waits until the plate is marked as cleared. The switch for it, "Wait for a cleared plate", is the first in Queue
  settings. It is on for a new installation; yours keeps what it had.
- Print queue: a job goes only to a printer its file was sliced for. Queueing or moving it to another one says why not, and a job already there waits.
- Print queue: the list is in the order the jobs start, and the ones that ended stand below with one button to clear them. Print puts a job first and
  says when it starts. Stop asks first. A job the farm held says why. Auto-assign gives a job only to a printer that can take it and says why the
  others stayed. The number in the sidebar counts the jobs that wait.
- A start, pause or stop the printer refused says so, with the printer's reason, on Klipper, Prusa and OctoPrint printers.
- A file with several plates is printed whole: Print on a model, orders, stock and quotes sent only one of its plates.
- Print on a model, with "The bed is clear: start now" ticked, marks the plate as cleared and goes ahead of the jobs that wait.
- Files: `.bgcode`, `.gco` and `.g` files can be queued. Print on several printers leaves out the ones the file doesn't fit, and says when one didn't take it.
- Farm overview: the forecast follows the queue's own order. A plate check says when the printer is set Ready, if starts are spread out.
- Farm settings, AI failure detection: Test and Save work, the address the Obico server needs has a field, and what goes wrong is shown.
- Connections for sensors: messages on your MQTT broker can mark a plate as cleared, when you allow it. The ejection panel is not offered for Prusa printers.
- Settings, Updates: the release trains are described for the people who choose one. A new hub is offered Beta versions until there is
  a first Stable one, so it is never left without updates.
- Settings, General: a link to the installer's settings, where backups, apps and the machine's own updates are.
- Filament, Locations: add the shelves, cabinets and dry boxes you keep spools in, one inside another if you like, and rename or delete them.
  Put one spool or several there from the list of spools. Remove, beside the printer slot a spool is in, asks which of them it goes to,
  and so do Unlink on the hub's own list of loaded spools and Taken out in the phone app. Print a label for each, and for every slot of a printer. Slots of printers you removed can be cleared.
- A spool in a Snapmaker U1 says which toolhead it is in. A tag on a location you deleted can be linked to something else.
- A tag or code of your own can stand for a place: a shelf, a dry box or a printer's slot. It goes by the tag's own number, so a blank MIFARE
  or NTAG tag works without writing on it. A tag on a spool is known as soon as a printer or reader linked it, on either side of the spool.
- Help starts with a user guide for people who are new to OpenPrintHQ: installing it, the first steps, adding a printer, filament and the first
  print, with pictures. Its first page lists the chapters that are still to come.
- Farm settings, Discord: a bot on Discord says what prints, waits and failed, and sends pictures from the printers' cameras. The page has the steps to make one.
- Settings, Sensors: a sensor can read an ESPHome device directly, without Home Assistant. Add the device under Connections.
- Farm, a printer's cameras: an ONVIF camera is added by its own address. The farm asks it for its streams and you pick one.
- Alerts: the phone app comes first in the settings. Email, ntfy, Telegram, Slack and Discord are "Other ways", and only those that are set up show.
- Orders: an item from an instant quote links to its quote, and no longer says "Unknown SKU".
- Home and Farm overview name a Bambu Lab printer's model as people know it, H3C instead of N10, and not twice when the printer is called that.
- The public demo answers everything the Devices page and a printer's settings ask for.
- The farm no longer has the old client app's side: local connectors, the hosting mode and their settings. OpenPrintHQ Link reaches printers
  on other networks.
- Print queue, Queue settings: "Prefer printers that fail least" sends a job that several free printers can take to one that finishes that
  material. The job says when this changed its printer. Off unless you turn it on.
- An adjustable model can take what a customer wrote on an order: say on the model's Adjust window which text it is. The order then offers
  "Make it" with the words filled in, says when they are too long or the font lacks a letter, and keeps the STL. Nothing is printed by itself.
- Models, Edit details: Finished stock counts the pieces you have on the shelf, per color. Give a lowest stock and the missing pieces go into the
  print queue as held jobs, which someone releases. A piece is counted when its plate passes the check.
- Printers, Firmware: "Up to date" only when the printer's version was compared with the newest one. A check that failed says so and why, and a
  printer nobody publishes a list for says that. A Bambu Lab P3C, a Snapmaker U1 with paxx12's firmware, a Prusa MK3 and OctoPrint are checked too.
- Laser Crafting shows what your xTool P2S, xTool F1 Ultra and eufyMake E1 are doing, with the E1's inks. The hub only reads them.
- Filament: Import reads the spools you export from 3D Filament Profiles (My Spools, Export, CSV), with their colors, weights, places and prices.
- Print queue: the hub's shorter list is gone; the farm's page is the one print queue.
- Models: an OpenSCAD file (`.scad`) can be adjusted on the model's Files tab. Change its sizes, texts and choices, see it in 3D, and save the
  result as an STL. OpenSCAD runs in a container of its own, with the BOSL2 and MCAD libraries.
- Reports: What sells shows the units ordered per model tag, category or color as a heat map over the days, weeks or months.
- Orders: Steps names what you do by hand before an order ships, such as checking the prints and packing. Each open order shows them to tick
  off, with who did it, and what is wrong with it. Shipping an order that isn't ready asks once more.
- The app on a large iPad can manage people, connections, devices, hub settings and sync health. It asks for your password on the hub's own
  sign-in page first, and the pages close again after 10 minutes. The app never sees the password.
- Farm pages: the menu has the right pictures beside its pages again, and a long file name in the queue stays in its column.
- Sending to the farm: PrusaSlicer can pick PrusaLink, the only choice it gives for Prusa printers, with the same address and key as before.
- Phone API: an app with a whole page of the hub, such as slice reviews or the model page on an iPad, can use that page's own calls. The farm's filaments
  and their print settings can be read and changed there too.
- Help: links to suggest an idea, report a problem, and see and vote on what others asked for, on the project's public page.
- Printers: a button that can't work right now, because the printer is offline or nothing prints, is gray and says why, instead of being
  gone. What you have no right to use stays hidden.
- Filament: a spool can go to the archive by itself when a weight you set, or less, is left. It is off until you turn it on, and a spool
  that is loaded in a printer stays.
- After a power cut: a printer that is back without its print keeps its alert, which names the print and offers to resume it where the printer
  can, or to print it again. It also works when the hub was off at the same time. Nothing resumes by itself.
- Inventory: the stock at which a part counts as low can be set on the page and for a new part.
- A quote's print files keep the letters of the buyer's file name, in any language.
- The app on a large iPad can look for printers on your network, add one, change what is kept about it, and keep printer groups.
- The app on a large iPad can ask the hub for the whole shop: reports, the shopping list, new orders, shipping, a line's own print
  file, the price calculator and what quotes are priced with.
- Prusa printers: the firmware list on the Printers page shows the version they run and links to the newest file, which goes in on
  a USB stick. A new queue setting takes closing the finished print on the printer's screen as clearing the plate.
- Farm settings, Sensors: doors, temperatures and dry boxes on printers and in places, from Home Assistant or a topic on your
  MQTT broker. An alert can notify you and hold a printer's jobs until it is over.
- Farm settings, System: the machine's processor, temperature, memory, disk and network speed.
- Orders: Other SKUs says what a store's SKU stands for when it isn't one of yours: a second name for a product, or a set of
  several. Orders that are open already are read again.
- Orders: what a buyer picked or typed (an engraving, a name, an Etsy personalization) stands under the item. A product can be
  marked as made for each buyer: its orders wait until you give them a print file of their own.
- Orders: New order makes one that is in no store, with several items. Without WooCommerce, Create order on a model's page does too.
- Orders: the ordered color goes to the printer with the job, also when the file was sliced in another one. The job waits for a
  printer that has it loaded, as close as Filament matching asks for.
- Print queue: Objects leaves some objects of a plate out of a waiting job, and Some of it prints only a part of a finished plate
  again, with what was skipped picked already. A Klipper printer never starts on an object that is left out; a Bambu Lab
  printer still prints its first layer.
- Print queue: under Settings the farm can put jobs with the filaments of the last print first, and leave a file on a Bambu Lab
  printer while the next job is another copy of it. Klipper printers get the same file only once by themselves.
- Bed ejection: the farm ejects by itself after a print, also with no page open. A profile holds the steps, which move up and down in
  a list, how cool the bed has to be, how many parts in a row, and an address to call before and after it for a door or a conveyor.
  A macro kept on a printer's page before no longer runs by itself: the page offers to make a profile of it.
- Plate check: a printer's page keeps pictures of the empty plate and of plates that are not ready, tells what the camera sees now,
  and lets you mark the parts of the picture that don't count, on one printer or on all of its model. A printer with an added
  camera can be looked at through both.
- Printers: Tiles on the Printers page chooses what your own tiles show, which buttons they have and in which order. On a phone two
  tiles stand side by side, or one if you pick that.
- Printers: Several printers loads or unloads filament, or sends a command or macro, on every printer you pick. Printers that are
  off or printing can't be picked, and it asks before anything moves.
- Printers: a printer's settings have a note for the next person, the nozzles fitted in it and the hours it has printed in all,
  also those from before it joined the farm. The two hotends of an H2D were named the wrong way round; both say Left and Right now.
- Add a printer: one scan looks for Bambu Lab, Klipper, PrusaLink, OctoPrint, Duet, Snapmaker and FlashForge printers together and
  says what it found of each. A printer can be added by a name your router knows instead of its address.
- Cameras: every camera on the Cameras page has a progress bar, and a click opens it over the whole window. There, and in the
  farm's camera tab, you can zoom in with the wheel or two fingers, a double-click leaves, and a line under the picture says what
  the printer is doing.
- Farm settings: choose when the photo at the end of a print is taken: with the print in view, at the last layer, or some seconds
  after the end.
- Settings: take pages you don't use out of your sidebar.
- Reports: Finished prints lists each print with its grams per filament. Tags can be put on prints, and the report adds them up.
- Reports: filament by color, and what commercial licenses cost beside what their models earn. A license takes a price on the Licenses page.
- Quotes: a price calculator for any model file, without offering it to a customer.
- Alerts: a printer's door that stands open while ABS, ASA, PC or nylon prints. After how many minutes and for which filaments is set
  under Farm overview, Settings. Printers without a door sensor never say it.
- Farm settings: other electricity prices at times of the day, and hours in which no job starts. A printer's plug can be left out of the
  print costs.
- Settings: a sound in the browser when a print is done, for the people who turn it on.
- Help: the question mark at the top opens the guides, with search, in the hub itself. They are the ones for the version you run and
  open without the internet.
- The bell and the Alerts badge are red only when an open alert is urgent, and yellow while there are only warnings. The farm's bell
  counts the open alerts too.
- Messages show at the top of the page and never cover a button. Lists to choose from show more at once.
- The farm timeline runs down the page on a phone, with the printers side by side.
- Alerts: "Filament running low in a printer" names the printer and the slot, and "Not enough filament for the queue" says how much
  the waiting jobs need and how much there is. A spool is not low while a sealed roll of the same filament is on the shelf. The
  weight that counts as low is set under Farm, Settings (150 g).
- Shopping list: it counts what waits in the print queue. "Add to shopping list" on an alert wrote the filament down where the
  list never looked; it is on the list now, with who asked for it, until someone takes it off.
- Spools: a roll that was never used, weighed or loaded is sealed. Scanning its label can mark it as opened.
- Scanning: the hub can learn QR codes and NFC tags you already have, on a swatch or on a spool.
- Labels: any size from 12 to 210 mm as a PDF with one label on each page or as a 300 DPI picture, and the address in their QR
  codes can be chosen.
- Files: a table that sorts by printer, time, filament, size, times printed and date, or pictures. Files can carry a note, a link and
  tags, several at once, and be found by folder and tag. The plate preview fills the window. After a newer version of a file is
  uploaded, the page offers to print it in place of the old one in every waiting job.
- Files: files inside folders were never listed, and the hub forgot where such a file came from.
- Filament: the spools are a table with search, filters and sorting. Pick several to change, archive or delete them together, or to
  print their labels. A spool can be weighed with its reel on, marked as dried, and filled again with a refill; its label stays good.
- Filament, Labels: a window with the label sizes, any size of your own, a picture or a PDF, a preview, and the address the code leads
  to. A sealed roll is marked, and can be said to be open.
- Filament: spools come from and go to a CSV file, and the list prints on paper for counting. A new spool can be looked up in the open
  SpoolmanDB list. The archive can be opened, and a spool put back in stock.
- Filament, Prices: one price for each maker and material, for all its spools and the next one. Filament, Same material: which materials
  count as another when a job looks for its filament, and the pairs people chose on a job.
- Print queue: a waiting job says the farm's own reason, such as the nozzle it needs. The hub took every reason with the word "filament" in
  it for a filament problem and sent an alert to map one. How a person sorts a table can be kept with their other choices.
- Print queue: each job shows its filament by name and color, how long it takes, how much it weighs, and why it waits, such as a
  nozzle of the wrong size, in words. Click a column to sort, and Shift and click to add a second one; the hub remembers it for you.
  Jobs can carry a note, be edited (Save and release in one go for held ones), copied, and put together under a name. The job's name
  opens its file.
- Print queue: drag a job onto another printer, or pick it in the list. When its file was sliced for another model, the farm takes the
  file made for that printer. If it knows none it asks once, and remembers.
- Quotes: removing a color or a material asks first.
- Phone app: a waiting job can be given to another printer. One it was not sliced for, or whose nozzle doesn't fit, says so, and the
  job stays where it was. The hub part is here; the app's part follows.
- Phone app: an order says how far each of its items has printed, and a camera picture can be asked for smaller, so a wall of cameras
  keeps moving on mobile data.
- Alerts: a print that pauses is an alert now, whoever or whatever paused it. "Print paused" was in the list of alerts but was
  never sent, because the farm's queue doesn't say it. An alert about a printer only goes to people who have that printer.
- iPhone: how the prints are going, on the lock screen and in the Dynamic Island, also while the app is closed, sealed like every
  notification. Apple TV: the number of open alerts on the app's icon. Both need a push relay of version 0.2.0 or newer
  (docs/push.md); the app's part follows.
- Phone app: Pause, Resume and Stop on a notification about a running print, for people who may control that printer. A button only
  ever acts on the print it was shown for (docs/push.md, Answering a notification).
- Phone app: printing has one page for everything: the plates, how many, which printer and when it could start, and the loaded spool
  each filament prints from. An earlier print can be printed again from it, and a product's new slice can be looked at and approved
  on the phone. The hub part is here; the app shows it from 0.21.0.
- Phone app: a model found on Thingiverse, or a link to a model file, goes straight into the library with its designer, license and
  pictures, ready to slice. No draft product is made of it. The hub also says when a model is there already, and reads the designer
  and license a 3MF carries when it is added from a phone.
- Phone app: a model or a sliced file can be saved to the phone or shared from there.
- Models: the hub doesn't read Printables or MakerWorld anymore, because those sites' terms ask that only people do. Find models opens
  their own search, a pasted link adds the model's address and name, and the browser add-on brings the designer, the license and your
  download. The weekly license check leaves both out. Models you already have keep everything. The MakerWorld sign-in is gone from
  Settings; a saved one can be removed there.
- Security: the hub's and the farm's pages are built with SvelteKit 3 and Vite 8, which closes the known flaws of the versions before
  (CVE-2026-128120 among them). Nothing looks or works differently.
- Security: the hub, Laser, the farm's router, the web server, the store's database, Spoolman and the directory of people are built
  again with the system's newest updates, and the web server with chi 5.5.0.
- Phone app: a spool or shelf label read with an Android phone's camera opens the app by itself, on every hub (app 0.17.1).
  Without the app the phone stays on the label's page. Where the old Artisan Hub app is still installed, the pages open
  OpenPrintHQ and not that one.
- Phone app: a file added from the phone can keep the page of the model it was downloaded from, as its link in the library.
- Cameras: Edit camera no longer says a password is saved when the camera only has a user name.
- Cameras: the live view is go2rtc's own web player now, in place of one of our own. It tries a direct connection and the farm's
  HTTPS address at once, so video starts sooner where only the second one works, and it rests while its tab is out of view.
- Cameras: go2rtc keeps an added RTSP camera's connection open all the time, one for everyone, and opens it again when the camera
  comes back.
- Phone app: the download page always hands out the newest Android app, also behind a cache like Cloudflare's, and says how the
  iPhone app is installed now (TestFlight).
- Phone app: the Android app can show the printers' progress on the lock screen and in a widget. The hub tells a phone that asked for
  it when a print starts, pauses, goes on or ends, sealed like every notification (docs/push.md, The live print status).
- Printers: the tile of a printer whose only camera is an added one shows that camera. It asked the print engine, which doesn't know
  it, and stayed empty. Every camera's last picture now shows at once and stays until a new one arrives, also while the hub starts.
- Cameras: an added camera plays as live video where the browser can't reach the farm's video port directly. The direct try used to
  hold on to the video, so the page stayed on a still picture. A camera that drops out comes back on an open page by itself.
- Cameras: the live video of an added camera like the Wyze v4 plays in Safari and in the desktop app on a Mac, where it used to stop
  at the first pictures.
- Cameras: an added RTSP camera gets one connection from the hub, shared by every page that shows it and kept open between
  pictures. It used to get a new sign-in for each picture, beside the live view's own, which a small camera may not take.
- Cameras: an added RTSP camera that sends nothing unless its sound is asked for too, like the Wyze v4, shows its picture.
- Cameras: adding or editing a camera has boxes for its user name and password. Type them as they are, whatever characters they
  have; no more `%40` for an `@`. An address pasted with a plain password in it works too, and one written the old way still does.
  Editing a camera's label or address keeps the saved user name and password.
- Printers: an alert that stops prints for nothing can clear by itself. In a printer's Settings you tick the ones it may clear, such
  as a broken toolhead camera or a build plate it doesn't recognize; the status label offers it too when one shows. When that alert
  pauses a print in its first 20 minutes, OpenPrintHQ clears it and the print goes on, at most three times in a print. If anything
  else is wrong the print stays paused. Alerts about heat, doors, motion, the nozzle, the first layer or filament always wait for a person.
  The printer's page says what was cleared, or why it was left.
- Printers: "Alerts that clear by themselves" also has an alert that stops no print, "Nozzle Camera is malfunctioning" on a Bambu Lab
  printer with a nozzle camera. Once ticked it leaves the list the moment it comes: no banner, no notification, and nothing is sent to
  the printer. It shows after all when the print stands still and the printer gives no other reason. Every other alert shows as before.
- Desktop app: a job takes what the slicer asks when it sends a print: timelapse, bed leveling, flow dynamics and nozzle offset
  calibration, the place in an H2C's rack for each filament, and one spool for several filaments. On a printer with several
  toolheads, like the Snapmaker U1, each filament goes to the toolhead that was picked for it. A reprint keeps all of it.
- Filament: a printer with a Filament Track Switch prints from its AMS units only. Its external spool is no longer picked, offered
  or counted as loaded: the printer refuses it while the switch is connected, yet goes on reporting the filament last set there.
- Print queue: a completed job has Reprint, and Another printer. It is matched to the spools and nozzles its printer has now, and
  what stops it, a changed file or a plate that may not be clear is asked about before it is queued.
- Printers: on a printer's page, the top row of an AMS (its name, humidity and the Dry button) stays in sight while its spools
  are. The upper edge of the scrolling column used to cut through it. A print that was stopped no longer reads "Print finished".
- Print queue: a failed job says why it failed, and Requeue prints it again on its printer. Another printer shows which of the
  others can take the file, and why one can't. When the printer's plate isn't marked clear it asks about that first. A job of a
  model in the hub can be sliced again for a printer of another kind.
- Print queue: the number beside it in the sidebar is the number of jobs in the list. It was read once when the app opened; it
  and the list now refresh by themselves.
- Printers: clearing the error of a paused print asks whether the print should go on too. A Bambu Lab printer has its own step
  for each error, and that is the one it gets: a failed filament feed is tried again, a wrong plate is ignored. Cleared or not, the
  printer's page and its status menu keep saying why it is paused.
- Printers: a printer's own page is titled by its make and model, with the status label right after it. The name is in the picker
  below, and the line above the title that said both once more is gone.
- Desktop app: Print now checks the printer's nozzles, a nozzle rack's too. A plate sliced for a size or flow type the printer
  doesn't hold is refused with the reason, where the printer used to take it and never start.
- Printers: the status label on a printer's own page opens the same menu as on the lists, with what is wrong and the steps that
  fix or clear it. Every alert there can be cleared, whatever the printer's brand.
- Printers: a printer never shows Error without saying why. When a Bambu Lab printer ends a print and gives no reason, an alert
  says so, with the code it shows and what to try. A print that a printer took and has not started after 90 seconds is an alert
  too, with a way to the print queue. A cleared alert takes the red label with it.
- Filament: a filament that OrcaSlicer already has under its maker's name can be put on Bambu Lab printer screens without
  showing up twice in OpenPrintHQ for the desktop.
- Desktop app: a plate can be sent with the loaded spool each of its filaments prints from. The hub checks that every spool is
  loaded, is the filament's material and reaches its nozzle, and the print starts from those spools whatever their color.
- Printers: a status label opens a menu that clears or fixes that status right there, on the Models page, the farm's Overview
  and its Printers page: mark the plate clear, pass or fail a plate check, resume or cancel a print, clear alerts, look for a
  printer that is offline, put one back in service. Canceling a print asks first. The Models page reads the printers again
  every 20 seconds.
- Printers: a Bambu Lab printer is Ready in the hub as soon as its plate is marked clear. It reports its last print as
  finished until the next one, and the hub took that for a plate that still needs clearing.
- Farm: Clear alerts on a printer's page takes the alerts off the list even while the printer still reports them. A Bambu Lab
  printer accepts the clear and then repeats a standing warning, which brought it back within seconds. A cleared alert is
  shown again only when the printer stops reporting it for more than 5 minutes and then reports it once more.
- Filament: a Filaments tab keeps each filament with its print settings, once for every printer. A filament added there goes to
  the farm's Bambu Lab account for every kind of Bambu printer on the farm, so it can be picked on the printers' own screens
  after Refresh, and to OpenPrintHQ for the desktop as a system filament. Import reads the profiles, slicer files and data
  sheets that makers publish, or finds a filament in three open collections (`docs/farm.md`, Filaments).
- Desktop app: connecting a computer covers the hub's pages in the app too. The Hub tab needs no sign-in of its own, and
  nothing runs out until somebody disconnects the computer under Devices, which ends it at once. The key made when it was
  connected is all it needs, through updates of the app and the hub and through a new password. It has no end date any more.
- The pages for connecting a computer, an invitation and the first setup show the OpenPrintHQ mark, as the hub does.
- Maintenance: a plan that is off is no longer marked due, in the hub, the phone app and the Watchtower feed. Nothing opens a
  task for such a plan, so its due mark could not be cleared. The phone app lists only the plans that are on.
- Desktop app: the hub's side of OpenPrintHQ for the desktop, a slicer of its own that sends its plates to the hub's queue
  (`docs/desktop-app.md`). Devices > Desktop app makes setup codes and lists the connected computers. Whoever connects one
  signs in as themselves in their own browser, and the app opens and saves projects on the hub with their versions.
- Farm: a Bambu P1P, P1S or P2S that gives its model as a code (C11, C12, N7) is shown as what it is, and sliced with its own
  profile. The first two were taken for an X1C and an X1.
- Security: PostgreSQL, the store's MariaDB, Spoolman and LLDAP now come from images of our own (`outside/`): their makers' images at the
  same versions, with the system's updates and a start helper compiled with the current Go. Their makers had not built theirs again
  since the critical flaws in those were fixed.
- Farm: the control-plane stays up when PostgreSQL restarts, for example during an update. It used to stop and be started again.
- Phone app: running the farm. The app can set temperatures, speed and fans, skip one object of a running print, load and
  unload the AMS, start and stop drying and set automatic drying, switch a printer's plug, move, home, extrude and
  calibrate, order the queue and release held jobs, queue a project's plates, sort the library into collections and
  remove files, play timelapses, show print history and statistics, and close several alerts, alarms or maintenance tasks
  at once (`docs/mobile-api.md`, Running the farm). Nothing moves, loads, homes or calibrates while a print is on the
  printer, and what would end a print asks first.
- Phone app: the library and slicing. The app can put an STL or 3MF file in the library, slice it for one of the farm's
  printers with the filament that printer has loaded, and add the result to its queue. The hub works out the choices
  (`docs/mobile-api.md`, Library and slicing), and slicing by itself never queues anything.
- Farm: the Slice dialog no longer starts on your own OrcaSlicer printer when that one is for another nozzle than the
  printer reports. It sliced for a 0.4 nozzle on a printer with a 0.8 one.
- Find models: the license menu has "Any license" and "Personal use only" on all four sites, beside the licenses that
  allow selling, which stay the default. A result that can't be sold says "Personal use" on its picture, and the choice
  stays when you change sites. `GET /api/sources/search` takes `licenses=any` and `licenses=personal`, and
  `sellable=false` for the phone app now answers every license on every site, not only on MakerWorld. The store push
  still waits for a commercial license.
- Shopping list: it says what to buy and where to buy it, in two columns. The filament is the one linked to the color, or
  else the closest color of the same kind: plain PLA no longer gets Aero, Silk or Sparkle. With nothing close it says so.
  In the CSV, `product` is new and `supplier` is the shop for filament too.
- Security: the farm's control-plane believes who somebody is only when the proxy's secret, `OPHQ_GATEWAY_SECRET`, comes
  with the request. Without that setting it used to believe anyone, and now nobody can sign in through the proxy until it
  is set. The installer always sets it.
- Security: the address the engine fetches a remote printer's camera frames from no longer holds that secret. It holds a
  pass for that one printer's frames, and addresses made before are replaced when the printer's connector connects. The
  control-plane's log no longer keeps what follows the `?` of an address.
- Security: alerts (ntfy and Slack), the use read from Klipper printers and links from a product search can no longer be
  pointed at the hub's own machine, its database and other containers, or a cloud's metadata address. One's own ntfy
  server and printers at home work as before. A Slack address must be public.
- Security: `POST /api/v1/ingest` fetches `image_urls` and `file_urls` from public sites only, like an import by link. To
  add files from your own network, send them with the request.
- Security: the web server in front of an installation (Caddy) is built here now, with the current Go and libraries. The
  ready-made image was compiled in the month of its release and kept the flaws found since (`caddy/README.md`).
- Security: a specially made address could read files of the hub's own container without signing in, its settings
  included. The hub now serves only the files of its own front end. Update at once, and then change what the hub keeps
  in its settings.
- One sign-in for everything (`docs/sign-in.md`): the hub, the farm, the desktops, the model library and Laser Crafting
  open and close together, after 2 hours without anyone there, 12 hours in all, or 30 days with "Keep me signed in".
  Before, the hub stayed open for two weeks while the farm had long asked to sign in again. Without a sign-in nobody
  sees anything, a page left open empties itself in every tab, signing out signs out everywhere, and signing in comes
  back to the same page. The page that asked you to allow OpenPrintHQ to know who you are is gone. Phones, add-ons and
  API keys are not affected. Everyone signs in once after this update.
- Adding a phone or a TV, making a key, inviting people and changing what someone may do ask for the password again
  unless it was typed in the last 10 minutes.
- The list of API calls (`/api/docs`) and the sidebar's contents are for people who are signed in. A password someone
  changes signs them out on every computer.
- Printers: an error now reads in plain words for every kind of printer, with what to do about it: Bambu Lab, Klipper,
  Creality, Snapmaker, Prusa, FlashForge, Anycubic, Elegoo, Duet, OctoPrint and MKS. A code is only small print under it, and one
  nobody has described says "Unknown error" with the code, never a number alone. The Farm page, the farm's printer
  pages, alerts, maintenance tasks and the phone app show the same words. They are in the hub's database, filled from
  lists that ship with it and kept current for Bambu (`docs/printer-errors.md`).
- Printers: a printer shows what it reports now, the newest serious problem first with the others under it. The hub
  used to look only at the first code, which could be one from weeks ago or one Bambu gives no meaning.
- Farm: hiding a printer's error from the Farm page works again, the page shows maintenance that is due, and it no
  longer offers commands a printer does not have.
- People: someone new starts with no printers until an owner picks theirs in the Printers column, which says None yet.
  Until then they see no printers and can send nothing, in the hub, the farm, OrcaSlicer and the phone app, and each
  page says why. People already on the team keep the printers they had, and so do owners. An invite sent before this
  counts as new when it is accepted.
- People: someone limited to some printers could still act on another printer's job, plate check, alarm, smart plug or
  maintenance task by its number. The hub and the farm now answer "not found" for those, and leave other printers'
  jobs, plate checks and maintenance out of the hub's farm pages and the phone app. What changes every printer at once
  needs every printer.
- People: what someone may do on the print farm is now three steps instead of one permission: Watch (everyone), Queue
  (send, order and cancel jobs) and Control (the printers, plates, filament slots, maintenance and farm settings), so
  someone can send jobs without touching a printer (`docs/farm.md`). The farm itself checks them on every action,
  whether it comes from a page, the queue, OrcaSlicer, the phone app or a personal key; before, a Viewer who opened the
  farm's own pages could still control printers. Its pages hide or disable what a person can't do. People, invites and
  keys with the old farm permission keep Queue and Control. The farm engine's accounts, sign-ins, keys, backups and
  updates are for owners.
- Alerts: someone who may only look can no longer dismiss the team's alerts, mark them fixed or change the filament
  shopping list. What reaches their own phone and email stays theirs to choose.
- Farm: a read-only or status-feed key can no longer upload a print through the print host address.
- Farm: only an owner adds, changes or removes a printer, restores or resets the farm, or sees the read-only token for
  its totals. A team member with every printer could do these before. Their pages no longer show the buttons, and
  working with the printers, slicing and the queue are as they were.
- Farm: printer access codes and other stored passwords, tokens and keys now go only to an owner's browser. Someone
  on the team who is not an owner gets the same pages with those fields blank, and the live camera stream no longer
  passes on an error message that names the camera's sign-in. Backups and support files from the farm's engine are for
  owners.
- Settings, Updates (`docs/updates.md`): choose the release train this hub follows (stable, beta or nightly), see the
  version it runs and what a new one changes, install it with Update now, and turn automatic updates on or off. The
  OpenPrintHQ installer does the work: it backs up first, waits for printers to finish, checks every part afterward
  and puts the version before back if anything fails. Off, and on stable, until chosen.
- Printer page: the picture of the running print loads (the page asked the hub for it instead of the farm's engine, so
  it was always broken). A print with no picture shows a plain cube there and on Timelapses. With an engine that has
  a Bambu sign-in, prints sent through Bambu's cloud have their picture too.
- Printers with no camera (such as a Prusa on PrusaLink): every page now says so once and stays still. The Cameras
  page, the plate pages and the farm's printer pages no longer ask them for pictures over and over, which made the
  Cameras tile flip between a message and a loading box every 2 seconds. A camera added later appears on its own, and
  one that stops answering keeps its last picture and comes back by itself, also when its live stream breaks while the
  page is open (it used to stay on Live with no picture until a reload). The phone app is told the same (`has_camera`
  on its printers, `docs/mobile-api.md`).
- Printer page control panel: the Bed arrows were reversed. Up now brings the bed closer to the nozzle and down
  moves it away, on every printer. A Bambu printer that is not in Developer Mode now shows a note saying it ignores
  moves, temperature changes and prints sent from the hub, instead of the buttons appearing to do nothing.
- Desktop apps (`docs/apps.md`): the installer tells the hub which slicers and design apps it runs as desktops in a
  browser tab (`PUT /api/apps/v1`). Each is in its craft's sidebar group, and People gives each to anyone through its
  group in the user directory, as for OrcaSlicer. Each opens inside the hub (`/open/<id>`), its desktop below a bar
  with Pop out, Open in a new tab and Full screen, instead of taking over the browser tab.
- Your shop's logo (`docs/brand.md`): upload an SVG or PNG on Settings, Shop and crafts, and the phone app draws it
  in place of the OpenPrintHQ wordmark. Kept in the hub's data folder; unsafe SVGs are refused.
- Crafts (`docs/crafts.md`): 3D Printing is always on, and Laser Crafting, Sublimation and Graphic Art can be
  turned on for the installation, at first-run setup (`crafts` in `POST /api/setup/v1/initialize`), on Settings,
  Crafts, or with `PUT /api/crafts/v1`. A craft that is off is left out of the sidebar. Laser Crafting links to
  OpenPrintHQ Laser at `/apps/laser`, which the installer adds; Sublimation and Graphic Art have pages saying their
  tools are coming. Uses `openprinthq-ui` 0.3.0 for the new icons.
- First public release of OpenPrintHQ under the GNU AGPL-3.0.
- Shopify and Etsy beside WooCommerce (`docs/stores.md`): push products, one shared stock pool, orders in from
  webhooks and a regular check, and Mark shipped to fulfil an order in its store. Each product can be kept off a
  store. Etsy connects through Connect Etsy (OAuth) and takes its listing defaults on the Connections page.
- OpenPrintHQ Farm is the only print farm. Support for other farm apps is removed, with the settings,
  relays, spool sync and store SKU mapping that only they used; orders reach the farm through the hub's own order
  routing. Database columns get farm-neutral names on upgrade. An installation set up with another farm refuses to
  start until it is moved (`docs/farm.md`, Moving from another farm; `HUB_FARM_MOVE`).
- Configuration reference in `docs/configuration.md`. Every setting defaults to a neutral value, so a new hub
  connects to nothing it was not told about.
- `compose.example.yml` for self-hosting with Docker Compose.
- First-run setup at `/setup` and through the setup API (`docs/setup-api.md`).
- The image is published to GitHub Container Registry for amd64 and arm64 by the maintainer.
- A new look shared by every OpenPrintHQ app (the `openprinthq-ui` package, in `ui/`): glass over a dark page,
  Manrope and Sora, one sidebar grouped as Print, Library, Shop and Admin. The earlier skins and the light
  and dark modes are replaced by named themes, with Glass dark the only one for now, and a "Reduce transparency"
  choice. Saved skins move to Glass dark.
- People brings together Team and the owner's People and teams; Devices brings together the browser add-on,
  Connect a TV and the phone app; printer profiles are a tab of Slicing. The old addresses redirect.
- The sidebar is served as data at `/api/nav/v1` (`docs/nav-api.md`), so the farm draws the same one.
- The sidebar has a Farm group after Print with the pages only the farm has (Files, Slicer, Projects, Statistics,
  Print reports, Timelapses, Farm settings), shown when the hub links to an installed farm.
- Forgot your password: with logins in LLDAP and email set up, `/account/password` emails a one-time link (30
  minutes, works once, a new one cancels older ones) to choose a new password. The answer is the same whether or not
  the login exists, and requests are limited per client and per login. The hub's owner can make such a link for
  anyone from People.
- OrcaSlicer in the browser: on an installation that runs it behind Authelia (`HUB_ORCASLICER_GROUP`), the hub's
  owner turns it on or off per person on People (Whole hub). The person joins or leaves that LLDAP group; hub
  owners can always open it.
- Send to hub from OrcaSlicer in the browser (`HUB_ORCASLICER_OUTBOX`): files saved to "Send to hub" in the desktop
  become draft models in the library, credited to the desktop or to the person whose desktop sent them. Files the
  hub does not keep move to "Not sent" beside them with a note saying why.
- OrcaSlicer in the browser, a desktop for each person: when the installation gives everyone their own
  (`HUB_ORCASLICER_DESKTOPS=per-person`), People (Whole hub) lists the desktops' files under "Desktop files", with
  who has one open now and who has left the hub, and the owner removes a desktop's files there after confirming.

- Shopping list: Create purchase orders asks InvenTree for the packs the page shows, for the products the page shows, and once. A part at its
  Low at is on the list.
- Inventory: more than there is can't be taken off. Without InvenTree the pages say what it is for and where to connect it.
- Quotes: what is printed is what was paid for, also when the quote was changed after it went into the cart. The review shows the amount paid.
- Quotes: a canceled or refunded order takes its quote with it. A quote that runs out leaves the cart before it is paid for.
- Quotes: an approved quote that does not reach the print queue goes back to the review with the reason. A button for something that is not
  connected says so.
- Quotes: the form for WordPress can be downloaded from the Quotes page, and the currency can be set where no store is connected.
- Orders: canceling pulls every print that has not started, also when only part of the order had gone to the farm.
- Orders: a paid WooCommerce order sends its New order alert. Connecting a store with old orders does not send one for each.
- Orders: a partial refund shows on the order. What was paid back is not made; if it is in the print queue already, it is pulled or you are told.
- Orders: send a paid order to the printers, or the rest of it, from the Orders page. A paid order that was made in the hub can be canceled.
- Create order has the colors and the text for WooCommerce orders too, and a due date is the same day on every page.
- Shopify: an order that was edited prints what is left of it, and one with nothing open to ship is not called shipped.
- Stores: weight and box size reach WooCommerce in the store's own units. Press Update store listings on products sent before to correct them.
- Stores: a product that goes live on Shopify is put in the online shop. The test of the connection names the permissions the app still lacks.
- Stores: when a store refuses a product, the reason stands on the product's page. One refused product no longer keeps the others on old stock
  numbers, and a product that was deleted in WooCommerce can be sent again.
- Stores: the hub asks before Etsy charges a listing fee, leaves Etsy's automatic renewal off, and takes a listing out of the shop while it can't be made.
- Prices are shown in your shop's currency. A product whose colors you remove sells in one color again.
- Shared folders for OrcaSlicer in the browser: on People (Whole hub) the owner keeps a list of folders and gives each
  person no access, read only, or read and write (LLDAP groups `share-<slug>-read` and `share-<slug>-write`); owners
  always write. The installation reads the list (`GET /api/platform/shares`, with its own key) when it starts someone's
  desktop and opens what they may use under Files, Shared. Removing a folder marks it; its files go only when the
  owner confirms on the installer's summary.
- Printers are shared by the team, and the owner chooses per person on People: all printers or a chosen list
  (none for someone new, until the owner picks). Owners always have every printer. The hub leaves other printers out of every
  listing (web, phone API, alarms, timeline, plates) and answers 404 for them, and hands the list to the farm
  (`PUT /api/team/printer-access`), so the farm and OrcaSlicer's print host offer each person only their own.
- The farm is called "the farm" in the hub's pages, messages and connection settings.
- Weekly license check: a change is told once, not every week. A Thangs model whose page names no license is no longer called removed.
- Weekly license check: a site that could not be read is told once, and Settings, Model sites says which and why.
- A model's License tab promises the weekly check only for the sites that have one.
- Importing a model that lists hardware on a hub without InvenTree keeps the list in the model's private notes, instead of a red message for
  each part. The preview says so beforehand, and also when no AI is connected to put a model into English.
- Importing a model again no longer adds its photos a second time when the site sends them in another format, as Thingiverse does. Thangs'
  photo comes along.
- A file that gets a new name because the model has one like it is named after the import or upload.
- Devices: the browser add-on's button is called Save and test.
- Add a model and the Files tab: a new version of a file with the same name and size is the one that is kept and printed; before, the old
  contents stayed. Two different files with one name are both kept, the second as "part (2).stl".
- Add a model and the Files tab: a ZIP is unpacked, its photos included, and every file that is left out is named, with the reason.
- Files added by hand, by a script or through the inbox get the filament estimate, slicing by itself and the copy to the farm, as an import does.
- Photos you add show at once, and so does the new main photo.
- A script that sends a price that is not a number, or broken JSON, gets a clear answer (400).
- Model library: models added after the start show in the library app by themselves, also without Manyfold.
- A model's License tab shows the new warning and credit line after a save. Designer, category, size, links and notes can be emptied again.
- Models, Out of supplies: the list and its count hold every live product that is out, not only those on the first page.
- Pressing the star no longer hides a model's Supplies and History until the page is loaded again.
- Pages name Manyfold, ResourceSpace, InvenTree and DeltaPrints only where the hub has them. The Licenses page says what happens to live
  products when a license ends.
- People: someone you invite opens the farm's pages (Printers, Print queue, Filament, Projects and the rest) with the same sign-in, and sees
  the printers you pick for them. Before, only the first owner could. Needs the installer's update of the same time.
- People: inviting someone again who never chose a password works, and gives them a new link to do it. The new invite takes the place of the
  old one. An invite you cancel takes back the way in of someone who already had a login.
- People: whoever you remove also loses the model library, Laser Crafting and any desktop app you gave them.
- People and Settings: when the hub asks for your password first, the invite, the role, the printers or the key's name you had filled in is
  still there afterwards.
- Farm settings, Global Admin: no more invite codes that nobody could use. People are invited on the hub's People page.
- Signing in with a login that is not in the hub shows a page that says so.
- A phone or Apple TV you disconnect under Devices gets no more alerts, print names or numbers from that moment. A phone whose key has ended gets
  none until it is connected again, and its person hears by email meanwhile if they have no other phone.
- Connecting a phone again keeps its notifications on. Two hubs on one phone no longer replace each other's notifications.
- The pages for connecting a phone and getting the app show the OpenPrintHQ mark, and name the menu that is there: Devices, Phone app, Show QR code.
- Slicers in the browser: Slicing settings says that only OrcaSlicer sends to the queue, and how to print from the others: export the plate
  to Send to hub. Before, it gave them an address that refused them.
- A desktop app that everyone shares says so on its page: whoever opens it sees the same screen and moves the same mouse.
- People, Shared folders: the text says that every app in the browser opens them, not only OrcaSlicer.
- Laser Crafting: Convert files is in the menu only where the laser tools are installed, and the overview says where to add them. Falcon
  Design Space is named with its limit: crystal projects only.
- PrusaSlicer, OrcaSlicer and others that send to the print address: when the queue refuses a plate, the slicer shows the reason and that the
  file is in Loose files. Before, it said the plate was sent.
- The desktop app's links to a project open it on the farm's Projects page. Before, they ended on a page that isn't there.
- Devices: the Desktop app card has a download link.
- Slicing settings says "Ready" only while the slicing service answers.

