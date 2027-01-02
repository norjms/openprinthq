# See your printers with a camera

At the end of this chapter each printer that has a camera shows its picture in the hub, and a printer without one has a camera
you added.

You need a printer in the farm ([Add your first printer](guide-add-printer.md)). To add a camera you must be an owner, or have the
right to control the farm.

## What each printer shows by itself

| Printer | What you get |
|---|---|
| Bambu Lab H, X and P2 series | Live video. Turn on **LAN Only Liveview** on the printer's screen if it has that setting. Without it, the hub shows single pictures, or Bambu's own video if the hub is signed in to your Bambu account. |
| Bambu Lab A1, A1 mini, P1P, P1S and P3C | Pictures, about one a second. The hub gets no video from these. |
| Klipper (Voron, Snapmaker U1 and others) | The webcam that is set up on the printer. The hub finds it. |
| OctoPrint | Its webcam, if it is at OctoPrint's usual address. |
| Prusa on PrusaLink | None. Add a camera of your own. |

The hub looks for a webcam again every few minutes. One that you set up later on a Klipper or OctoPrint printer shows up by itself.

## Watch

- **One printer:** open **Print**, then **Printers**, and press the printer's name. Its picture is on that page. Press it to see it large.
- **All printers:** open **Print**, then **Cameras**. There is one picture for each printer, and it is new every 2 seconds. It isn't video.

In the large view, scroll or pinch to zoom in and drag to move. Press Escape or **Close** to go back.

A printer with several cameras has their names above the picture. Press a name to switch. Your browser remembers the choice.

**Save a still:** press the small camera button above the picture. You get the picture of the camera you are looking at, as a file.

## Add a camera of your own

Any camera on your home network works if it can send its video to other programs. Look for **RTSP** or **ONVIF** on its box or in its
app. Those are the two common ways. Most cameras have them switched off at first.

### 1. Get the camera ready

Do this in the camera's own app. You need three things: its stream address, a user name and a password.

- **TP-Link Tapo:** open the camera, then its settings, **Advanced Settings**, **Camera Account**, and make up a user name and
  password. They are only for this and not your Tapo account. The address is `rtsp://` followed by the camera's address on your network and `/stream1`, such as
  `rtsp://192.0.2.60/stream1`. Battery cameras and some doorbells don't offer it.
- **Wyze:** open the camera, then **Settings**, **Advanced Settings**, **RTSP**. Turn it on, make up a user name and password and press
  **Generate URL**. That is the address. If RTSP isn't there, your model or its firmware doesn't have it.
- **Another make:** look for RTSP or ONVIF in its app or its handbook.

Give the camera a fixed address in your router, or the hub loses it when the address changes.

### 2. Add it in the hub

1. Open **Print**, then **Printers**, and press the printer's name.
2. In the box **Cameras**, press **Add camera**.
3. Type a **Label**, such as Chamber.
4. Paste the **Stream address**. If a user name and password are in it, take them out.
5. Type the **User name** and **Password** exactly as they are on the camera.
6. Press **Add camera**.

You see live video within some seconds. The password is never shown again.

**With ONVIF instead:** in step 4 press **ONVIF camera**, type the camera's address, then the user name and password, and press **Find
its streams**. Choose one. A smaller stream is easier on your network.

**A webcam or a picture on a web page:** an address that starts with `http://` works too, for video (MJPEG) and for single pictures.

### Change it, switch it off, remove it

In the same box, each camera has **Edit**, **Switch off** and, for one you added, **Remove**. A camera that is off sends nothing. Removing it
deletes its user name and password.

## Where else the pictures are used

The hub looks at one camera of each printer for these:

- the photo at the end of a print, which comes with the message and stays with the print. **Settings**, **Printing**, **Photo at the end of a print** says when it is taken
- the plate check before a print, if you turned it on for that printer
- timelapses, one picture for each layer, except on Prusa and OctoPrint printers: they don't say when a layer is done
- failure detection with Obico, if you set it up. It is not tested yet: nobody has run it with a real Obico server. That server must run on
  the hub's own computer, in the hub's Docker network. Its card is under **Settings**, **Printing**
- the Discord bot, if you set it up

It takes the printer's own camera. A printer without one, or with its own switched off, uses the first camera you added that is on. If a printer
has several, the box **Cameras** says which one it is.

## Who can see them

Whoever may see a printer may see its cameras. To limit that, open **Admin**, then **People**, press the person and choose their printers.

## If something goes wrong

| What you see | What to do |
|---|---|
| **No camera** on a printer that has one | Klipper and OctoPrint: check that the webcam shows on the printer's own page, then wait five minutes. |
| **Camera not answering** | Check that the printer or the camera is on. The picture comes back by itself. |
| It stays away on a Bambu Lab printer | Check **LAN Only Liveview**. If it is on, turn the printer off and on when it isn't printing. |
| An added camera stays **Offline** | Try the address in a player such as VLC on your computer. If it doesn't play there, look at the address, user name and password. After several wrong passwords some cameras refuse everyone for a few minutes. |
| The picture is black in the dark | Bambu Lab: turn on the chamber light. |
| Video stutters | Choose the camera's smaller stream. Keep the camera close to the Wi-Fi. |
