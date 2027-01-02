# Back up your hub and get it back

At the end of this chapter your hub makes a backup every night, you know what is in it, and you know how to get your
hub back from one.

A **backup** is a copy of your hub, kept somewhere else. Everything is in it: the orders, printers, spools, people and
settings, the pictures, and the model files. It is encrypted with a **passphrase** that you choose. Nobody can open a
backup without that passphrase, so write it down and keep it away from the hub.

You need a hub that is installed ([Install OpenPrintHQ](guide-install.md)) and you must be its owner.

## Choose where backups go

If you did this during the installation, go on to the next part.

1. In the hub, open **Settings**, **Updates and backups**, and press **Open the installer**. It is the same page as your
   hub's address followed by `/manage`.
2. Sign in there. On **Overview**, find **Choose where backups go**.
3. Type the place under **Where backups go**. The table below says which places work.
4. Type a **Backup passphrase** twice, at least 12 characters.
5. Press **Verify**.

| Place | What to type | Good for |
|---|---|---|
| A folder on another disk or a network share | `/mnt/nas/openprinthq-backups` | Most shops. The share must be mounted on the hub's computer. |
| A storage bucket (S3) | `s3://my-bucket/openprinthq` | A copy outside your building. It asks for two keys. |
| An SFTP server | `sftp://user@backup.example.com:22/openprinthq` | A server you already rent. It asks for a password. |

A folder on the hub's own disk works too, but it is lost together with the disk.

## What a backup holds

Open **Backups** on the same page. Under **What a backup holds** you see two lines.

- **The hub itself**: always. Its databases, sign-ins, keys, pictures and timelapses, and the settings of the desktop
  apps.
- **Model files**: your STL, 3MF and G-code files. On unless you turn it off. The first copy takes the longest, because
  all of them are copied. After that only new and changed files are.

With **Model files** off, a restored hub still lists every model, but its files are missing. Turn it off only if you
keep the files somewhere else.

## Check that it works

The backup runs every night after 3:00. Look once, the next day: **Last backup** says **Done**, with its name and size.
To make one now, press **Back up now**.

When a backup fails, the hub tells you with an alert in the morning. The alert opens the Backups page, which says what
went wrong and what to check. The next good backup closes the alert.

The last 7 days and 4 weeks are kept. Older ones are removed by themselves.

## Go back to an earlier day

This puts the hub back as it was when the backup was made. What was added since then is gone, except model files, which
always stay.

1. On the **Backups** page, press **restore from a backup**.
2. Under **Where the backup is**, type the place. Press **List the backups there** and choose one. The date and time
   are in its name.
3. Type the **Backup passphrase** and press **Check the backup**. A large one takes several minutes. Nothing has changed
   yet.
4. Read what comes back and what is replaced. Turn on **Replace everything listed above**.
5. Press **Restore**. The page shows how far it is.

## Move the hub to another computer

1. Install OpenPrintHQ on the new computer, up to the first page of the setup. Use the newest installer: an older one
   refuses a backup from a newer hub.
2. Press **Restoring from a backup instead?**
3. Follow steps 2 to 5 above. If the hub gets another name, type it under **The hub's name**.
4. Switch the old computer off before you print. Two hubs that run at the same time could both send jobs to the same
   printers.
5. Point the hub's name at the new computer in your DNS or router, as you did for the first installation.

## Take OpenPrintHQ off a computer

There is no button for this. [Removing OpenPrintHQ](https://github.com/norjms/openprinthq-installer/blob/main/docs/removing.md)
has the commands, and says what each one deletes. Make a backup first if you want to keep anything.

## When it goes wrong

| What you see | What to do |
|---|---|
| "The backup passphrase is wrong." | Check capital letters and spaces. Without the passphrase the backup cannot be opened by anyone. |
| "There is not enough free disk space for the backup." | The details say how much is needed and where. Free some space, then press **Back up now**. |
| "The copies of your model files are no longer at the backup place." | The backup disk or share is most likely not connected. Connect it, then press **Back up now**. |
| "This backup was made by a newer version of OpenPrintHQ than this installer." | Install the newest version on this computer, then restore again. |

## Next

[Keep a second computer ready](https://github.com/norjms/openprinthq-installer/blob/main/docs/standby-server.md) that can
take over when the first one breaks.
