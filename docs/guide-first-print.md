# Make your first print

This guide takes one file from your computer to a finished part.

You need:

- OpenPrintHQ installed, with you signed in. See [First steps](guide-first-steps.md).
- One printer in the farm that shows **Ready**. See [Add a printer](guide-add-printer.md).
- Filament loaded in that printer. See [Filament](guide-filament.md).
- A small, simple model with a flat underside.

## What slicing is

A printer can't read a 3D model. A program called a slicer cuts the model into thin layers and writes the moves for each one, called G-code, for one exact printer and filament.

So a sliced file belongs to one printer model. Never print it on another one: the print head can hit the plate or the frame.

## Pick your way

| What you have | Go to |
|---|---|
| A file you sliced yourself, ending in `.gcode.3mf` or `.gcode` | [Way A](#way-a-you-already-have-a-sliced-file) |
| A model, ending in `.stl`, `.obj` or `.3mf` | [Way B](#way-b-let-the-farm-slice-it) |

Both ways use **Loose files**, the place for files that aren't part of a product yet. Leave the **Slicing** page for later: it is for the models in your products.

## Get the printer ready first

Do this before you queue anything. The queue is the list of prints waiting for a printer. When the printer is free, a queued print starts **by itself**.

1. Take everything off the plate, the flat surface the printer prints on.
2. Check that the printer has the material you want to print, and enough of it.
3. In the sidebar, open **Print** > **Printers**. Check that your printer shows **Ready**. If it shows **Clear plate** and the plate is empty, press **Clear plate**.

**Check that the queue waits for you.** Open **Print** > **Print queue**, press **Settings** and look at **Wait for a cleared plate**. A new hub has it on: the next print waits until you say that the plate is empty. Switched off, it starts on top of the last one.

## Upload your file

1. In the sidebar, open **Library** > **Models**.
2. Press **Upload files**.
3. Pick your file. The **Loose files** tab opens with your file in the list, the newest at the top.

Now look at the button in your file's row. A sliced file has **Add to queue**. A model has **Slice**.

![The Loose files tab, with sliced files and models in one list](guide/first-print-files.jpg)

## Way A: you already have a sliced file

### Which file your printer takes

| Printer | File | How to get it |
|---|---|---|
| Bambu Lab | `.gcode.3mf` | In Bambu Studio or OrcaSlicer: **Export plate sliced file** |
| Klipper (such as a Voron or a Snapmaker U1) | `.gcode` or `.gcode.3mf` | In OrcaSlicer: **Export G-code file** |
| Prusa | `.gcode`, `.bgcode` or `.gcode.3mf` | In PrusaSlicer: export the G-code, see below |
| Others | `.gcode` | Export plain G-code from your slicer |

**PrusaSlicer:** it often writes `.bgcode`, a packed form of G-code. Prusa printers take it as it is.

**More than one plate:** export each plate as its own file. From a file with several plates, only one plate prints.

### Queue it

1. Check that the plate is empty. If you have several printers of this model, empty all of them: the farm may pick any.
2. In your file's row, press **Add to queue**. A bar says that the file was added to the print queue.
3. Press **View queue** in that bar. It is also in the sidebar: **Print** > **Print queue**.
4. Look at the **Printer** column of your job:
   - It says **Any** and your printer's model: leave it. The job goes to that printer by itself.
   - It says **No printer yet**: the file doesn't say which printer it is for. Open the list and choose yours. The job waits until you do.

A job goes only to a printer that its file was sliced for. If you choose another one, the farm says so and asks for the right file. A file that names no printer can't be checked: look twice before you choose.

Go on with [Watch it print](#watch-it-print).

## Way B: let the farm slice it

The farm can slice for these printers:

- **Bambu Lab:** A1, A1 mini, A2L, P1P, P1S, P2S, X1, X1 Carbon, X1E, X2D, H2S, H2D, H2D Pro, H2C and H3C
- **Prusa:** MINI, MK3S, MK3S+, MK3.5, MK4, MK4S, XL, CORE One and CORE One L
- **Voron:** 0.1, 0.2, Switchwire, and 2.4 or Trident with a 250, 300 or 350 bed. The size must be in the printer's model or name, such as "Voron 2.4 350".
- **Snapmaker:** U1, J1 and Artisan

The farm goes by the model you gave the printer. If your printer is in the list and the window says that it has no model yet, open the printer's **Settings** and set it.

Is yours not in the list? Slice on your own computer and use Way A. Do the same if the model must be turned or needs supports, the extra pieces that hold up overhanging parts. The farm slices the model as it lies in the file.

1. In your file's row, press **Slice**. A window opens.
2. If you see **Plate**, choose the plate you want.
3. Under **Printer**, choose your printer.
4. On a Bambu Lab printer, look at **Build plate on the printer** and choose the one that is on it. It sets how hot the bed gets.
5. Leave **Process** as it is. It sets things such as the layer height.
6. Under **Filaments on this plate**, check each row. Choose the slot, the place in the printer, that holds the right spool. If there are no slots to choose, pick the filament preset that matches what you loaded.
7. Leave the tick at **Add to the print queue for** your printer **when slicing finishes** only if the plate is empty now. The print starts right after slicing.
8. Press **Slice & queue**. (Without the tick it says **Slice**.)

You should see **Sliced and added to the print queue for** your printer. The sliced file is in **Loose files** too. Without the tick, find it there and press **Add to queue**, as in Way A.

## Watch it print

1. Open **Print** > **Print queue**. Your job changes from **Pending** to **Printing**.
2. Go to the printer. It should heat up and move.
3. Stay for the first layer. If it doesn't stick to the plate, stop the print.

![The print queue, with held jobs that wait for you to release them](guide/first-print-queue.jpg)

If the printer refuses the print, the job says **Failed** with the printer's own reason.

You can also watch from your desk:

- **Print** > **Printers**, then your printer: percent, layer and time left under **Printing progress**.
- **Print** > **Cameras**: a picture from each printer that has a camera, refreshed every 2 seconds.

## Pause or stop

1. Open **Print** > **Printers** and press your printer's name.
2. Under **Printing progress**, press the pause button. Press the same button to resume.
3. To stop for good, press the square stop button, then **Confirm**. A stopped print can't be continued.

If the printer refuses, the page says so. Then use the printer's own screen.

**Stop** on the **Print queue** page asks first too. **Emergency stop** at the top of the printer's page stops at once and asks nothing. It is open while something prints.

## When it is finished

1. Let the plate cool, then take everything off it.
2. Open **Print** > **Farm overview**. On the tab **Plate checks**, find your print.
3. If the part is good, press **Passed, set Ready**. If it isn't, press **Failed...**, choose what went wrong and press **Record failure**.

If there is no plate check, open the printer's page. It says **Print finished** and "Clear the build plate, then mark it clear." Press **Clear plate**.

Your printer shows **Ready** again. Your first print is done.

## Print it again

1. Empty the plate.
2. Open **Print** > **Print queue** and find your job.
3. Press **Reprint**. For a print that failed or was stopped, the button says **Requeue**.
4. If you are asked **Is the plate clear?**, look at it, then press **The plate is clear, queue it**. To start it later, press **Queue it, but hold it until I release it**. A held job waits in the box **Held** until you press **Release**.

### On the printer's own screen

You can also start a print again at the printer. The hub notices by itself, so there is nothing to press in the hub first.

1. Empty the plate. The hub can't see whether you did.
2. If you put in another spool, set it in the hub too: see [Say which printer a spool is in](guide-filament.md#say-which-printer-a-spool-is-in). You have until the print ends.
3. Start the print on the printer's screen.
4. Look at the printer under **Print** > **Printers**. It shows the new print. The plate check and the alert of the last print close by themselves within a few minutes.

When it ends you get an alert and a plate check, as for any other print. With **Wait for a cleared plate** on, the queue then waits until you have marked the plate as clear.

**Which filament is counted:** the spool that is set for the slot the printer feeds from. If you pick another slot on the screen, the hub follows it. See [When you change filament at the printer](guide-filament.md#when-you-change-filament-at-the-printer).

This plate check has no **Reprint**, because the print was no job of the queue. To print it once more, use the printer's screen again, or **Reprint** beside the first job in the queue.

## If something goes wrong

The reason is under your job on the **Print queue** page.

| What you see | What to do |
|---|---|
| No **Upload files** button | No farm is connected, or your account may not queue prints. |
| A reason under **Printer** in the **Slice** window | The farm can't slice for this printer yet. If it asks for the model or the bed's size, set the model in the printer's **Settings**. Else slice on your computer and use Way A. |
| "The model's filament can't be printed on the build plate that was chosen" | Choose the plate that is on the printer. Textured PEI takes every filament. |
| "No printer chosen ..." | Choose your printer in the list. |
| "The file was sliced for ..." | Choose a printer of that model, or slice the model again for yours. |
| "Waiting for plate confirmation" | The last print may still be on the plate. Take it off, then press **Clear plate** on the printer's page. |
| "Which file prints on ...?" | The file was sliced for another printer. Close the window and slice the model for this one. |
| "... is printing." or "... is offline." | The job waits and then starts by itself. If you can't empty the plate in time, open the job's menu (three dots), press **Remove** and queue it again later. |
| "Filament doesn't match on ..." | Load the material and color the file was sliced for. Or press **Map filament**, choose a loaded spool of the same material and press **Start**. |
| "... prints from ... and no spool is set there" | Set the spool in that slot before the print ends, then its filament is counted. |
| The job is in the box **Held** | Press **Release** and read what is missing. If it is filament, load a fuller spool, then release it. |
| "Raw .gcode files can't be printed on Bambu printers in network mode" | Export it as `.gcode.3mf`. |
| "... can only print plain .gcode files" | Export it as `.gcode`. |
| "The printer rejected the print command" | Turn on Developer Mode on the Bambu Lab printer, restart it and press **Requeue**. |
| "The printer accepted the file but never started printing" | Look for a question or an error on the printer's screen, then press **Requeue**. |
| "Failed to upload to Moonraker" | Check that your Klipper printer is on and connected, then press **Requeue**. |
| "Failed to upload/start on OctoPrint" | Prusa printers show this too. Check that it is on, connected and asks nothing on its screen, then press **Requeue**. |

Before every **Requeue**, look at the plate. A failed print may have left plastic on it.

## Looking back at your prints

- **The list of prints**: **Farm**, **Statistics**, at the bottom, holds every print, whoever started it. **Farm overview**, **History**
  holds the last 30 jobs of the print queue only.
- **One print's details**, with its picture and video, are in the phone app, under history.
- **What prints cost**: **Farm**, **Print reports**. Pick the days and press **Download PDF**. A print needs its filament weight and a price
  for the cost. Prints sent from the hub's queue have the weight; a Bambu Lab printer keeps a file sent straight from the slicer to itself.
- **The success rate** counts the prints that ended by themselves. A canceled print is shown apart.
- **Shop**, **Reports** counts the jobs of the print queue, not prints sent straight from a slicer.
- **Videos**: **Farm**, **Timelapses**. Bambu Lab printers make them, for prints from the hub when **Record on new prints** is on, and for
  prints from a slicer when the slicer's own timelapse setting is on. They stay until the hub's disk is cleaned up.
- **Projects** get their files from OrcaSlicer: choose the project when you send. A project can't be renamed or deleted on the page yet.

## Next

- **Make it a product:** **Library** > **Add model** keeps the photos, files and price of a design together.
- **Print from your slicer:** [the desktop app](desktop-app.md) slices on your computer and sends the plates to this queue.
- **Sell what you print:** [connect a store](stores.md).
- **Hear when a print ends or fails:** [alerts](alerts.md).
