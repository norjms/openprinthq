# Alerts

Every alert the hub raises is kept in an inbox (`services/alert_inbox.py`, table `alert`), whichever channels it went
to. A notification, an email or the bell opens the alert at `/alerts/{id}`: what happened, **Fix it** and
**Dismiss**. Repeats of the same problem update one alert (`ref`). An alert closes itself when its problem goes away
(the job stops waiting for filament, the printer becomes ready); updates that need nothing close after a day, and
anything left open after two weeks.

## Cleared where it shows

The words that say a plate needs clearing, or that name an alert, an error or an alarm, are a button everywhere. They open a small
menu with the steps for it (`StatusMenu` in `ui/`; what it offers is in `printerMenu.js` and `alertMenu.js`, and
`lib/screens/status_tap.dart` in the phone app). The step that is about the words comes first: an error is cleared before the plate
under it. Clearing a plate takes that second press, because the next job can start at once. A button that is named **Clear plate**
acts at once.

| Where | What a press does |
|---|---|
| Farm overview: the line of printers on top, Printers, Cameras, one camera over the whole window, Timeline | The printer's menu |
| Farm overview, Alarms | Clears that one alarm |
| The bell, and the rows on Alerts | The alert's menu: clear the plate, the guided ways that need no answer, Dismiss |
| Models: the Printers card | The printer's menu |
| The farm's Overview, Printers, a printer's page, its camera, and the reason a job waits in the queue | The printer's menu |
| Send to hub in the desktop slicer (0.2.0), and OpenPrintHQ's panel in the slicer in the browser | The plate |
| Phone and tablet: Home, Printers, Cameras, one camera, the queue board | The same steps, on a small page |

Not there, and why:

- **Apple TV:** nobody is signed in at a TV, and its key may only look. It says which plate to clear.
- **Lock screen and widget:** a tap opens the app, so that a locked phone in a pocket can't start a print.
- **Use another printer:** the printers listed there are choices for a job. A press picks one.
- **A sensor past its limit, an open door, a slot without a spool:** still so after a click. The menu says what ends it.

The hub decides who may do it, not the page: `farm_control` for plates, alarms and most guided ways (each way says `allowed`). Someone without it sees the words
and what they mean, without the button. Clearing a plate anywhere closes the alerts about it within the same request
(`farm.plate_cleared`), and every open page shows it at its next refresh.

## Guided fixes

| Alert | Ways to fix it |
|---|---|
| Filament doesn't match (`waiting_filament`) | Use what is loaded (the mapping page, reslicing for another material); load the right filament and check again; the hub has it wrong (tell a Bambu printer what is in a slot); use a different file (the model); run it on another printer; order filament (onto the shopping list); cancel the job |
| Jobs waiting on a printer that isn't ready (`waiting_ready`) | The plate is clear (pass the plate check, or set ready); something is wrong with the last print (fail the check, reprint); use another printer (move the waiting jobs) |
| A print finished (`print_done`), however it was started | The print is good and the plate is clear (pass the plate check); something is wrong with the print (fail it with a reason, reprint if wanted) |
| A print failed or stopped (`print_failed`) | Clear the plate and print it again; clear the plate without reprinting; look at the printer first |
| The camera saw a failure (`failure_detected`) | It looks fine (a paused print resumes); pause it while I look (the alert stays open); stop the print |
| Printer alarm (`alarm`) | try again and go on with the print (the step the printer has for that error); clear the alarm; stop alerts for this code on this printer; stop the print; open its maintenance task |
| Printer went offline mid-print (`printer_offline`) | Check again; take it out of service; send its waiting jobs to another printer. Closes by itself when the printer is back online and its print goes on. When the print didn't go on (a power cut), it says so and offers: resume (the printer's own step for a paused print, or a Klipper printer's own macro for it), print it again, stop it, or leave it |
| Maintenance due (`maintenance_due`) | Done (with notes; parts come out of stock); not needed this time (its plan counts from now); take the printer out of service while I do it (back in service when marked done) |
| Filament running low in a printer (`filament_low`) | Add it to the shopping list (one roll of the very same filament); the roll is used up (archive it: it leaves the stock and its slot, and the archive can put it back); dismiss for good (never again for this roll); open the farm's Filament page |
| Printing from a slot without a spool (`spool_missing`) | None here: it opens the farm's Filament page, where the spool is set |
| Sensor past its limit (`sensor_alert`) | None here: it opens the farm's sensors, and closes after a day |
| Order couldn't go to the farm (`order_problem`) | Try again; open the order |
| Order may ship late (`order_late`) | Print it sooner (high or urgent priority); move the due date (1, 2, 3 or 7 days); open the farm timeline |
| Custom print to review (`quote_ordered`) | Approve it; refuse it (with a reason for the customer); look at it first |
| An update is ready (`update_ready`, from the installer) | OpenPrintHQ itself: open Settings, Updates and backups (`docs/updates.md`). Another part, such as OrcaSlicer: open the installer's update page (`/manage`, on a computer). Or not now |
| A nightly backup failed (`backup_failed`, from the installer) | Open the installer's Backups page (`/manage/#backups`, on a computer), which says why and can try again. Or not now. Closes by itself with the next good backup. When it fails during quiet hours, it is sent when they end, if it is still open then |

