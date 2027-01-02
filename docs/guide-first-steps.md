# Sign in and look around

At the end of this chapter you know your way around the hub, you know which alerts come, and the first settings are done. You need a finished installation ([Install OpenPrintHQ](guide-install.md)) and the login you chose there.

## Sign in

1. Open your hub's address in a browser, such as `https://hub.example.com`.
2. Type your **Username** and **Password**.
3. Turn on **Keep me signed in** if this is your own computer. You then stay signed in for 30 days. Without it you are signed out after 2 hours away, and after 12 hours in any case.
4. Press **Sign in**.

You should see **Models**, with "No models yet". That is right for a new hub.

![The hub's first page: the menu on the left and the models beside it](guide/hub-home.jpg)

Use a browser that updates itself: Chrome, Edge, Firefox or Safari, on a computer, a tablet or a phone. The hub's pages are tried in the engines of all four.

## Find your way

The menu is on the left. **Search or jump to** at its top finds any page: type part of its name.

| Group | What it is for |
|---|---|
| **Print** | Your printers right now: **Farm overview**, **Printers**, **Cameras**, **Print queue**, **Filament** and **Slicing** |
| **Farm** | What happened and what belongs together: **Projects**, **Statistics**, **Print reports** and **Timelapses** |
| **Library** | Your designs: **Models**, **Add model**, **Find models**, and **Licenses**, which says what you may sell |
| **Shop** | Selling: **Orders**, **Quotes**, **Inventory**, **Shopping list** and **Reports** |
| **Admin** | Running the hub, see below |

Laser Crafting and Graphic Art have groups of their own, if you turned those crafts on.

Slicing means turning a model into G-code, the instructions a printer follows. The **Slicing** page does that for the models in your products. You do not need it for your first print. [Make your first print](guide-first-print.md) shows the way that works.

Under **Admin** you find:

- **Sync health**: work the hub does in the background, and what failed.
- **People**: who can sign in and what they may do.
- **Connections**: other services, such as a WooCommerce shop. Spoolman, which keeps your filament list, is already connected.
- **Devices**: phones, TVs, the browser add-on and the desktop app.
- **Settings**: everything you can set, for the hub and the printers. See "Find a setting" below.

At the top right are three round buttons. The question mark opens **Help**. The bell shows what needs you. The one with your initials has **Change password**, **Two-factor sign-in** and **Sign out**.

## Find a setting

All settings are on one page: open **Admin**, **Settings**. They are in groups on the left. On a phone the groups are a list to pick from.

| Group | What you set there |
|---|---|
| **Just for you** | Your own colors, text size, solid cards instead of glass, help with reading, the sound when a print is done, and your own menu |
| **Printing** | Plate checks, warnings during a print, hours without new jobs, power circuits, the photo at the end, and failure detection |
| **Slicing** | When new models are sliced, and which slices wait for your look |
| **Costs** | Your currency and the prices of filament, printer time and electricity |
| **Sensors** | Doors, temperatures and dry boxes, and other dashboards |
| **Alerts** | What you are told and how: phone, email, Discord and others, and the quiet hours |
| **Shop and orders** | How orders become prints, and your name and logo |
| **Accounts and model sites** | Sign-ins for Bambu Lab, Orca Cloud and model sites, and the license check |
| **Keys and other apps** | Keys for scripts and other programs |
| **Updates and backups** | New versions, and the way to the installer's pages |
| **This installation** | Your time zone, crafts, how the machine is doing, and logs |

Not sure where something is? Type a word in **Find a setting**, such as "breaker" or "currency", and press the one you mean. It also finds the few that stay on a page of their own, such as those of the queue or of one printer.

You see only what you may change, so your list can be shorter than this one.

![Settings: the groups on the left, and the cards of the group Printing](guide/settings.jpg)

## Choose your own colors

You can give every page a color of your own. Only you see it, on each device you sign in on.

1. Open **Admin**, **Settings**, and choose **Just for you**.
2. Under **Appearance**, press a color next to **Accent**. Buttons, links, progress bars and what you selected take it at once.
3. Press a color under **Background**. Pages take its tone and stay dark.
4. For any other color, press **Your own**. The page changes while you try colors, and keeps the one you end with.

The farm's pages and Laser take your colors too, also where they are already open in this browser. The phone app keeps its own.

If a color would make words hard to read, the hub uses a lighter or darker version of it and says so under the colors. The green,
orange and red of a printer's status never change. **Reset to default** brings the usual color back.

![Settings, Just for you: the accent Violet and the background Navy](guide/settings-colors.jpg)

## Alerts from your printers

A printer error, or a printer that drops off the network, becomes an alert under the bell. The hub sets this up with the farm by itself, within ten minutes after the install.

An error that is gone on the printer closes in the hub too, about a minute later.

Every print that ends makes an alert, also one you start at the printer or send from a slicer on your computer. If you print again on the printer's own screen, the alert of the last print closes by itself.

### Clear what needs you, where you see it

A printer that waits for you says so in words: **Needs the plate cleared**, an error, **Paused** or **Offline**. Press those words
and a small box opens, with what it is about and the button that clears it. You don't have to find the right page first.

1. Press the words: on a printer's card, a camera, the timeline, the list of alarms, or the alert under the bell.
2. Read what it says. For a finished print, take it off the plate first. A waiting job can start as soon as the plate is marked clear.
3. Press the button, such as **Plate is clear** or **Clear alert**.

Cleared in one place is cleared everywhere, on phones and the TV too. Some things can't be cleared from here, such as a sensor past
its limit or a door that is open. The box then says what to do about it. If you may look at the printers but not run them, you see
the words without a button.

## Set your time zone for alerts

The hub is quiet at night: from 22:00 to 07:00 it sends only urgent alerts to phones and email. Those hours go by the hub's time zone. A new hub takes it from the browser of the first person who may change settings.

1. Open **Admin**, **Settings**, and choose **This installation**.
2. Type your **Time zone**, such as `America/New_York` or `Europe/London`, and press Tab.
3. Choose **Alerts** on the left. Under **Which alerts go where**, change **Quiet hours from** and **to** if you like.

You should see "Saved" after each change. The bell shows every alert, quiet hours or not.

![Settings, Alerts: one row for each event and a box for each way to be told](guide/alert-settings.jpg)

## Make it your shop

1. Open **Admin**, **Settings**, and choose **Shop and orders**.
2. Under **Your shop's logo**, press **Upload a logo**. It must be an SVG or PNG picture, wide rather than tall, at most 256 KB. The phone app shows it, and so do your [print reports](guide-queue.md#print-reports). The hub's own pages show your shop's name.
3. Choose **This installation**. Under **Crafts**, turn on what your shop does. A craft that is off stays out of everybody's menu. Laser Crafting's tools come from the installer: open your hub's address followed by `/manage`, then **Apps and crafts**.
4. Choose **Just for you**. Under **Your sidebar**, take out the pages you do not use. This is only for you.

To change your shop's name, open **Admin**, **People**, type it under **Team name**, and press **Save**.

The other settings can wait. One may puzzle you: **Updates and backups** can say "Stable has no version yet". Then nothing is wrong, and your hub stays on the version you installed.

## Invite people

Everyone gets their own login, and one sign-in opens the hub, the printers, the model library and Laser Crafting. What they may do there follows from the role you give.

1. Open **Admin**, **People**.
2. Under **Invite someone**, type their **Email**.
3. Pick a **Role**. The card **Roles** on the same page says what each one can do. An **Owner** can do everything you can, see below.
4. Press **Send invite**. If a box asks you to sign in again, press **Sign in again** and type your password. What you filled in is still there: press **Send invite** once more.
5. If you see **Send them this link**, press **Copy** and send the link yourself.

They open the link, press **Create login**, choose a password, go back to the first tab, press **Sign in**, and then **Accept invite**. The link works for 14 days.

They start with no printers. Once they have joined, press **None yet** on their row, pick what they may use, and press **Save printers**. Until then **Printers** and **Print queue** open, and are empty.

Everyone connects their own phone, on **Admin**, **Devices**, also with the role Viewer. The phone can do what its person can, and no more: [Use the phone and TV apps](guide-phone.md#connect-your-phone).

To send an invite again, invite the same email once more. The new link takes the place of the old one.

**Pick Owner only for someone you trust with everything.** An owner uses every printer, makes and removes other owners, and can change the installation itself: its settings, updates, backups and restoring one, the apps it runs, and restarting the machine. If you change their role or remove them, that ends at once. You installed the hub, so you are its first owner: nobody else can change your role or remove you.

When someone leaves, press **Remove** on their row. Their open pages close within a minute, their phone and keys stop working, and their login opens nothing any more.

![People: the invite form, and everyone who can sign in](guide/people.jpg)

## Ask for a code from your phone too

With two-factor sign-in, someone who learns your password still can't get in. It is off until you turn it on, and each person does so for their own login.

1. Get an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.
2. Press the round button with your initials, then **Two-factor sign-in**. Type your password if you are asked.
3. Scan the picture with the app. Type the 6 digits it shows, and press **Turn on**.
4. Press **Copy** or **Download** and keep the ten recovery codes somewhere safe, but not on that phone. They are shown only once. Press **I kept them**.

From now on you type your password, then the 6 digits. Phones and computers you connected are not asked.

For a new phone, turn it off on the same page and turn it on again. If you lost the phone, press **Lost your phone?** where the code is asked for, and use one of the recovery codes.

An owner can turn it off for someone who lost both: under **Admin**, **People**, press **Turn off two-factor** on their row. Whoever installed the hub also sees who has it on under **Whole hub**.

## Find help

Press the question mark at the top of the hub's pages. The guides open there without the internet, for the version you run. Type a word in **Search the guides** to find the right one.

**Report a problem** on that page opens a public website. Leave out addresses, passwords and customers' names.

## If something goes wrong

| What you see | What to do |
|---|---|
| The browser says the connection is not private or not secure | On a home-only hub, this device still needs the hub's certificate. See "Open the hub" in [Install OpenPrintHQ](guide-install.md). |
| You forgot your password | Press **Forgot your password?** on the sign-in page. The link comes by email, so this works only if you set up email. |
| You lost your phone and your recovery codes | Ask an owner to turn off two-factor sign-in for you on **People**. Any other owner can do it, also for the first one. If you are the only owner, open a terminal on the machine that runs OpenPrintHQ and type `docker exec $(docker ps -qf name=auth-authelia$) authelia storage user totp delete` followed by your username. |
| "The hub is not answering" | It may be starting. Wait a moment and press **Try again**. |
| "No printers yet" | Nothing is wrong. Press **Add a printer**, or see [Add your first printer](guide-add-printer.md). |
| You are sent to the sign-in page while working | Your sign-in ended. Sign in and you come back to the same page. |

## Next

Your first hour, in this order:

1. [Add your first printer](guide-add-printer.md): connect one printer and see its live state.
2. [Add your filament](guide-filament.md): put the spool that is loaded into the hub.
3. [Make your first print](guide-first-print.md): print something small and watch it finish.
4. In **Settings**, **Updates and backups**, press **Open the installer**, then **Backups**, and check that the last backup says **Done** ([Back up your hub](guide-backups.md)).
