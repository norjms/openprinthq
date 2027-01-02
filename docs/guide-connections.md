# Connect other services

At the end of this chapter your hub works with the other things you use: Home Assistant, Discord, a message broker, printers in another
place, or a program of your own. Nothing here is needed to print. Read only the part you want.

## Where to look

- **Admin** > **Connections** has the services the whole hub works with. Owners and people with the role Admin may open it.
- **Admin** > **Settings** has what belongs to the printers: sensors, Discord, dashboards and keys. You need the right to control the
  farm. Where only an owner may change something, this chapter says so.

| You want | Go to |
|---|---|
| Alerts on Telegram, Discord, ntfy or Slack | [Alerts in other places](#alerts-in-other-places) |
| To ask your farm something on Discord | [A Discord bot](#a-discord-bot) |
| Your printers in Home Assistant, or its sensors in the farm | [Home Assistant](#home-assistant) |
| Printer messages for your own gadgets | [A message broker](#a-message-broker-mqtt) |
| Sensors straight from ESPHome | [Look after your printers](guide-printer-care.md#sensors) |
| Printers on another network | [OpenPrintHQ Link](#openprinthq-link) |
| A program of your own | [Keys for your own programs](#keys-for-your-own-programs) |
| A web shop | [Sell what you print](guide-shop.md) |

## How a connection works

Every card on **Connections** works the same way.

1. Press **Connect**.
2. Fill in the boxes. The text at the top says where to find each value.
3. Press **Save and test**.

The card then says **working**, or **failing** and why. **Test** tries it again. A saved key or password is never shown: when you edit,
leave its box empty to keep it. To pause a service, press **Edit** and untick **Sync with this service**. To end it, press **Disconnect**.

Leave **Farm** and **Spoolman** connected: your printers and spools come from them.

## Alerts in other places

The phone app is the normal way: [Get told on your phone](guide-phone.md#get-told-on-your-phone). The hub and the farm can each send
messages elsewhere too.

| | From the hub | From the farm |
|---|---|---|
| Where | **Connections**, the card **Other ways to get alerts** | **Settings**, **Alerts**, **Print events to other services** |
| Ways | ntfy, Telegram, Slack | Discord, Telegram, ntfy, Pushover, email, a webhook (a web address of your own) |
| Tells | Everything the hub alerts about, orders too. It keeps the quiet hours. | Printers and prints only |
| Camera picture | ntfy and Telegram, for a print that finished or failed. Slack gets a link. | Discord, Telegram, ntfy and Pushover |

Set up a service in one of the two, or you get prints twice.

**From the hub:**

1. On the card **Other ways to get alerts**, press **Connect**.
2. Fill in only the way you want:
   - **ntfy**, a free alert app: the **ntfy topic URL**, such as `https://ntfy.sh/` and a name nobody can guess.
   - **Telegram:** write to @BotFather on Telegram to make a bot, and paste its **Telegram bot token**. Then add your **Telegram chat id**.
   - **Slack:** a **Slack webhook URL**, which Slack makes for you.
3. Press **Save and test**. "OpenPrintHQ test alert" should arrive.
4. Choose which alerts go there: **Admin** > **Settings**, **Alerts**, under **Which alerts go where**.

**From the farm**, for Discord:

1. In Discord, open your channel's settings and make a webhook. Copy its address.
2. In **Settings**, **Alerts**, find **Print events to other services** and press **Add another way**.
3. Type a **Name**, choose the **Type** **Discord** and paste the **Webhook URL**.
4. Tick what it should tell under **Notify on**, and press **Add channel**.
5. Press **Test** on its line. A message should arrive.

To end it, press **Delete** on its line. The line **This hub** stays: it brings the printers' news to the hub's alerts.

## A Discord bot

Here you ask and the bot answers. Only an owner can set it up.

1. In **Settings**, **Alerts**, find **Discord bot**. Under **How to make the bot**, do steps 1 to 4. They are on Discord's own site.
2. Tick **The bot answers on Discord**.
3. Paste the **Bot token** and, under **Channels it answers in**, the channel's ID.
4. Press **Save**. After a few seconds the line under the title says **On**.
5. Under **Who may ask it**, choose what the person may do: only look, or control too. Press **Make a code**.
6. In the channel, that person types the bot's name with an @ and then what the page shows, such as `link ABCD-EFGH`, within 10 minutes.

Now try it: the bot's name with an @, then one of these.

| Type | You get |
|---|---|
| `status`, `queue`, `failures`, `alarms` | What prints, what waits, what failed and why, and the printers' errors |
| `picture`, or `show me` and a printer's name | A picture from the camera |
| `pause`, `resume` or `cancel` and a printer's name | It does so, if that person may control. Cancel asks first. |

`help` lists the rest. Everyone in the channel sees the answers and pictures. Somebody with a code can ask about all your printers, not
only some.

To end it, untick **The bot answers on Discord** and save. **Remove** beside a name ends it for one person.

## Home Assistant

It works both ways, with a setting for each.

### Show the farm in Home Assistant

You get how many printers are online, printing and waiting, and each printer's state, progress and temperatures. An owner sets this
up. Home Assistant must be able to open your hub's address.

1. In **Settings**, **Sensors**, find **Show the farm on another dashboard** and choose **Home Assistant**.
2. Press **Copy**.
3. Paste it into Home Assistant's `configuration.yaml` file and restart Home Assistant.

You should find a sensor called **OpenPrintHQ Farm** there. It counts the printers that are online. The rest is in its attributes.

The text holds a secret token, so keep it private. To end it, press **New token**: everything that uses the old token is shut out. The
same card has the text for two dashboard programs, Homepage and Prometheus.

### Use its sensors in the farm

1. In Home Assistant, open your profile, then Security, and make a long-lived access token.
2. In **Settings**, choose **Sensors** and press **Connections**.
3. Under **Home Assistant**, type its **Address** and paste the **Long-lived access token**.
4. Press **Save and test Home Assistant**.

You should see "Home Assistant is saved, and it answers." Now add sensors: [Look after your printers](guide-printer-care.md#sensors). To
end it, empty the **Address** and save.

## A message broker (MQTT)

A broker passes messages between smart devices. Each kind of message has a name, called a topic. If you run a broker, the farm can
read sensors from it, and tells it what your printers do.

1. In **Settings**, choose **Sensors** and press **Connections**.
2. Under **MQTT broker**, fill in **Address**, **Port**, **User name** and **Password**. Tick **Encrypted (TLS)** if your broker uses it.
3. Press **Save and test the broker**.

You should see "The broker is saved, and the farm is connected to it."

All topics begin with `bambuddy/`, the older name of the program that runs the printers. A printer's state is under
`bambuddy/printers/`, its serial number and `/status`. Home Assistant doesn't find it by itself:
you make the sensors there.

**A button that says the plate is clear:** tick **A message on this broker may mark a plate as cleared** and save. Then let your button
send `clear` to `bambuddy/printers/`, the serial number and `/plate_clear/set`. The next job may start right away, so press it only when
the plate is empty.

To end it, empty the **Address** and save.

## OpenPrintHQ Link

**This is an early version.** Link connects printers on another network, such as at home while the hub runs somewhere else. You need
one computer there that is always on: Windows, a Mac, or Linux with Docker. It only calls out, so you change nothing on that
router. It must be able to open the hub's address.

1. As an owner, open your hub's address followed by `/manage`, and choose **Printers**.
2. On the card **Connect printers on another network**, press **Make a pairing code**. It works once, for 30 minutes.
3. On the computer near the printers, do what the page says for **Windows**, **Mac** or **Linux with Docker**. The Windows installer isn't
   signed yet, so Windows may warn you.
4. Back on the card, press **Verify**.

You should see "Connected:" and the printers it found. Further down on the page, press **Add** beside each one.

### Remove a printer site

Do this when the computer there is lost, stolen or no longer used. Until you do, it can still reach your hub.

1. As an owner, open your hub's address followed by `/manage`, and choose **Printers**.
2. Under **Printer sites**, press **Remove** beside the site. The page names the printers of your farm that are there.
3. Press **Remove** and the site's name.

You should see that the site "no longer reaches this hub". The computer is cut off at once, and its key and its pairing code no
longer work, whoever has it.

The printers of that site stay in the farm with their history, but show as offline. Further down on the page, **Remove** takes them
out. A print that is running there goes on, and the farm no longer follows it.

To connect that place again, make a new pairing code, as above. Then remove its printers from the farm and add them again.

If you still have the computer, uninstall Link on it too. On a Mac, type `sudo openprinthq-link uninstall` in Terminal.

## Keys for your own programs

A key lets a program in without your password. There are two kinds.

| | For models, orders and stock | For printers and the queue |
|---|---|---|
| Where, in **Settings**, **Keys and other apps** | **API keys** | **Farm keys** |
| Who may make one | Owners, and people with the role Admin | Everyone with the farm, up to their own rights |
| It may do | What you may do with models, stock, the queue and printers. No settings. | What you choose: **Read**, **Submit**, **Control** or **Status feed** |
| Description | Your hub's address followed by `/api/docs` | [API keys and webhooks](../farm/docs/api-keys-and-webhooks.md) |

1. Type a name that says which program it is for, and press **Create key**. You may be asked to sign in again.
2. Copy the key now. It is shown once.
3. Give it to your program, which sends it in the header `Authorization: Bearer`.

It works when the list says when the key was last used. Make one key for each program. **Revoke** ends a key at once.

## The other cards

| Card on Connections | What for |
|---|---|
| **Label printers** | Network label printers from Brother or with ZPL. The phone app prints on them too. |
| The four under **Label-reading AI** | Read a photo of a spool's label when the phone can't. The photo goes to the service you connect, and some cost money. |
| **InvenTree**, **Manyfold**, **ResourceSpace DAM** | Your parts, models or photos in those programs |
| **Slicer service** | A slicer you run yourself. Your hub has its own. |

[Configuration](configuration.md) has every setting for whoever runs the server.

## See what works in the background

The hub sends and fetches things by itself. Each one is a job. The number beside **Sync health** in the menu counts the failed jobs that
nothing has solved since.

1. Open **Admin** > **Sync health** and press **Failed**.
2. Press a line. The hub says why it failed.
3. Put that right, and test the service on **Connections**.
4. Press **Retry**. The job goes to **queued**, then **done**.

Most jobs try again by themselves first, so a short outage needs nothing from you. **Run now** starts a job by hand, such as
**Refresh spools**.

## If something goes wrong

| What you see | What to do |
|---|---|
| No **Connections** in the menu | Ask an owner to give you the right on **People**. |
| "Saved, but the test failed" | Read the reason after it. |
| "... it doesn't answer as it should: Invalid access token" | Make a new token in Home Assistant and paste it. |
| "Discord did not accept the bot token." | Press Reset Token on Discord's page and paste the new one. |
| The bot says nothing | Write in a channel you listed and begin with its name. A channel's ID is a number of 17 to 20 digits. |
| "No printer site is connected to OpenPrintHQ Link yet." | Check that Link runs there. The code may be too old: make a new one. |
| "The broker is saved, but the farm can't connect to it." | Check all four boxes. If the address is a name such as `mqtt.local`, type its number address instead, such as `192.0.2.20`. |

## Next

- [Use the phone and TV apps](guide-phone.md): the easiest way to get alerts.
- [Sell what you print](guide-shop.md): connect a store.
