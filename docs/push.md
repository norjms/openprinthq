# Phone app notifications

The OpenPrintHQ app on iPhone, iPad and Android gets every hub alert as a notification: problems (alarms, failed
prints, filament that needs mapping), print updates (started, paused, finished) and order updates (new, shipped,
canceled). Which alerts go to the app is set per event under Settings, Alerts, in the `push` column; every
alert is on by default.

## How it works

Apple and Google take push messages only from whoever holds the app's keys, so the hub hands each alert to a push
relay ([openprinthq-push-relay](https://github.com/norjms/openprinthq-push-relay)) that has them.

1. When a person turns notifications on in the app, the phone makes an X25519 key pair. The private key stays in
   the phone's secure storage. The phone sends the hub its public key and the push token Apple or Google gave it
   (`POST /api/mobile/v1/push/devices`).
2. For each alert the hub seals the title, text and link for that phone: a one-time X25519 key, HKDF-SHA256 and
   ChaCha20-Poly1305 (`services/push.py`, the same envelope as the relay's `reference/envelope.py`, checked against
   its test vectors in `backend/tests/push_vectors.json`).
3. The relay passes the sealed bytes to Apple or Google. It has no key and keeps nothing.
4. The app opens the message on the phone. On iPhone a notification service extension does it before the
   notification shows; until then it reads "New update from your hub".

The hub keeps each phone's public key and push token (`push_device`) and forgets them when the person turns
notifications off, removes the phone, or the push service says the token is gone. A phone whose key was removed
(Devices, Disconnect, or its person left) is forgotten the same way and gets nothing from then on. One whose key has
ended gets nothing until it is connected again; someone with no other phone gets their alerts by email until then.
When the same app connects again by QR code, its notifications go on with the new key.

## Answering a notification

An alert about a print that is on its printer now (started, paused, a printer alarm, a failure the camera saw) can carry
buttons: Pause and Stop while it prints, Resume and Stop while it stands still.

- The hub looks at the printers every 30 seconds (`farm.watch`, `services/print_watch.py`). A print that pauses is an
  alert, whoever or whatever paused it, and one that goes on or ends closes that alert. The farm's queue doesn't say it.
- Only a phone whose person may control printers and has that printer gets buttons, and only if its key may too. An alert
  about a printer somebody doesn't have isn't sent to them at all, by push or by email.
- A button sends `POST /api/mobile/v1/printers/{name}/answer` `{"print", "do": "pause"|"resume"|"stop"}` with the app's
  own key, straight to the hub. The hub checks the permission and the printer again. `print` is the code of the print the
  notification was about: when that print is over, or another one runs, the hub answers 409 and sends nothing to the
  printer. Resume uses the step the printer itself offers for its error, as the printer's page does.

The opened message of an alert: `k` the event, `t` the title, `b` the text, `l` the link, `id` what it is about, `ts`, `a`
the alert's number; `n` a title without the print's name and `w` that name, so a locked phone can leave it out; `p` the
printer; and for someone who may answer, `j` the print's code and `do` the buttons.

## The live print status

The Android app can show how the prints are going as one notification that stays on the lock screen, and on the home
screen's widget. While the phone's screen is on, the app asks the hub (`GET /printers`). With the screen off or the app
closed it cannot know that a print started, so the hub tells the phones that asked for it (`PUT /live`): one sealed
message when a printer starts, pauses, goes on, stops or finishes (`services/push_live.py`, checked every 30 seconds),
never for each percent. It holds the printers that person may see that have a print on them.

These messages are not alerts: no sound, no email, no quiet hours, nothing in the inbox. The relay is asked to pass them
on at once, because Android lets an app start its status from the background only for such a message.

The opened message: `{"k": "live", "ts", "total", "p": [{"n": name, "s": "printing"|"paused"|"problem", "p": percent,
"e": when it ends (seconds since 1970), "j": the print's name, "w": what is wrong}]}`; an empty `p` means nothing prints.
A farm too big for one message loses the names of prints first, then the printers that finish last (`total` counts all).

An iPhone shows the same as a Live Activity, on the lock screen and in the Dynamic Island. Apple starts, changes and ends one by
push, each with an address of its own, which the app hands the hub (`start` and `update` in `PUT /live`). What it shows is the
same sealed message; the part of the app that draws it opens it on the iPhone. The bar and the time left run by themselves, so
the hub also says when an end moved by more than five minutes. A status the person took away comes back with the next print.
Apple ends one after eight hours, so the hub begins a new one after seven and a half. It needs a relay that lists `live` in its
`GET /status`.

## In a car

CarPlay shows the iPhone's Live Activity on its Dashboard by itself, in the smallest size. Nobody taps it while driving, so the app
lets the prints take turns there, ten seconds each, with the printer's name and the time left.

CarPlay shows an ordinary notification only from apps that Apple let in for driving (messages, calls, parking, charging and the like),
and reads none aloud; a print farm fits none of Apple's kinds. It does show a Live Activity's change that comes as an alert. So:

1. An alert goes to the iPhone as always. The part of the app that opens it sees whether the phone's sound goes to a car through
   CarPlay.
2. If so it asks the hub to send it again with the Live Activity (`POST /car`): a short line with the printer's name and never the
   print's, and whether something is wrong.
3. The hub sends the Live Activity's sealed message with that line in it (`"c": {"t", "bad"}`), as an alert
   (`services/push_live.py`, `car`). After 45 seconds the prints take their place again.

The sound of that alert is the line itself, spoken: the app records it ahead with the iPhone's own voice, for each of the hub's printers,
while it is open. `sound` is the name of the recording on that iPhone: sixteen hex digits made with the phone's own key, which tell the relay
and Apple nothing. Apple also gets a fixed line, "News from your printers". It needs the live print status to be on, and a relay that
lists `car` in its `GET /status`.

## An Apple TV

An Apple TV shows no notifications, only a number on the app's icon. It registers as `"tv": true`, without a public key, and gets
the number of open alerts that person has chosen to hear about and may see (`services/push_badge.py`, checked every 30 seconds),
0 when there are none. That is apart from the person's choice below: who gets their alerts by email can still have the number.
The relay and Apple can read that number; nothing goes with it. It needs a relay that lists `badge`.

## Choices

| Who | Where | Choices |
|---|---|---|
| Each person | the app, or Settings, Alerts, Phone app notifications | Phone notifications; email instead (alerts by email, filament mapping on the hub's web pages); neither. Nobody gets phone notifications until they turn them on. |
| The installation (settings permission) | Settings, Alerts, Phone app notifications | Use the relay, or off (people who turned notifications on get email instead). The relay address. |

The relay address is the team setting `push_relay_url`, else `HUB_PUSH_RELAY_URL`. Any relay running
openprinthq-push-relay with keys for the app build works, so an installation can run its own.

The text a person reads before turning notifications on comes from the hub (`GET /api/push/state`, `disclaimer`),
so the app and the web say the same thing. It reads the relay's own `GET /status`: when the relay's delivery log
is on (testing), the text says so.

## API

The same routes under `/api/push` (web) and `/api/mobile/v1/push` (apps). A key must belong to a person.

| | |
|---|---|
| `GET /state` | the installation's mode and relay, your choice, your phones, `this_device` (the phone the key belongs to), `hub` (the address its alerts' links begin with, for a phone with several hubs), `mapping_in_app`, the disclaimer |
| `POST /devices` | `{"platform": "apns"\|"fcm", "token", "public_key", "apns_env", "apns_topic", "label", "app_version", "tv"}`: registers this phone and turns your notifications on. 409 when the installation has them off |
| `PUT /live` | `{"on": true\|false, "start", "update"}`: the live print status on the phone the key belongs to; the two addresses are an iPhone's, and `"update": ""` says that it is gone from the lock screen. 409 when that phone has no notifications on. `live` in each of `devices` says whether it is on |
| `POST /car` | `{"text", "bad", "sound"}`: shows an alert on the screen of the car that the iPhone the key belongs to is in. `{"ok", "detail"}`; 409 when that phone has no notifications on |
| `DELETE /devices/{id}` | removes one of your phones |
| `PUT /choice` | `{"choice": "on"\|"off"\|null}`; off and null forget your phones |
| `POST /devices/test` | a test notification to your phones |
| `PUT /settings` | settings permission: `{"mode": "on"\|"off", "relay_url"}` |
