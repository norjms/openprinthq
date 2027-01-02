# Slicers, maker apps and lasers

At the end of this chapter you know where to slice, how your own slicer sends its plates to the hub, and what the hub does for lasers and UV
printers.

A **slicer** is the program that turns a model into the moves of a printer. A **maker app** is the program that a machine's maker gives with it,
such as Bambu Suite for a laser.

## Pick where you slice

| Way | Good for | What you need |
|---|---|---|
| In the hub | A model that lies right and needs no fine work. It works from a tablet too. | Nothing more. See [Make your first print](guide-first-print.md#way-b-let-the-farm-slice-it) and [Keep your models](guide-models.md#slice-and-print-a-model). |
| On your computer, with the OpenPrintHQ desktop app | Turning, painting, supports, many plates. You see every printer of the farm and what it has loaded. | A Windows or Linux computer, or a Mac with Apple silicon |
| On your computer, with the slicer you have | Staying with what you know | A key from the hub |
| In the browser | The same slicer on any computer, with nothing to install on it | The owner adds it to the hub |

All of them can put the plate in the same print queue. A plate sent straight from a slicer to the printer doesn't go through the queue.

## The desktop app

OpenPrintHQ for the desktop is a slicer made from OrcaSlicer. It works with one hub and never talks to a printer itself.

1. In the hub, open **Admin** > **Devices**. Under **Desktop app**, press **Download the app** and install it.
2. On Windows the installer takes one more step: when Windows says that it protected your PC, press **More info**, then **Run anyway**. See
   [Check a download](#check-a-download) for why. A Mac opens the app without a question, because Apple has checked it.
3. The app asks for your hub. Type its address, such as `hub.example.com`, or paste a setup code, and press **Continue**. Then press **Connect**.
4. Your browser opens. Sign in, read **Connect this computer?** and press **Allow**.

The app says **Connected**, and your printers are in its list.

**A setup code** saves typing for somebody else. An owner or admin presses **Make a setup code** on the same page. It works for one computer
and only for the time chosen there. It signs nobody in.

**Use what a printer has loaded:** on **Prepare**, press the sync button in the **Filament** bar. With a model on the plate, the window **Sync
filament** opens. It comes with the first version after 0.1.5; up to 0.1.5 the button always overwrites the list.

- **Match colors** gives each filament of your project the closest color that is loaded, in the same material. Compare **Now** and **After the
  sync**. To pick another spool, or to keep a filament as it is, press it.
- **Overwrite the list** puts what is loaded in your list, slot by slot. Parts keep their filament's number, so they can change color.

Nothing changes until you press **Sync**. If fewer colors are loaded than your project uses, some share a spool, and the window says which. With
an empty plate no window opens, and your list becomes what is loaded.

**Send a plate:** slice it and press **Send to hub**.

- **Add to queue** prints it when its turn comes. Tick **Hold it until someone releases it** to wait for your word.
- **Print now** starts it on a free printer that you pick.
- **Project only** saves it in the hub and prints nothing.

**Clear a plate from there:** from version 0.2.0, press **Plate needs clearing** on a printer in that window. Take the last print off first, then
press **Plate is clear**. A job that waits for the printer can start right away. If the hub asks how the print came out, choose **Print is good,
plate is clear** or **Print failed**. Without a button, your account may not control the printers.

**Pick the spools:** under **Filament**, each box is a filament of the plate with the spool it prints from. Press it to pick another one. From
version 0.2.0 any loaded spool will do, also one of another material: the window warns you and sends it all the same. The plate prints with
the temperatures and speeds it was sliced with, so check that your filament can take them. With no spool picked, a plate in the queue waits
until the filament it asks for is loaded.

**Open a project that something else wrote:** some project files name a filament and leave out its settings. From version 0.2.0 the app takes
them from the filament, process or printer that the file names. What the file does set stays. If the app doesn't have one of them, the window
**Settings are missing** says which. Pick each one from its list on **Prepare** before you slice. Until then it has basic settings, such as
200 °C at the nozzle and no weight.

**A lost computer:** on **Devices**, press **Disconnect** beside it. It is signed out at once.

### Build plates by other makers

The plate picker on **Prepare** also lists build plates by BIQU and Darkmoon. Pick one, and the bed gets the temperature that the plate's maker
recommends for your material.

- **Only the plates you own:** press the plate picker, then **My plates and defaults...**, and untick the rest.
- **Your own temperatures:** from version 0.2.0, open the filament's settings with the pencil beside it. Under **Bed temperature**, below the
  standard plates, is a line for each plate on your list, with a number for the first layer and one for the other layers. Change a number and save
  the filament. The next slice uses it.

![Bed temperature in a filament's settings, with plates by BIQU and Darkmoon below the standard ones](guide/slicers-plate-temperatures.jpg)

The small line under each plate says where its numbers come from:

| It says | That means |
|---|---|
| "Darkmoon's numbers." | They come from what the plate's maker recommends for this material. |
| "The filament's own numbers." | They fit the maker's range, or the maker gives none for this material. |
| "Your own numbers." | You changed them. They stay with this filament, also in a project you save. |

The arrow beside a number takes the recommended one back. **Show all plates** lists the ones you don't own too.

### If the app doesn't trust your hub

The app says "This computer doesn't trust your hub's certificate yet." The hub answers, but the proof that it is your hub comes from somebody
this computer doesn't know. A hub that is used only at home makes its own, and each computer needs it once:

1. Get the certificate and install it on this computer, as in "Open the hub" in [Install OpenPrintHQ](guide-install.md#open-the-hub). The
   installer has the steps for Windows, Mac and Linux.
2. Close the app, open it and connect again.

If you didn't expect this for a hub on the internet, stop and ask the person who runs it. Somebody else could be answering in its place.

| The app says | What it means |
|---|---|
| The certificate has run out | The hub has to renew it. A wrong date on this computer looks the same. |
| The certificate isn't valid yet | This computer's date or time is wrong. |
| The certificate is for another name | You typed another address than the one the hub is known by, such as its number. Use the one your browser shows. |
| Something answers, but not over a secure connection | The port is wrong, or the address starts with `http://` in your browser. Type it that way here too. |

### Check a download

From version 0.2.0 the project signs each Beta and Release with a certificate of its own. Windows doesn't know it, so it warns before you run the
installer. The [code signing policy](https://github.com/norjms/openprinthq-slicer/blob/main/CODE_SIGNING.md) has the certificate's
fingerprint and the commands that show that a file is ours and unchanged, for Windows, Mac and Linux. You don't have to do this for updates:
the app checks each new version before it installs it.

### Keep the app up to date

From version 0.1.6 the app can update itself. The Windows installer asks once whether it may, and which versions it takes. On a Mac and on
Linux, and on a computer that had an older version, the app asks at its next start.

To change it later, open **Preferences** > **Online** > **Updates** in the app:

- **Update by itself** on: it looks about every hour and installs when nobody has used the app for 15 minutes. It never does so while it
  slices, exports, sends a plate or waits for your answer. It keeps a copy of what is open, saved or not, restarts and opens it again. Slice
  the plate again afterwards.
- **Update by itself** off: it looks when you open the app, and asks you.
- **Versions**: which ones this computer gets, see below.
- **Look now**: looks at once.

**When it asks**, you choose:

- **Install now** restarts the app and opens your project again.
- **Install at a set time** takes a day and an hour. If the app is closed then, it installs the next time you open it.
- **Skip this version** doesn't offer that one again, unless you press **Look now**.
- **Not now** asks again the next time you open the app.

**Which versions.** The number says what a version is:

| | Numbers | What you get |
|---|---|---|
| **Release** | 1.0.0, 2.0.0 | Finished versions. There is none yet. |
| **Beta** | 0.2.0, 0.3.0 | New features, tried first. You get Releases too. |
| **Nightly** | 0.2.1, 0.2.2 | The newest code, tested by machine only. You get Betas and Releases too. |

If you go from Nightly to Beta, the computer keeps the version it has until a newer Beta is out.

**If a new version doesn't start,** Windows and Linux go back to the one before it by themselves. A Mac keeps the old app until the new one
is in place.

## The slicer you already have

Open **Print** > **Slicing**, tab **Settings**.

### OrcaSlicer

You need OrcaSlicer 2.5.1 or later. It works for every printer in the farm, Bambu Lab too. Under **Print from OrcaSlicer on your computer**:

1. Press **Download the add-on**, then **Make a key**. The key is shown once, so keep the page open.
2. In OrcaSlicer, open **Plugins**, press **Install local plugin** and pick the file. Don't rename it.
3. In OrcaSlicer's **Preferences**, turn on **Use printer agents instead of print hosts**.
4. On the add-on's **Config** page, enter the address from the hub's page and the key.
5. For each printer, make one in OrcaSlicer with the farm printer's name in it, such as "H2D - OpenPrintHQ Farm". Set **Printer agent** to
   OpenPrintHQ. Any print host will do.

### PrusaSlicer, SuperSlicer and others

Any slicer that can upload to OctoPrint or PrusaLink can send to the queue.

1. On the same tab, open **Other slicers: PrusaSlicer, SuperSlicer and more** and press **Make a key**.
2. In the slicer, open **Physical printer** or **Connection**. Choose OctoPrint or PrusaLink, with an API key.
3. Enter the address from the hub's page as the host, and paste the key.

**Upload and Print** adds the plate to the queue. **Upload** only puts it in **Loose files**.

A plate sent to that address is for any printer it fits. If it has to be one printer, pick it under the address, and use the longer address
that you see then.

## Slicers and maker apps in the browser

Your hub can run whole programs and show them in a browser tab. The program runs on the hub's computer, and you see its screen.

| App | In the menu under | For |
|---|---|---|
| OrcaSlicer, Bambu Studio, PrusaSlicer, Creality Print | **Print** | 3D printers |
| Bambu Suite, xTool Studio | **Laser Crafting** | Lasers |
| eufyMake Studio | **Graphic Art** | UV printers |

PrusaSlicer, Creality Print and the last three are marked **Experimental**: nobody has used them with real machines from a hub yet. The last
three are Windows programs that run in a stand-in for Windows. The first time you open one, it downloads itself from its maker. That takes a few
minutes.

**Who gets them:** an owner picks the apps in the installer, at your hub's address followed by `/manage`, under **Apps and crafts**. On **People**,
an owner then turns each app on for the people who may use it.

### Open and leave one

1. Press the app in the menu. The first start takes about 20 seconds.
2. Use **Pop out** for a window of its own, or **Full screen**. Escape leaves the full screen.
3. To leave, close the tab or go to another page.

You don't have to quit the program. When nobody looks at it, it is paused as it is, with what you haven't saved, and it goes on when you come
back. A desktop of your own stops after a day without you. Save your work before that: what isn't saved is lost then.

### One for everybody, or one each

The owner chooses this in the installer for each app.

- **A desktop for each person:** you have your own settings, sign-ins and files. Nobody sees your screen.
- **One desktop everyone shares:** everybody sees the same screen and moves the same mouse. The page says so. Ask before you start if somebody may
  be working in it. Files and accounts in it are for all who may open it, so don't sign in with a private account there.

### Bring files in and take them out

The program's **Open** and **Save** windows show these folders under **Files**:

| Folder | What it is for |
|---|---|
| **Library** | The files of your models in the hub. You can open them, not change them. |
| **Send to hub** | What you save here becomes a new model in the hub within a minute, as a draft without a license. |
| **From the farm** | What you sent there with **Open in OrcaSlicer**, in the farm's **Slice** window. Only OrcaSlicer has it. |
| **Exports** | Where the slicers save at first |
| **Shared** | Folders the owner shares, if each person has a desktop of their own |

To bring a file from your computer, drop it on the program's screen, or use the panel at its side. The owner can switch this off, in **Settings**,
**This installation**, **Files in the desktop apps**.

A file that can't be sent moves to **Send to hub**, **Not sent**, with a note that says why.

### Print from it

- **OrcaSlicer** sends to the print queue. Somebody who may control the farm presses **Connect it** once, under **Print** > **Slicing**, tab
  **Settings**. In OrcaSlicer, choose a printer whose name ends in "OpenPrintHQ Farm" and slice. **Print** puts the plate first in line on that
  printer, and **Send** adds it to the end.
- **PrusaSlicer, Bambu Studio and Creality Print** can't send to the queue. Export the sliced plate to **Send to hub**, then print it from the new
  model. You can also sign in to the maker's own cloud in the program and print through that.

## Lasers and UV printers

Turn on **Laser Crafting** in **Settings**, **This installation**, to have it in the menu.

### See what they are doing

**Laser Crafting** > **Laser overview** shows your machines, whether they work, wait or are done, and the inks of an E1. The hub only looks. It never starts,
stops or moves one of them, and it can't send them a job.

It knows three machines: the xTool P2S, the xTool F1 Ultra and the eufyMake E1.

![The laser overview, with machines and what each is doing](guide/slicers-laser.jpg)

1. Press **Add a machine**. You need the right to connect outside services.
2. For an xTool, type its address on your network. The machine shows it in its Wi-Fi settings.
3. For the E1, sign in once with your eufyMake account. The hub doesn't keep the password.
4. Press **Add**. If an xTool then shows **Connect**, press that, and the button on the machine within 30 seconds.

### Convert files

**Laser Crafting** > **Convert files** turns a project for one maker's laser into one for another's. Your files stay in your browser.

1. Drop the project on the page and check the preview.
2. Pick what to make under **Convert to** and press **Convert**.
3. Open the result in your laser's own program and choose your material there.

**Power, speed and passes don't come along**, because every laser is different. Test on scrap first. Text and pictures aren't converted; turn text into
paths before.

| Format | How far it was tried |
|---|---|
| xTool Studio (`.xs`, `.xcs`), SVG | Read and written. Checked against what the makers' programs save. |
| Bambu Suite (`.lac`) | Read. Written as a beta: nobody has opened the result in Bambu Suite yet. |
| Falcon Design Space (`.fds`) | Crystal projects only. Written as a beta. |

If **Convert files** isn't in the menu, the owner adds it in the installer: under **Apps and crafts**, tick Laser Crafting.

### Work in xTool Studio or Bambu Suite in the browser

xTool Studio in the browser **can't reach a laser on your own network**. Design in it, save the project to **Files**, and send it from xTool Studio on a
computer. Bambu Suite and eufyMake Studio send through their maker's cloud, once you have signed in.

## Graphic art

Turn on **Graphic Art** in **Settings**, **This installation**, to have it in the menu. If your hub has eufyMake Studio, it is there, and the page
**Graphic Art tools** opens it too. The hub has no tools of its own for it yet.

Sublimation has no tools either, so the hub doesn't offer it any more. If it is on in yours, it stays until you turn it off.

## If something goes wrong

| What you see | What to do |
|---|---|
| An app is in the menu but doesn't open for you | Ask an owner to turn it on for you on **People**. |
| "All desktops are in use" | The hub's computer runs only so many at once. Wait and press **Try again**, or ask an owner to stop one. |
| "Your desktop could not start" | Ask an owner to check the app on **People**. |
| "Almost connected." on the tab **Settings** | Quit OrcaSlicer in its desktop with **File**, **Quit**. It opens again, connected. |
| The slicer says that the queue refused the plate | Read the reason. The file is in **Loose files**, so you don't have to send it again. |
| The desktop app says it couldn't open your project after an update | Its copy is still there, and the message says where. Open it with **File** > **Open project**. |
| A plate in the desktop app is sliced and weighs 0 g | Its filament has no settings. On **Prepare**, pick the filament again from its list and slice again. |
| Windows asks for permission at each update of the desktop app | It is installed for everyone on that computer. Say yes, or install it for yourself only. |
| The desktop app says that part of the setup code is missing or wrong | Copy the whole code again, from OPHQ1 to its end. |
| "Nothing at ... answers as an xTool." | Turn the machine on, and check its address and that it is on the hub's network. |
| "The machine is busy with another program." | Close xTool Studio and try again. |
| "That account has no E1." | Add the printer in the eufyMake app first. |

## Next

- [Make your first print](guide-first-print.md): what happens once the plate is in the queue.
- [Keep your models](guide-models.md): where **Send to hub** puts your files.
- [Crafts](crafts.md) and [Desktop apps](apps.md), for the details.
