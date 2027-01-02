# Look after your printers

At the end of this chapter you know what each printer needs and when, whether its firmware is up to date, how to switch it
off from the hub, and how to get a message when a dry box gets damp.

Looking is open to everyone who may see the farm. Changing anything here needs the permission "Print farm: Control".

## Maintenance

Open **Print**, **Farm overview**, **Maintenance**.

Every printer comes with standard tasks, such as cleaning the plate every 25 print hours. They show under **Recurring plans**
within an hour after you add the printer, or at once when you press **Sync with the farm**. When one is due, a task opens under
**Open work orders** and you get an alert.

1. Do the work.
2. Press **Done**. The task moves to **History** and its count starts again.

If you don't need it this time, press **Skip**. The task closes and comes back when its interval is up again. The plan still
shows when it was last really done.

Print hours count every print the farm has seen: from the queue, from a slicer, and started at the printer.

### A plan of your own

1. Press **Add a plan**.
2. Pick the printer and type the task.
3. Fill in the print hours, the days, or both. The first one that is up opens the task.
4. Press **Save plan**.

The interval of a standard task can't be changed. For another interval, press **Edit** on it, untick **Active**, and add a plan
of your own.

### Out of service

Press **Out of service** on a task when the printer must not get a job until you are done. A print that is on goes on. The
printer comes back when you press **Back in service** or **Done**.

### A used printer

Some printers don't tell how many hours they have printed. Open the printer, then **Settings**, **Hardware**, type the number
under **Print hours** and press **Set hours**.

## Firmware

Open **Print**, **Printers**, **Firmware** and press **Check firmware**. Each printer's line says **Up to date**, names the newer
version, or says why it can't tell.

The hub doesn't install firmware on a printer. Use the printer's own screen. For a Prusa printer:

1. Press **Get the file**.
2. Copy the file to a USB stick.
3. Put the stick in the printer and restart it. The printer asks before it installs.

## Power

You need a smart plug that runs **Tasmota**. Other kinds can't be added on a page yet.

1. Open the printer and find **Power**.
2. Press **Link smart plug**.
3. Type a name and the plug's network address.
4. **Auto power-off after a print** is ticked. Untick it if the printer should stay on.
5. Press **Add plug**.

The panel shows whether the printer is on. If the plug measures, it shows the watts too, and each print's electricity goes into
its cost. Set your price in **Settings**, **Costs**, **Currency and electricity**.

**Turn off** always asks first. While the printer has a print on it, or its nozzle is still hot, it says so. Cutting the power
then ends the print, and the hot nozzle's fan stops too.

## Sensors

A sensor can watch a printer's enclosure or a dry box. It comes from Home Assistant, an ESPHome device or an MQTT broker.

1. Open **Settings**, **Sensors**, press **Connections**, and fill in the one you use.
2. Press **Add a sensor**, and pick the printer or place it belongs to and the value to read.
3. Type a limit under **Alert above** or **Alert below**.
4. Tick **Send a notification when it begins** and press **Save**.

When the value goes past the limit, the hub's **Alerts** shows it and your phone gets it. Which channels get it is under
**Settings**, **Alerts**, in the line **Sensor past its limit**. You get one message each time it goes past the limit, not one
for every reading. The hub can't clear this alert for you: the sensor has to read within its limit again. **Dismiss** only takes it
off the list.

For a printer's sensor you can also tick **Hold this printer's jobs until it is over**.

## The computer your hub runs on

**Settings**, **This installation** shows its processor, memory and disk under **How the machine is doing**. Its own updates and a restart are on the installer's page:
open **Settings**, **Updates and backups** and press **Open the installer**. Do it when nothing prints, right after a backup.

## When something goes wrong

| You see | Do this |
| --- | --- |
| The maintenance page says **No plans yet** | Wait an hour after you connected the farm, or press **Sync with the farm** |
| A task is due that you did already | Press **Done** on it. A task done at the printer only is not known to the farm |
| **unreachable** beside **Power** | The plug has a new network address, or no power. Look at it, then remove it and link it again |
| **Turn off** is refused | The printer has a print on it. Press **Turn off** again and read what it says before you go on |
| A sensor never sends a message | It needs a limit and **Send a notification when it begins**. It only sends when it goes past the limit, not when it was past it already |
