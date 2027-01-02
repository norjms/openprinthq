# Add your first printer

At the end of this chapter your printer is in the farm. You see its state, its temperatures and, if it has one, its
camera. Nothing is printed yet.

You need a hub that is installed ([Install OpenPrintHQ](guide-install.md)) and you must be signed in as its owner. Only
an owner can add printers.

## Before you start

1. Turn the printer on.
2. Connect it to the same network as the computer that runs your hub. A guest Wi-Fi is usually a separate network, so
   don't use that.
3. Find the printer's network address (also called IP address). It is four numbers with dots, such as `192.0.2.21`. The
   printer's screen shows it in its network settings.
4. If you can, tell your router to always give the printer this address. Routers call this "address reservation" or
   "static lease". When a printer's address changes, the farm loses it.

Then get what your make of printer asks for.

### Bambu Lab

You need the **access code**. This is a short password that lets other programs on your network talk to the printer. You
also need **Developer Mode**.

Without Developer Mode the farm still shows the printer's state and temperatures, but the printer ignores what the hub
sends: Pause, Stop, temperatures, moves and prints. Developer Mode works together with **LAN Only Mode**, which turns off
Bambu's cloud for that printer. The Bambu Handy phone app can't reach it any more. Other printers on your Bambu account
are not affected.

1. On the printer's screen, open the network settings.
2. Turn on **LAN Only Mode**.
3. Turn on **Developer Mode**.
4. Restart the printer.
5. Open the network settings again and write down the access code. Do this last: the code changes each time one of the
   two modes is switched.

