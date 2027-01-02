# Use the phone and TV apps

At the end of this chapter your phone shows your printers, tells you when a print ends or fails, and works away from home if your
hub does.

You need a hub you can sign in to ([Sign in and look around](guide-first-steps.md)). Everyone on the hub can connect their own
phone. To connect a TV you need the right "Create API keys and see connected apps". Owners and people with the role Admin have it,
and an owner can tick it for somebody else on **People**.

## Get the app

**iPhone and iPad:** buy [OpenPrintHQ in the App Store](https://apps.apple.com/app/openprinthq/id6839428487).

**Android:** the app isn't on Google Play yet. Your hub may have a copy, on a page of its own. That page leads to the App Store too:

1. In the hub, open **Admin** > **Devices**.
2. Find the card **Phone app** and press **Get the app**. You can also open your hub's address followed by `/get-app` on the phone.

| Phone | What the page offers |
|---|---|
| Android 8 or newer | **Download the app**, if whoever runs the hub put a copy there. If not, it says "this hub has no copy of it to download". A new hub has none. |
| iPhone and iPad | **Get OpenPrintHQ for iPhone and iPad**, which opens the App Store. An older hub says that the app isn't there yet: use the link above. |

For the Android download, open the file. If Android asks, turn on **Allow from this source**, go back and tap **Install**.

There is an app for Apple TV as well, but it isn't in the App Store yet. There is none for Android TV.

**No app for you today?** Open your hub's address in the phone's browser and sign in. The hub's pages work there too.

**Just looking?** The app's first screen has **Try it**: a made-up shop that needs no hub.

## Connect your phone

Each person connects their own phone with a code they made themselves, whatever their role. The phone acts as the person who made
the code, with that person's rights, printers and alerts, and never more. When an owner changes your role or your printers, your phone
follows at once. When you leave the hub, it stops working.

1. On a computer, open **Admin** > **Devices** and find **Phone app**.
2. Beside **The phone can**, choose what it may do:

   | Choice | What the phone may do |
   |---|---|
   | **View only** | See everything you see, and change nothing |
   | **View and act** | Also run printers, pass or fail plates, and change the queue, stock, products and quotes, as far as you may |
   | **Everything I can do** | All your rights, settings included if you may change them, except making keys |

   With the role Viewer there is nothing to choose: your phone looks, as you do.

3. Beside **for**, choose how long: **30 days**, **90 days**, **1 year** or **No expiry**.
4. Press **Show QR code**. If you are asked to sign in again, do so. The code comes up by itself afterward.
5. Scan the code with the phone's camera, or open the app and tap **Scan QR code**.
6. The phone shows which hub it is and what it will be able to do. Tap **Connect**.

You should see "Connected to" and your hub's name on the phone. On the computer it says that the phone is connected, and the phone is
in the list **Connected devices**.

The code works once, for 10 minutes. **Copy link** is for a phone that can't scan: open the link on that phone. Don't make a code for
somebody else: their phone would act as you. They sign in to the hub and make their own.

![The Phone app card on Devices: what the phone can do, for how long, and Show QR code](guide/phone-connect.jpg)

**A hub used only at home** has a certificate of its own. Install it on the phone first, or the app refuses to connect. On Android
this works from app version 0.34.3. The steps are in [Install OpenPrintHQ](guide-install.md#open-the-hub). So far this was tried
with simulated phones only, not with a real one.

### A phone that may only look

Choose **View only** for a phone on the workshop wall, or one that others pick up. Buttons that change
something are left out. To let it do more later, connect it again with another choice.

## Connect an Apple TV

The TV becomes a wall display: your printers with their progress, and how many jobs, plate checks, low spools and open orders there
are. It can't change anything. A printer whose plate is full says **clear the plate**: do that on a phone or in the hub.

1. On the TV, open OpenPrintHQ, type your hub's address and choose **Show a code**.
2. In the hub, open **Admin** > **Devices** and find **Connect a TV**.
3. Type the **Code on the TV**, and a name if you like.
4. Press **Connect this TV**.

The TV shows your farm within some seconds. You can also scan the code on the TV with your phone: it opens the same page with the
code filled in. It works for 10 minutes.

## What is where in the app

| Tab | What you do there |
|---|---|
| **Home** | See what prints and what needs you. The bell shows what happened on the hub, and the button beside it opens the app's settings. |
| **Printers** | **Printers**, **Queue**, **Checks**, **Upkeep** and **Alarms**. Tap a printer to pause, resume or stop it, or to see its camera. Temperatures, filament, drying and moving are there if the printer offers them. |
| **Library** | Add a model from the phone, a model site or a link. Slice it for a printer and put it in the queue. Sliced files are here too. |
| **Scan** | Scan a label, a barcode or an NFC tag (a small chip you hold the phone to). The app opens the spool, place or order. |
| **Orders** | **Orders**, **Quotes** and **Products**. |
| **Stock** | **Spools**, **Parts** and **Places**. Add spools, say which printer one is in, weigh it, or print its **Label**. |

On **Printers**, **Cameras** shows all cameras at once.

**Clear a plate or an alert where you see it.** When a printer says **Clear plate**, **Error**, **Paused** or **Offline**, tap those
words. A small page opens with what it is about and the button for it, such as **Plate is clear** or **Clear alert**. This needs app
version 0.36.0. In an older app, open the printer first. On the lock screen and the widget, a tap opens the app.

A job that waits for your go is marked in **Queue**. Tap it, then **Release**. As in the hub, you are asked first when no printer can
take it now, when too little filament is loaded, or when it would start on a plate that isn't marked as cleared. **Keep it waiting**
leaves it held. An older app can't ask about the plate: it tells you why, and the job stays held until you clear the plate or release
the job in the hub.

Without a label printer, a label can be shared as a PDF or a picture. Label printers are added in the hub, not in the app: see
[Connect other services](guide-connections.md#the-other-cards).

On the largest iPads the app shows the hub's own menu, with more pages. On an older app some of this may be missing. Its version is in
the app's settings, under **About**.

## Get told on your phone

Nobody gets messages until they turn them on, on each phone.

1. In the app, open the settings from **Home**.
2. Scroll to **Phone notifications** and read how they work.
3. Tap **Turn on for this phone** and allow notifications when the phone asks.
4. Tap **Send me a test**.

You should get a message within some seconds. After that you hear about prints, alarms, orders and more. To pick
the kinds, tap **What I get alerted for**. The hub is quiet at night unless something is urgent:
[Set your time zone for alerts](guide-first-steps.md#set-your-time-zone-for-alerts).

- **Tap a message** to open the alert. **Fix it** takes you through what to do. For a roll that runs low that is the shopping list, the
  archive, or no more alerts for it: [When a roll runs low](guide-filament.md#when-a-roll-runs-low).
- **Pause, Resume and Stop** are on messages about a print that is on its printer now, if you and this phone may control printers.
  Stop asks once more.
- **Nobody on the way can read a message.** The hub locks it for your phone. A relay, a small service, then passes it to Apple or
  Google.
- **Email instead** sends your alerts by email, if the hub has email set up.

[Alerts](alerts.md) lists every alert and its fixes. [Phone app notifications](push.md) explains the relay.

### Prints on the lock screen, and a widget

In the app's settings, under **Lock screen and widget**, turn on **Prints on the lock screen**. While something prints, the lock
screen shows each printer's progress and when it is done. An iPhone with a Dynamic Island shows it there too. Turn on phone notifications as well,
or a print that starts while the app is closed doesn't come up.

**Hide print names and pictures while locked** keeps the names off a locked phone.

The widget shows your printers on the home screen. On Android, tap **Add the widget**. On an iPhone, touch and hold the home screen,
tap Edit and pick OpenPrintHQ.

### In the car

With CarPlay, an iPhone shows your running prints on the car's screen: the printer's name and the time left. With more than one
print they take turns, ten seconds each, and the dots below show which one you see. There is nothing to tap.

Alerts come up on that screen too, as a short line such as "H2D finished a print", and the iPhone speaks that line. It names the
printer and never the print, because others in the car see and hear it.

![A print on the car's screen, and an alert there](guide/phone-car.jpg)

1. In the app's settings, turn on **Prints on the lock screen** and **Phone notifications**.
2. Leave the app open for a minute or two. It prepares the spoken lines for your printers. Open it once more after you add a printer.
3. Connect the iPhone to the car. In the app, **Send me a test** should come up on the car's screen.

This needs an iPhone with iOS 18 or newer and app version 0.37.0. So far it was tried on simulated iPhones only, not in a real car.

**You see prints but no alerts?** The hub must be from January 2, 2027 or newer. Nothing spoken? The iPhone's silent mode also silences
these lines.

**Messages read aloud, as Siri does with texts:** Apple allows that for messaging apps only, so not for this app. If you use Telegram, your
hub can send its alerts there as well ([Alerts in other places](guide-connections.md#alerts-in-other-places)). Siri can then read them: in the
iPhone's Settings app, open **Notifications**, **Announce Notifications**, **CarPlay**, and turn on **Announce Messages**.

## Use it away from home

Your phone talks straight to your hub. So it works elsewhere only if the hub can be reached over the internet:

- During the installation, **Away from home too, over the internet** was chosen.
- The hub has a name under a domain you own, such as `hub.example.com`, that points at your internet connection.
- Your router forwards ports 80 and 443 to the hub's computer.

[Install OpenPrintHQ](guide-install.md#away-from-home-too-over-the-internet) has each of these in detail, and says what strangers can see then.

**Try it:** turn Wi-Fi off on the phone and open a printer's camera in the app. If the picture comes, the phone reaches your hub. The
list of printers proves nothing: the app also shows what it saw last.

**With a hub used only at home**, messages still reach your phone elsewhere, because the hub sends them out. The app
shows nothing new until you are back on your network, and the buttons on a message can't reach the hub. Where a hub is used is chosen during
the installation, and can't be switched afterward yet.

**If the hub's address changes**, every phone and TV must be connected again.

## Take a phone or TV off again

1. Open **Admin** > **Devices**.
2. Under **Connected devices**, find the phone or TV and press **Disconnect**. Confirm. You see your own phones there. Owners and
   admins see everybody's, and whose each one is.

It stops working at once, and its messages end. Do this first when a phone is lost.

- **On the phone:** in the app's settings, under **Hubs**, tap the bin beside the hub. The phone forgets it. The hub still lists the
  phone, so disconnect it there too.
- **On the TV:** press the remote's select button and choose **Disconnect this TV**. That takes it off the list as well.

When a phone's time is nearly up, the app says so 14 days before. Connect it again with a new code; its messages go on.

## If something goes wrong

| What you see | What to do |
|---|---|
| "Connecting a phone needs the permission to create API keys." | The hub is older than January 2027. Ask whoever runs it to update it. Then everyone connects their own phone. |
| "Open this page in a browser to connect a phone ..." | You are on the hub's page inside the app. Open your hub's address in a browser, on a computer or on the phone itself. |
| "This QR code has expired" or "was already used" | Press **Make a new code**. |
| "This phone doesn't trust the hub's certificate yet." | Install the hub's certificate on the phone, then try again. |
| "Cannot reach the hub. This address works only at home ..." | Join your own Wi-Fi. On an iPhone, look in the Settings app under Privacy & Security, Local Network: OpenPrintHQ must be on. |
| "This hub's address starts with http:// ..." | The app only uses an address that starts with `https://`. Ask whoever runs the hub for it. |
| "This key has expired. Connect the phone again." | Make a new code under **Devices** and scan it. |
| Printers are missing on the phone | You see the printers you were given. An owner changes that on **People**. |
| "Phone notifications are off for this hub." | Somebody who may change the hub's settings turns them on in **Admin** > **Settings**, **Alerts**, under **Phone app notifications**. |
| The test message doesn't come | On that same page, look at your phone's line and at **Relay**. It must say "answering". Check that the phone allows notifications for the app. |
| "The code expired. Show a new one." on the TV | Choose **Show a code** again. |

## Next

- [See your printers with a camera](guide-cameras.md): what the phone shows comes from there.
- [Add your filament](guide-filament.md): labels to scan with the phone.
- [Connect other services](guide-connections.md): alerts on Discord, Telegram and others.
