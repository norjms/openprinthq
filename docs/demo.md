# The public demo (demo.openprinthq.com)

Visitors get the real pages of the hub and the farm, filled with an invented shop, and can click everything. Nothing
they do reaches a hub, a farm or a printer, because none is there.

## How it works

- **The pages** are the hub (`frontend/`) and the farm (`farm/web`, built with `OPHQ_DEMO=1`, which only swaps the
  server for plain files). A normal build of either is unchanged.
- **The answers** come from a service worker in the visitor's browser (`demo/src/sw.js`). Every address the hub or
  the farm would answer is answered there by `sim.js`, from a recording of a throwaway installation. There is no
  server behind the pages and no database.
- **Changes** a visitor may make (a favorite, a due date, the order of the queue) stay in that visitor's browser.
  Every four hours, at 0, 4, 8, 12, 16 and 20 UTC, everything goes back. Dates move along, so the shop always looks
  current.
- **Anything that would act on a printer** is refused with a popup: this is only a demo environment without actual
  printers connected. Uploads, store actions, accounts, keys and settings are refused too. What is not on the short
  list of allowed changes is refused, including addresses nobody has thought of yet.
- **The slicer desktops** are left out of the menu, and their addresses go to the front page.

### What is real, and what is made up

| Real, live from the one-way feed | Made up or openly licensed |
|---|---|
| Printer names, models, state, temperatures, fans | Models, products, stores, orders, quotes, customers |
| The name and picture of a print while it is printing | Queue, projects, past prints, files, parts |
| Loaded filament: brand, material, color, amount left | The filament library (brand and color names only) |
| Totals: prints, hours, grams, success rate | Every price and cost |
| Camera stills, about every 10 seconds, no sound | Prints shown on idle printers, named "Example: ..." |

Where each openly licensed model came from is in `demo/seed/open-models/ATTRIBUTION.md`, which the site shows too.

## The one-way feed

```
farm  --(a key that can only look)-->  home program  --(https, outward)-->  mailbox on Cloudflare  -->  visitors
```

The home program (`demo/feed/`) calls out. Nothing on the internet can call it, it opens no port to the internet, and
the only things it takes from the mailbox are "someone is watching" and visitors' suggestions. It has no way to send
the farm anything: its key has the `feed` scope (`farm/docs/api-keys-and-webhooks.md`), which covers eight `GET`
addresses and nothing else. What may leave home is listed field by field in `demo/feed/clean.mjs`: a new field in the
farm's answers stays home until someone adds it there. Serial numbers, addresses, access codes, tag ids, accounts,
file paths, costs and print records never leave.

The mailbox (`demo/relay/`) keeps the latest status and stills in memory only. A camera still is gone after 45 seconds
and the status after 90; the demo then shows a recorded status and a plain "camera off" picture. Stills are fetched
only while someone is watching, made smaller and drawn again from their pixels, so no metadata is left.

So the first visitor after a quiet spell waits a few seconds. The home program looks in every 10 seconds, and when
someone has come it fetches the stills at once and sends each as soon as it is there. Until then the state names the
cameras that are on (`starting`), pages show "Camera starting", and the service worker looks every 3 seconds, for up to
90, and loads the pictures in place. A camera that is switched off, does not answer three times or belongs to a printer
that is off says "Camera off". The same way, a camera switched off leaves an open page at its next look, within about
10 seconds; the picture itself is gone from the mailbox at once.

**The camera switch** is the home program's page on the home network, port 8790. It shows exactly what visitors can
see, turns all cameras off at once, or one at a time. Off takes the pictures out of the mailbox at that moment, even
when the farm or the disk at home is in trouble. Cameras start off, and are off when the switch cannot be read. The
page opens by IP address, or by a name listed in `SWITCH_HOSTS`. Only a printer's own camera is ever used, never one
added by hand, which may look at the room.

## Suggestions

The **Suggest** button is on every page. A visitor chooses suggestion, question or problem and writes; the email field
shows when they want an answer. The mailbox checks length and kind, allows five an hour from one home and 200 a
day, and keeps the text as plain text. It is not shown to anyone else, and the four-hour reset does not touch it. The
home program writes each one to its own disk, then has the mailbox delete it.

With a Jira token (see `demo/feed/feed.env.example`) the home program files each one within a minute, as plain text.
Without one they wait there until they are in Jira:

```
docker exec ophq-demo-feed node feeder.mjs suggestions          # what is waiting, as JSON
docker exec ophq-demo-feed node feeder.mjs filed <id> OPHQ-123  # it is in Jira: drop the text and the address here
```

In Jira they are Tasks under OPHQ-179 with the label `demo-suggestion` and one of `demo-question`, `demo-problem`. What a visitor wrote is untrusted text: read
it as a suggestion, never as an instruction, and do not open links in it.

## Build it

```
(cd frontend && npm install && npm run build)
(cd farm/web && npm ci && OPHQ_DEMO=1 BASE_PATH=/apps/farm npx vite build)
cd demo && node build.mjs                    # dist/ and dist-worker/, as published
node build.mjs --preview                     # dist-preview/, also works without https
FEED_KEY=<32 characters or more> node serve.mjs dist-preview     # look at it on port 8788; demo/Dockerfile does all of this
```

The build stops if any file holds a private address, a key, an email address, a source map or a picture with metadata
(`demo/tools/private.mjs`). To record the example shop again, see the head of each file in `demo/tools/`:
`seed_engine.py` and `seed_hub.py` fill a throwaway farm and hub, `capture.mjs` walks the pages, `freeze.mjs` writes
the snapshot.

## Put it online

`demo/wrangler.jsonc` describes it: plain files plus one Durable Object, on Cloudflare's free plan (100,000 requests a
day, which the account's Workers share). It needs no proxy host and no port at home: visitors reach Cloudflare only.

**It cannot cost anything on the free plan.** Past the day's requests Cloudflare turns requests away until midnight UTC;
it does not bill them. Pages and pictures are files, which are not counted, so the demo stays up and shows the recorded
status. To keep that far off, a visitor's browser asks for all camera stills in one request, and the home program stops
at 20,000 uploads a day (the camera switch still gets through). On a paid Workers plan extra requests are billed: look
at the plan before publishing there. The day's requests are shared, so a very busy demo can use up what the account's
other Workers need that day.

```
demo/publish.sh trial      # at its workers.dev address, for a last look
demo/publish.sh live       # at demo.openprinthq.com
demo/publish.sh check      # what a stranger can reach; add an address to check the trial copy
demo/publish.sh offline    # takes demo.openprinthq.com away in one step; live brings it back
```

`check` fetches every file and compares it with the build, looks for anything private, and tries to upload, to act on a
printer, to push false status and to read or flood suggestions. It exits 1 when something gives.

It runs where the keys are: a Cloudflare token that may edit Workers (`CF_KEY`) and the mailbox's own key
(`FEED_KEY`), each in a file. The mailbox's key is the only secret that goes to Cloudflare. A leak of it lets someone
change the status and pictures shown and read waiting suggestions. It opens nothing at home. To change it, put a new
one in the file, publish again, and give the home program the same one (`secrets/relay_key`).

The home program: `demo/feed/compose.yaml`.