The menus differ a little from model to model. If yours has no Developer Mode, its firmware may be older. Go on without it
and do the test under [Check that it works](#check-that-it-works).

### Klipper

Klipper is the software inside many printers, such as Voron, RatRig, the Snapmaker U1 and some Creality models. The farm
reaches it through **Moonraker**, the part of Klipper that answers on the network.

- You need the printer's address. If you open Mainsail or Fluidd in a browser to use the printer, the address is in the
  browser's address bar.
- Moonraker answers on port 7125 unless somebody changed it. A port is like a door number at an address.
- You need an API key only if your Moonraker asks for one. Most don't.

### Prusa

The farm reaches a Prusa printer through **PrusaLink**, which is built into the printer. You need its address and the
PrusaLink password. Both are on the printer's screen under Settings, Network, PrusaLink.

## Add the printer with a scan

This is the best way for every make. For Bambu Lab it helps most: the scan fills in the serial number and the model.

1. In the menu, open **Print**, then **Printers**.
2. Press **Add printer**. While the farm is empty, **Add your first printer** does the same.
3. Go to **Find printers on your network** and leave **All kinds** as it is.
4. Check the network in the box beside it. Take the printer's address and put `0/24` in place of the last number. For
   `192.0.2.21` the network is `192.0.2.0/24`.
5. Press **Scan** and wait until the bar is full.

You now see a line such as "Found 1 Bambu Lab, 1 PrusaLink. Pick one to fill in its details."

6. Press your printer in the list. A form opens with its address filled in.
7. Type a **Display name**. It shows everywhere. You can change it later in the printer's **Settings**.
8. Fill in the rest for your make, as below.
9. Press **Add printer**.

The Printers page opens and shows your printer.

### What to fill in

**Bambu Lab**

- **Access code**: the code you wrote down.
- **Serial number**: filled in by the scan. If it starts with "unknown", replace it with the serial number from the
  printer's screen. Check every character.
- **Model (optional)**: filled in by the scan. If you leave it empty, the farm asks the printer. Its camera, chamber and
  nozzle controls go by the model.

![The form for a Bambu Lab printer, with the network scan at the top](guide/add-printer-form.jpg)

**Klipper**

- **Moonraker port**: leave 7125.
- **API key**: leave it empty unless your Moonraker asks for one.
- **Model (optional)**: type it, such as Voron 2.4 350 or Snapmaker U1. For the U1 this matters: the farm then knows that
  it has four toolheads.
- There is no button that changes the tool yet. To do it from the hub, open the printer's page and type `T0`, `T1` and so on
  in **Klipper console**.

**Prusa**

- **Display name**: the scan puts in "PrusaLink at" and the address. Replace it with a name of your own.
- **PrusaLink password**: on the printer under Settings, Network, PrusaLink. The page tells you when it is wrong.
- **Model (optional)**: type it, such as Prusa MK4S.

## Add a Klipper or Prusa printer by hand

Use this when the scan doesn't find the printer but you know its address.

1. Open **Print**, **Printers** and press **Add printer**.
2. Choose the **Manufacturer**.
3. Choose the **Model**. If yours isn't there, open **Or browse by platform** below and press **Klipper · Mainsail /
   Fluidd** or **Prusa (PrusaLink)**.
4. Type a **Display name**.
5. Type the **IP address or host name**. A name that ends in `.local` often doesn't work here. Use the number.
6. Klipper: leave **Moonraker port** at 7125. Prusa: type the **PrusaLink password**.
7. Press **Add printer**.

The farm first checks that the printer answers and takes the key or password, then saves it.

For a Bambu Lab printer that the scan doesn't find, pick the maker and model in the lists at the top of the page and type
the other fields yourself.

## Check that it works

1. On the Printers page, look at the label on your printer. It should say **Ready** within a minute.
2. Press the printer's name. Its own page opens.
3. Look at the temperatures under **Control**. They should be the same as on the printer's screen.
4. Look at the picture. It should say **Live view**. A printer without a camera says **No camera**, which is fine.

For a Bambu Lab printer, also check that it obeys:

5. Look for a message at the top of the page. If it starts with "This printer is not in Developer Mode", go back to
   [Bambu Lab](#bambu-lab) above.
6. Point at the numbers after a slash until the hint says "Set the bed target". Press that number, type `40` and press
   Enter. The printer's own screen should show 40 as the bed's target.
7. Press the x in that row to turn the heat off again.

If the bed's target doesn't change on the printer, it ignores the hub. Turn on Developer Mode before you go on, or your
first print will not start.

On a Prusa printer the page also shows moves, temperatures and a G-code console. They don't work there, because PrusaLink
doesn't accept them. Set those on the printer's screen.

## If something goes wrong

| What you see | What to do |
|---|---|
| "No printers answered on this network." | Check that the printer is on and that the network in the box fits its address. Then try by hand. |
| "... is not a network" | Write the network with a slash, like `192.0.2.0/24`. One address on its own works too. |
| "The printer turned the access code away." | Bambu Lab. Read the access code from the screen again, since it changes when a mode is switched. |
| "The printer didn't answer." | Bambu Lab. Check that the printer is on and that the address is right. **Add anyway** is for a printer that is off right now. |
| "The printer takes the access code, but sends nothing for this serial number." | The serial number is wrong. Compare it with the printer's screen, character by character. |
| "The printer answers, but it doesn't accept this password" (or API key) | Prusa, OctoPrint, Klipper or Duet. Copy the password or key again. |
| "Printer with this serial number already exists" | This Bambu Lab printer is in the farm already. |
| The address "didn't answer as" one kind, "It does answer as:" another | The kind was wrong. Press the button it offers, such as **Use Klipper (Moonraker) on port 7125**. |
| "or as any other printer connection. Check the printer is on and the address is right." | Nothing answers at that address. Correct it and press **Add printer** again. Don't use **Add anyway** for this. |
| A Bambu Lab printer goes **Offline** after you switched a mode on its screen | It has a new access code. Open the printer, press **Settings** and type the new one under **Name and connection**. |
| **Offline** after the printer's address changed | Open the printer. The page looks for it on the network. Bambu Lab and Klipper printers are recognized and offered as **Relink to** the new address. For other makes it lists the printers of that kind that aren't in the farm yet, and you say which one it is. You can also type the new address there. |
| "The printer refused a command" | Bambu Lab. A command from the hub, or from an app such as Bambu Studio, could not be verified. The hub tells you only when the printer still says so after half a minute. Try again what you pressed. If it stays, open the printer's page and read the message at the top: without Developer Mode, the hub may not be able to control this printer ([Bambu Lab](#bambu-lab)). If you use Bambu Studio or Bambu Handy too, update them. |
| "Camera not answering" on a Bambu Lab printer | Press the eye button above the picture if it is crossed out. If the printer has a setting **LAN Only Liveview**, turn it on. |

Name, address, access code, password and model can be changed later: open the printer, press **Settings** and look under
**Name and connection**. Leave the access code or password empty to keep the saved one.

## Which printers have been tested

The **Add printer** page writes **not tested yet** behind every brand that nobody has run with OpenPrintHQ on a real
printer.

| Printer | Tested? |
|---|---|
| Bambu Lab | Yes, on real printers: H2C, H2D, H3C and P3C. Other models connect the same way. |
| Snapmaker U1 (Klipper) | Yes, on a real one. |
| Prusa | Yes, on a real MK4S, through PrusaLink. Other models with PrusaLink connect the same way. |
| Other Klipper printers, such as Voron, RatRig and Creality | Not tested yet. They connect the same way as the U1. |
| Anything through OctoPrint | Not tested yet. |
| Duet, FlashForge and MKS | Not tested yet. |
| Older Snapmaker: A series, Artisan and J1 | Not tested yet. It asks you to tap Allow on its screen, and asks again after the hub restarts. |

You can add a printer that is marked. Compare its temperatures in the hub with the printer's own screen, try Pause and Stop on
a small print, and stay beside it for the first one.

Elegoo Centauri printers and Anycubic Kobra 2 Pro, 3, S1 and X printers are in the list of models, but the farm can't use
their own network connection yet. The page says so when you pick one.

## Notes, groups and removing a printer

- To leave a note for others, open the printer, press **Settings**, type under **Note** and press **Save**. To send jobs to
  "any of these printers", make a group with **Groups** on the Printers page.
- To remove a printer, open it, press **Remove printer**, then **Remove** with its name. Its print history stays and its
  waiting jobs are free for another printer. Its maintenance log and its smart plug settings are deleted. Nothing changes
  on the printer itself.

## Next

- [Add your filament](guide-filament.md)
- [Make your first print](guide-first-print.md)
