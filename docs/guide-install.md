# Install OpenPrintHQ

At the end of this chapter OpenPrintHQ runs on a computer in your shop, and you open it in a browser. The part you open every day is called the hub. The OpenPrintHQ installer, a web page that asks you questions, sets it up. Read this chapter once before you start.

The installer is free for your own hub, or to help a friend with theirs. You need no license key and no account with us. Paid setup and hosting for others aren't included: for those, [install by hand](install-by-hand.md).

## What you need

**A computer that stays on**, such as a small PC, a server or a virtual machine:

| | At least | Better |
|---|---|---|
| Processor | 64-bit Intel or AMD (amd64), or 64-bit ARM (arm64) | |
| Free disk space | 20 GB | 50 GB or more |
| Memory | 2 GB | 4 GB, plus 1.5 GB for each desktop app open |
| Ports 80 and 443 | Free: no other web server on this computer | |

**Linux with Docker.** Docker is a program that runs other programs in separate boxes called containers. You need Docker Engine 24.0 or newer and its Compose plugin 2.20 or newer. [Docker's install page](https://docs.docker.com/engine/install/) covers both. Docker Desktop is not supported.

**An address that stays the same.** Reserve it in your router's settings (a "DHCP reservation"). This guide uses 192.0.2.10; put your own in its place.

## Decide where people will use the hub

Decide this before you install. You can change the hub's name later, but not from one of these to the other.

### Only at home or in the workshop

You need no domain. Pick a private name, such as `hub.home.arpa`. Then:

- Each device must learn where that name is. DNS is the address book that turns names into addresses. You add the name to your router's DNS, or to a small file on each computer.
- Each device must also trust the hub's certificate, the proof that it is talking to your hub. You install it once per device.

The phone app works with such a hub while the phone is on your network. Install the certificate on the phone too, and on Android use app 0.34.3 or newer. This was tried with simulated phones only so far.

### Away from home too, over the internet

- You need a domain you own, such as `example.com`. The hub gets a name under it, such as `hub.example.com`.
- That name must point at your internet connection's public address.
- Your router must forward ports 80 and 443 to this computer ("port forwarding"). If your internet provider gives you no public address of your own, as is common on mobile internet, choose home only.

If your domain's DNS is at Cloudflare, a free service, the installer creates the DNS record and gets the certificate for you. With another DNS host, add an A record there yourself first: the hub's name, pointing at your public address.

**What the internet can see then.** Only ports 80 and 443 answer, and nearly every page and request there asks for a sign-in first. These answer without one:

- the sign-in page, the page where people get the phone app, and your hub's logo
- the first step of connecting a phone, a TV or a computer, which leads nowhere without a code from your hub
- invitations and pictures sent to a store, each by a long address nobody can guess
- notices from your stores and the farm, which the hub checks before it believes them
- the farm's numbers for a dashboard, and OpenPrintHQ Link: both only with their key

**If you already run a reverse proxy,** keep it: choose that in the installer, and it shows the lines to add. Your certificate can be of any kind.

## Start the installer

Do these steps on the Linux computer, in a terminal.

1. Check Docker:

   ```sh
   docker --version
   docker compose version
   ```

2. Paste this whole block and press Enter:

   ```sh
   sudo docker run -d --name artisanhub-manager --restart unless-stopped \
     -p 18367:18367 \
     -v artisanhub-manager:/data \
     -v /var/run/docker.sock:/var/run/docker.sock \
     -e AHI_HOST_COMPOSE_VERSION="$(docker compose version --short)" \
     -e AHI_HOST_ADDRESS="$(hostname -I | cut -d" " -f1)" \
     ghcr.io/norjms/openprinthq-installer:latest
   ```

3. Ask for your sign-in link:

   ```sh
   sudo docker logs artisanhub-manager 2>&1 | grep "Sign in" | tail -1
   ```

4. Copy the whole link, with everything after the `#`, and open it in a browser on the same network. It works once, within 24 hours.

You should see **License agreement**. If the page does not open, check that the link holds this computer's address. Never forward port 18367 on your router: it is for your own network only.

## Answer the questions

1. Read the agreement and tick **I have read the ... and accept it**. If you are helping a friend, this step is theirs: the owner of the computer accepts the agreement.
2. Press **Accept and continue**. The computer must be online for this.

### Your hub

3. Choose **Step by step: choose each part**, which we recommend for a first install. **Express: everything, from one page** also installs a web store and email. It needs three things ready beforehand: a name for the store, a Cloudflare token, and a key from Resend, a service that sends email.
4. Fill in **Your shop's name**.
5. Under **Where will people use the hub?**, pick what you decided.
6. Fill in **The hub's name**.
7. Press **Continue**.

### Check this machine

8. Press **Run the checks**. Leave the printer's address empty; you add printers later.
9. Read each line. You can go on with **Warning**, not with **Failed**. A warning about port 80 or 443 must be fixed too.
10. Press **Continue**.

### Components

11. Under **What does your shop make?**, tick any other craft you do. You can change this later.
12. Choose **Install it for me** for the database, the reverse proxy (the hub's front door), OpenPrintHQ Farm, and Spoolman (the filament inventory).
13. For **Store**, choose **Skip it**, unless you want the installer's own web shop.
14. For OrcaSlicer and the other desktop apps, choose **Not now**. You can add them later.
15. For **Email**, choose **Send with Resend**, **My own mail server** or **Not yet**. Without email, the hub cannot send you a link when you forget your password.
16. Press **Continue**.

**Choose the store and email now if you want them.** The installer cannot yet add either to a finished hub. A WooCommerce shop you already have can be connected at any time. So can a Shopify or Etsy shop, as a preview: both were only tried with pretend shops so far.

### Create these accounts first

17. Make the accounts marked **Needed**, as the page describes. **Optional** ones can wait, but do Cloudflare now if you use it, and keep its token at hand.
18. Press **I have them, continue**.

### Guide and verify

A card says **Passed** when its answer is good.

19. In **Your login**, choose a username, your name, your email and a password of at least 12 characters. This one login opens everything. Keep it in a password manager.
20. Press **Verify**.
21. If you see **Let the installer manage your DNS at Cloudflare**, paste the token and press **Verify**. Without Cloudflare, press **Do this later**.
22. If you chose email, fill in its card and press **Verify**.
23. In **Choose where backups go**, type a folder such as `/srv/openprinthq-backups`. A folder on another disk is safer.
24. Type a **Backup passphrase** twice, at least 12 characters. Write it down somewhere else: nobody can open a backup without it.
25. Press **Verify**.

Everything is in the backups, your model files too. [Back up your hub and get it back](guide-backups.md) says how to use one.

## Before you press Install

1. In **What will be installed**, read **The hub's name** twice, letter by letter, and **Where the hub is used**. If the install fails because of either, the same page lets you correct both.
2. **Internet without Cloudflare:** if a box says the name "has no DNS record yet", fix that first. With Cloudflare the box is normal, since the installer makes the record.
3. **Home only:** make the name known now. In your router's settings, add a local DNS entry (also called a static DNS entry or host override): your hub's name, pointing at 192.0.2.10.

If your router has no such setting, add this line to each computer's hosts file, with your own address and name:

```text
192.0.2.10 hub.home.arpa
```

The file is `C:\Windows\System32\drivers\etc\hosts` on Windows and `/etc/hosts` on Mac and Linux. Saving it needs administrator rights. Phones need the router.

## Install

1. Press **Install**.
2. Watch the list. Each phase goes from **pending** to **running** to **done**.
3. If a phase says **failed**, read the red box under it, fix what it names, and press **Try again**. Finished phases are not repeated.

When everything is done, the page says **OpenPrintHQ is installed** and shows your hub's address. On another computer the installer's page closes to the network at that moment, so a reload then reads "This installation is run from ...". That is how it should be.

## Open the hub

**Over the internet:** open your hub's address, such as `https://hub.example.com`, and sign in with your login.

**Home only:** install the certificate first.

1. On the Linux computer, open the installer's page again for 30 minutes:

   ```sh
   sudo docker exec artisanhub-manager /app/artisanhub-manager signin-link --direct
   ```

2. Open the link it prints on your other computer.
3. Choose **Names and certificates** on the left.
4. Under **Trust this installation on your devices**, press **Download the certificate**.
5. Open the line for your device, such as **Windows** or **iPhone and iPad**, and do what it says.
6. Copy the same file to your other devices and repeat step 5 on each.
7. Close the browser, open it again, and go to `https://hub.home.arpa` with your own name. Sign in.

You should see the hub, with no security warning.

## Finish

From now on the installation's settings are at your hub's address followed by `/manage`, such as `https://hub.example.com/manage`. Bookmark it.

1. Open that address. You see **Overview**, with **Still to do**.
2. At **Sign in to the hub**, press **Verify**.
3. If you see **Check the hub from outside your network**, press **Verify**, open the address it shows on a phone with Wi-Fi off, and press **Verify** again.

It should now say "Nothing. Everything is checked."

## If something goes wrong

| What you see | What to do |
|---|---|
| "That sign-in link does not work." | Make a new link: `sudo docker exec artisanhub-manager /app/artisanhub-manager signin-link` |
| "This machine does not meet the minimum requirements yet." | Fix the lines marked **Failed**, then run the checks again. |
| "Ports 80 and 443 must be free ..." | Run `sudo ss -ltnp` to see what uses them. Stop that program, go **Back** and run the checks again. |
| "The license agreement could not be accepted ..." | Check that the computer is online, then try again in a few minutes. |
| "Docker could not download a container image." | Check the internet connection and the free disk space. Press **Try again**. |
| "The hub's name has no DNS record ..." | Add an A record for exactly that name, pointing at your public address. Then press **Try again**. |
| "The proxy could not get a public certificate for the hub's name." | Check the A record, and that your router forwards port 80 to this computer. Press **Try again**. |
| The browser cannot find the server | That device does not know the name yet. Check the router's DNS entry or the hosts file. |
| The hub opens on mobile data but not on your own Wi-Fi | Add the hub's name to the router's local DNS, pointing at 192.0.2.10. |

**You typed the wrong name and the install failed.** Press **Back** until you see **Your hub**, correct the name and go on again. If there is no **Back**, the hub was already set up: under **The hub's name** on the same page, choose where people use the hub, type the right name and press **Correct it and carry on**.

## Next

[Sign in and look around](guide-first-steps.md)