Filament and ready have their own screens in the web dashboard and the app. The others are described by the hub
(`services/alert_fixes.py`): `GET /alerts/{id}` answers `context.kind = "guided"` with a summary, photos, the
printer whose camera to show, and the ways to fix it, each with its button, the values it asks for (a choice, a
text or a switch), whether it asks first, and why it can't be used right now. `POST /alerts/{id}/do/{way}` with
`{"values": {...}}` carries one out and answers `{message, closed, alert}`. A way that only opens
a page has `open` (`web` path, `app` place) instead. Most ways take the permission "Print farm: Control" (`farm_control`). Archiving a roll takes `inventory`; the
shopping list and "Dismiss for good" take any permission besides `view`. Each way has `allowed` for who asks, and `off` says why not.

Alerts close by themselves when the problem goes away elsewhere: a plate check done on the farm page, an alarm the
printer no longer reports (the farm waits 30 seconds, since some errors come and go, and the hub compares with its list every 30 seconds), a printer back online, a maintenance task done or dismissed, an order sent to the farm, a quote
approved or refused, a print that ends after the camera saw a failure.

Updates (print started, order shipped, ...) have no fix: **Fix it** opens the page where they are dealt with.

## Prints that end

Every print that ends is told, with the camera's picture: a job of the print queue, one sent from a slicer, and one started
at the printer. Each gets a plate check too. A print that was no job of the queue has no file here, so its plate check offers
no reprint. With **Open a plate check when a print ends** turned off the alert goes out all the same; it closes when the
next print starts on that printer, a finished one after a day. The sound in the browser follows the same prints.

This needs the farm's link to the hub (the signed webhook, `docs/farm.md`). It stands in Settings, Alerts, under Other
ways to get alerts as **This hub**, and can't be deleted there.

## A print started again at the printer

Printers can print a file again from their own screen. The hub takes that as proof that the plate was cleared: the plate check
and the alert of the print before close, however soon the next one started. The new print gets its own when it ends.

## A slot without a spool

The filament can be changed at the printer, and a print can be started there. When a print feeds from a slot no spool is set for,
the hub makes a yellow alert as it starts: the spool set before the print ends is the one its filament is taken off. The alert
closes when a spool is set there. If none was, a second one says at the end that the print's filament was not counted. For a
Klipper, Prusa or OctoPrint printer it is made when the printer has no spool at all. A farm that sets no spools anywhere never
gets it. Code: `services/no_spool.py`; the farm's event is `print_missing_spool_assignment`.

## A roll that runs low

A loaded roll with less than 150 g left makes an alert, unless a sealed roll of the same filament is on the shelf. The grams are
under Settings, Printing. It is told once: again only when the roll was filled in between, or another low one is set for the slot. It closes by itself when
there is enough again or the roll leaves the printer.

- **Add to shopping list** puts one roll on Shop, Shopping list, with who asked for it, and closes the alert.
- **Archive the roll** asks first. The roll leaves the stock and its slot and keeps its history. Filament, **Archive** has **Put back in stock**.
- **Dismiss for good** ends it for that roll, for everyone, whatever is left on it. Settings, Printing, **Warnings during a print** lists
  these rolls with **Alert again**. A roll that is archived or deleted leaves that list.
- **Dismiss** closes it this time.

"Filament low" under Settings, Alerts, Print events to other services is the farm's own message with its own limit, in percent. It doesn't
know which rolls were dismissed here. Code: `services/filament_stock.py`, `services/alert_fixes.py`.

## An open door

A printer with a sensor in its door (Bambu Lab's X1 series, for one) says when it stands open. The hub makes a yellow alert when that lasts
5 minutes while ABS, ASA, PC, nylon, PPA or PPS prints, and closes it when the door is shut or the print ends. The
minutes and the filaments are under Settings, Printing; 0 minutes turns it off. A printer without the sensor, or
one that doesn't say what it is printing, never makes this alert.

## What reaches each person

`/alerts?tab=choices` (and the app's Settings): each person turns kinds on or off for their own phone and email,
in four groups (problems, needs you, print updates, orders). The inbox still lists everything. Which channels each
kind can use at all is the team setting under Settings, Alerts. The choice counts for the hub's alert list too:
someone on it who turned a kind off gets no mail about it, and nobody gets the same alert by mail twice. Without a mail
server (`HUB_SMTP_HOST`) no alert can come by email: the page says so, and the log names who got nothing.

## API

The same routes under `/api` and `/api/mobile/v1`: `GET /alerts?state=open|closed|all`, `GET /alerts/counts`,
`GET /alerts/{id}` (with `context` for its fix), `POST /alerts/{id}/dismiss`, `POST /alerts/{id}/fixed`,
`GET/PUT /alerts/choices`, `POST /alerts/{id}/want-filament`, `GET /alerts/filament-wanted`,
`DELETE /alerts/filament-wanted/{index}`, `GET /farm/jobs/{id}/why`, `POST /farm/jobs/{id}/move`,
`POST /farm/printers/{name}/slots/{tray}/filament`. Push notifications carry the alert's id (`a`).
The inbox is one for the whole team, so dismissing, marking fixed and the shopping list take a permission besides
`view`: a Viewer gets 403. Moving a job takes `farm_queue`, a slot's filament and most guided fixes `farm_control`.
