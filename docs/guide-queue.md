# Run the print queue and look back

Keep several prints and printers going, then see what was printed and what it cost.

[Make your first print](guide-first-print.md) shows how to queue one file and watch it.

## What the queue does by itself

Open **Print** > **Print queue**. It is one queue for all your printers, in this order:

1. What prints now.
2. What waits. A higher priority goes first. Within one priority, the list goes from top to bottom.
3. **Finished**: the jobs that ended, the newest first.

Jobs that somebody must release first are above the list, in the box **Held**.

The farm starts a waiting job when its printer is on, free and not [out of service](guide-printer-care.md#out-of-service), the plate is marked as cleared, the file was sliced for
that printer, and the right filament is loaded. If a job can't start, its **Status** says why, and others can go ahead of it.

A job for any printer of a model takes a free one with the right filament. If several fit, it takes the one with the fewest print hours.

## Add jobs

| To print | Do this |
|---|---|
| A sliced file once | **Library** > **Models**, tab **Loose files**: press **Add to queue** in its row. |
| One file on several printers | In the same row, open the menu (three dots) and press **Print on several printers**. They can start one after another, so they don't all heat up at once. |
| Several copies of a model | On the model's page, tab **Print**: press **Print**, type **How many**, then press **Send to** your printer. They go ahead of the rest of the queue. |
| The plates of a project | On the **Print queue** page, press **Queue a project**. Choose the plates, the printer and **Copies of each**. |
| One more of a waiting job | Open the job's menu and press **Duplicate**. |

**Hold them until I release them**, under **Queue a project**, puts the jobs in the box **Held**. This page can't put a job on hold
that waits already. Give it a low priority or remove it.

**Finished stock**, on a model that you sell, fills the queue too. When you have fewer pieces than the **Lowest stock**, the hub
adds the missing ones as held jobs.

## Choose where a job prints

The **Printer** column has a list for each waiting job.

- A printer's name: the job waits for that one.
- **Any** with a model's name: the first fitting printer takes it.
- **No printer yet**: the file doesn't name its printer. The job waits until you choose.

You can also drag the job. Your printers then show above the list: drop it on one.

**Auto-assign** gives each job without a picked printer to the fitting one with the least work in line. It says why a job stayed without one.

If you choose a printer of another model, the farm may ask **Which file prints on** it. Pick the one that was sliced for it.

## Change the order

- **To the front:** press **Print** on the job. It becomes the first in the queue, and a bar says when it starts.
- **One place:** open the job's menu and press **Move up** or **Move down**.
- **Anywhere:** drag the row onto another row.

A job that you move among jobs of another priority takes their priority.

**Edit**, in the menu, has the rest:

- **Priority:** Low, Normal, High or Urgent.
- **If the print fails:** try again, up to the number you choose. The new try goes to the front.
- **Note for the people at the printers**.
- **Switch the printer off after this print**, for a printer with a [smart plug](guide-printer-care.md#power).

To give several jobs one name, tick them and press **Group them**. It doesn't change the order.

## Release a held job

Press **Release** in the box **Held**. The job then starts when its printer is ready. **Release all** does it for a whole project, job
by job.

If no printer can take a job now, you see why. **Release anyway** puts it in line. **Keep it held** leaves it. **Release all** releases
the others and leaves such a job held, with the reason under it.

The farm holds a job itself when too little filament is left on the spool, and says so. Load a fuller spool, then press **Release**.

## Wait for a cleared plate

The last part may still be on the plate. So the next job waits until the plate is marked as cleared: press **Passed, set Ready** at the
[plate check](guide-first-print.md#when-it-is-finished), or **Clear plate** on the printer's page. In the queue itself, press the words
that say why a job waits. Everywhere else, press **Needs the plate cleared**, then **Plate is clear**.

**Look once whether this is on.** It is on in a new hub. An older hub keeps what it had, which can be off. Then the next job starts on
top of what is still on the plate.

1. On the **Print queue** page, press **Settings**.
2. Tick **Wait for a cleared plate** if it is off.

If you pass several plates at once, the hub sets the printers Ready some minutes apart, so they don't heat up together. That is
**Staggered start** in **Settings**, **Printing**.

## The queue's settings

**Settings** on the **Print queue** page has five switches. A change is saved at once. Only **Wait for a cleared plate** is on in
a new hub. The others are:

| Switch | What it does |
|---|---|
| **Fewer filament changes** | Among jobs with the same priority, the one with the last print's filaments goes first. No job waits longer than a day because of this. |
| **Prefer printers that fail least** | A free printer with clearly more failed prints of that material in the last 180 days goes last. The job says when this changed its printer. |
| **Send several copies once** | A Bambu Lab printer keeps the file while its next job is another copy. |
| **Prusa: closing the print on the screen clears the plate** | Closing the finished print on the printer's own screen counts as **Clear plate**. |

![The Queue settings window, with its five switches and what each one does](guide/queue-settings.jpg)

## Keep the night quiet

You can't give one job a start time, but you can set hours in which no job starts. In **Settings**, **Printing**, find **Hours without new
jobs**, tick **Start no jobs into these hours**, choose the times and press **Save**.

A job that would still be printing in these hours waits until they are over, unless it is too long to ever fit between them. A print that
already runs goes on.

## When the filament doesn't match

**Match**, at the top of the page, says how close the loaded color must be: **Exact color**, **Close color**, **Same color family** or
**Any color**. **Edit** can set it for one job. By itself the farm only takes a spool of a material that fits. A spool that you pick
yourself can be any material.

If nothing fits, the job says **Filament doesn't match on** the printer. On a printer you chose yourself, it also stops the jobs behind it.

1. Press **Map filament** under the job's status.
2. In each row, choose the loaded spool that takes the place of the model's filament. Each filament needs a spool of its own. Another
   material is fine too: the page says so and doesn't stop you.
3. Leave **Remember this mapping for the same filaments** ticked if you want the same choice next time.
4. Press **Start**.

**Start** prints with the temperatures and speeds the file was sliced with, whatever you loaded. **Reslice first** makes a new slice for the
filament you picked, and **Reslice and start** one for another printer model. The hub can do that if the job comes from one of its models.
See [Filament mapping](filament-mapping.md).

Your pick stays with the job when you release it, try it again or print it again, as long as that filament is still in the slot.

## Printer groups

A group is a set of printers that can do the same work.

1. Open **Print** > **Printers** and press **Groups**.
2. Press **New group**, type a **Name** and press the printers that belong to it.
3. Press **Create group**.

The **Print queue** page can't send one job to a group yet. A group is for the jobs that the hub sends by itself, such as store orders.
Type its name in **Connections**, on the farm's card, under **Printer group for jobs (optional)**. All of these jobs then go to that group.

## Push finished parts off the plate (trial)

A printer with the right setup can push a finished part off its plate by itself, and the queue then goes on. This is called bed ejection.

**It is a trial and has never run on a real printer.** It moves the toolhead with nobody there, and a wrong step can damage the
printer. It is off for every printer until an owner turns it on, and it isn't offered for Prusa printers.

1. Open the printer, press **Settings** and turn on **Bed ejection & continuous printing (trial)**.
2. In the new box on the printer's page, press **New profile** and enter the steps. They are lines of G-code, or macros on a Klipper printer.
3. Press **Eject now** and watch. Do this for a few prints before you let it run by itself.
4. Only then tick **Eject by itself after every finished print**.

A print that failed or was stopped always waits for you.

## Who may do what

An owner sets this under **People**, together with the printers each person may use.

- **Queue:** add, order, change, release and remove waiting jobs, map filament, and work on projects.
- **Control:** stop a print, clear a plate, clear the finished jobs, and change **Match**, the queue's settings and the groups.

Someone with neither only watches. Buttons that you may not use aren't shown.

## Looking back at your prints

| You want to know | Open |
|---|---|
| How the last jobs of the queue ended | **Print** > **Farm overview**, tab **History**: the last 30 jobs |
| How all prints went, whoever started them | **Farm** > **Statistics** |
| What prints cost in a month | **Farm** > **Print reports** |
| How a print looked while it grew | **Farm** > **Timelapses** |
| One print's details, with its photo and video | The phone app, under **Print history** |

**Shop** > **Reports** counts the jobs of the print queue only, not prints sent straight from a slicer.

### Statistics

The top shows all prints together: how many, the success rate without canceled prints, print time, filament, cost and electricity. Below are the newest 200 prints.
**Failure analysis** says why prints failed in the last 30 days, and on which printer and filament.

![Statistics: the totals at the top, and prints by filament and by printer](guide/queue-statistics.jpg)

### Print reports

1. Choose the **Period** and the **Printer**. **Custom range** lets you pick the days.
2. Press **Download PDF**. Your browser's print window opens: choose to save as PDF there.

Your logo is at the top, once you've [added it](guide-first-steps.md#make-it-your-shop). Without one, your farm's name is.

A star after a cost marks an estimate from the filament's weight. A print without a weight has no filament cost. That happens when a file
goes straight from a slicer to a Bambu Lab printer.

### Timelapses

A Bambu Lab printer records its own video when **Record on new prints** is on. For a print sent from a slicer, the slicer's own setting
counts. For other printers the farm takes a picture of each layer, if the printer's page has [a camera](guide-cameras.md). Prusa and
OctoPrint printers get none.

Press a picture to play the video, then **Download** to keep it. The page has no button to delete one.

### Projects

**Farm** > **Projects** keeps the prints of one order or product together, with a list of the parts you need.

1. Press **New project**, type a **Name** and, if you like, the **Target parts**. Press **Create project**.
2. In OrcaSlicer, choose the project in the OpenPrintHQ panel when you send. Each send is kept as a version.
3. Press **Queue a project** on the **Print queue** page to print it.

Press a project to see its prints, its versions and its **Bill of materials**. **Reslice for another printer** makes a new
version for another model. A project can't be renamed or deleted on this page yet.

## If something goes wrong

| What you see | What to do |
|---|---|
| "Waiting for plate confirmation" | Empty the plate, then press **Clear plate** on the printer's page. |
| "No new jobs until ..." | You set **Hours without new jobs**. The job starts after them. |
| **Move up** and **Move down** are gray | Moving works only in the queue's own order. Press **#** at the top of the list, and choose **All printers**. |
| "you have no printers yet" | An owner must pick your printers under **People**. |
| A print has no cost in a report | It has no filament weight. Send it through the queue next time, then the weight is known. |

More messages are in [Make your first print](guide-first-print.md#if-something-goes-wrong).

## Next

- **Hear when a print ends or a job waits for you:** [alerts](alerts.md).
- **Keep spools and slots right:** [Add your filament](guide-filament.md).
- **Let store orders fill the queue:** [Sell what you print](guide-shop.md).
