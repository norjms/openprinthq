# Sign in and look around

At the end of this chapter you know your way around the hub, printer trouble reaches your alerts, and the first settings are done. You need a finished installation ([Install OpenPrintHQ](guide-install.md)) and the login you chose there.

## Sign in

1. Open your hub's address in a browser, such as `https://hub.example.com`.
2. Type your **Username** and **Password**.
3. Turn on **Keep me signed in** if this is your own computer. You then stay signed in for 30 days. Without it you are signed out after 2 hours away, and after 12 hours in any case.
4. Press **Sign in**.

You should see **Models**, with "No models yet". That is right for a new hub.

![The hub's first page: the menu on the left and the models beside it](guide/hub-home.jpg)

## Find your way

The menu is on the left. **Search or jump to** at its top finds any page: type part of its name.

| Group | What it is for |
|---|---|
| **Print** | Your printers right now: **Farm overview**, **Printers**, **Cameras**, **Print queue**, **Filament** and **Slicing** |
| **Farm** | What happened and what belongs together: **Projects**, **Statistics**, **Print reports**, **Timelapses**, and **Farm settings** |
| **Library** | Your designs: **Models**, **Add model**, **Find models**, and **Licenses**, which says what you may sell |
| **Shop** | Selling: **Orders**, **Quotes**, **Inventory**, **Shopping list** and **Reports** |
| **Admin** | Running the hub, see below |

Laser Crafting, Sublimation and Graphic Art have groups of their own, if you turned those crafts on.

Slicing means turning a model into G-code, the instructions a printer follows. The **Slicing** page may say "No slicer service is set up". That is normal on a new hub, and you do not need that page for your first print. [Make your first print](guide-first-print.md) shows the way that works.

Under **Admin** you find:

- **Sync health**: work the hub does in the background, and what failed.
- **People**: who can sign in and what they may do.
- **Connections**: other services, such as a WooCommerce shop. Spoolman, which keeps your filament list, is already connected.
- **Devices**: phones, TVs, the browser add-on and the desktop app.
- **Settings**: how the hub looks and works.

At the top right are three round buttons. The question mark opens **Help**. The bell shows what needs you. The one with your initials has **Change password** and **Sign out**.

## Let printer trouble reach your alerts

Do this once on every new hub. Until you do, a printer error or a printer that drops off the network does not become an alert.

1. Open **Admin**, **Sync health**.
2. On the card **Run now**, press **Set up connected apps (farm webhook, starter categories)**.
3. Look at the table. A row named **setup.run** appears.
4. Wait until its state says **done**.
5. Click the row. You should see `"farm_webhook": "created"`. If it says `"exists"`, it was already done.

If the state says **failed**, press **Retry** on that row.

Even then, only prints that go through the hub's print queue make an alert when they finish. A print you start at the printer, or send from a slicer on your computer, does not.

## Set your time zone for alerts

The hub is quiet at night: from 22:00 to 07:00 it sends only urgent alerts to phones and email. Those hours go by the time zone under Settings, General. A new hub takes it from the browser of the first person who may change settings.

1. Open **Print**, **Farm overview**.
2. Choose the tab **Settings**.
3. Scroll down to **Alerts**.
4. Type your **Time zone**, such as `America/New_York` or `Europe/London`, and press Tab.
5. Change **Quiet hours from** and **to** if you like.

You should see "Saved" after each change. The bell shows every alert, quiet hours or not.

![The Alerts card on Farm overview, Settings: one row for each event and a box for each way to be told](guide/alert-settings.jpg)

## Make it your shop

1. Open **Admin**, **Settings**, and choose the tab **Shop and crafts**.
2. Under **Your shop's logo**, press **Upload a logo**. It must be an SVG or PNG picture, wide rather than tall, at most 256 KB. The phone app shows it. The hub's own pages show your shop's name.
3. Under **Crafts**, turn on what your shop does. A craft that is off stays out of everybody's menu. Laser Crafting's tools come from the installer: open your hub's address followed by `/manage`, then **Apps and crafts**.
4. Choose the tab **General**. Under **Your sidebar**, take out the pages you do not use. This is only for you.

To change your shop's name, open **Admin**, **People**, type it under **Team name**, and press **Save**.

The other tabs can wait. One may puzzle you: **Updates** can say "Stable has no version yet". Then nothing is wrong, and your hub stays on the version you installed.

## Invite people

**For now, one login runs the printers: yours, the one made during the install.** People you invite can use the hub's own pages, such as **Models**, **Orders**, **Inventory** and **Farm overview**. The farm's own pages, such as **Printers**, **Print queue**, **Filament** and **Farm settings**, show them "403 Forbidden", whatever role you give. No setting changes that yet.

To invite someone for models, orders or stock:

1. Open **Admin**, **People**.
2. Under **Invite someone**, type their **Email**.
3. Pick a **Role**. The card **Roles** on the same page says what each one can do.
4. Press **Send invite**. If a box asks you to sign in again, press **Sign in again**, type your password, and fill in the form once more.
5. If you see **Send them this link**, press **Copy** and send the link yourself.

They open the link, press **Create login**, choose a password, go back to the first tab, press **Sign in**, and then **Accept invite**. The link works for 14 days.

They start with no printers. Once you have added yours, press **None yet** on that person's row and pick what they may see on **Farm overview**.

To send an invite again, press **Cancel invite** on the old one first. Otherwise the new link gives no way to choose a password.

![People: the invite form, and everyone who can sign in](guide/people.jpg)

## Find help

Press the question mark at the top of the hub's pages. The guides open there without the internet, for the version you run. Type a word in **Search the guides** to find the right one.

**Report a problem** on that page opens a public website. Leave out addresses, passwords and customers' names.

## If something goes wrong

| What you see | What to do |
|---|---|
| The browser says the connection is not private or not secure | On a home-only hub, this device still needs the hub's certificate. See "Open the hub" in [Install OpenPrintHQ](guide-install.md). |
| You forgot your password | Press **Forgot your password?** on the sign-in page. The link comes by email, so this works only if you set up email. |
| "The hub is not answering" | It may be starting. Wait a moment and press **Try again**. |
| "The farm reports no printers yet." | Nothing is wrong. You have not added a printer. |
| You are sent to the sign-in page while working | Your sign-in ended. Sign in and you come back to the same page. |

## Next

Your first hour, in this order:

1. [Add your first printer](guide-add-printer.md): connect one printer and see its live state.
2. [Add your filament](guide-filament.md): put the spool that is loaded into the hub.
3. [Make your first print](guide-first-print.md): print something small and watch it finish.
4. In **Settings**, open the installer's settings, then **Backups**, and check that the last backup says **Done** ([Back up your hub](guide-backups.md)).
