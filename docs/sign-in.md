# Signing in

OpenPrintHQ has one sign-in. The hub, the print farm, the desktops, the model library, Laser Crafting and the installer
are all open while it lasts and all closed when it ends, at the same moment, in every tab.

## When it ends

| | |
|---|---|
| Nobody there | after 2 hours |
| In all | after 12 hours, however busy |
| With "Keep me signed in" | after 30 days, with no limit for being away |
| Signing out, anywhere | at once, everywhere in that browser |
| A new password | at once, on every computer |
| In the desktop app | when somebody disconnects the computer (`docs/desktop-app.md`) |

Someone is there when they open a page, move the mouse, type or tap, in any part of OpenPrintHQ, a desktop included.
Pages also ask for things by themselves all day; that does not count.

A page that is open when the sign-in ends empties itself, closes its cameras and desktops, and goes to the sign-in page.
Signing in again comes back to it, and brings every other tab back to its own page too. A line at the bottom warns two
minutes before being away ends it, and a few minutes before the 12 hours are over. Statuses and rights that pages keep
in the browser go with it. Pages are never stored by the browser, so the Back button shows nothing either, and it asks
the hub about a picture it kept every time.

Phones, TVs, the browser add-on, the OrcaSlicer add-on, desktop slicers and anything else with an API key are not
sign-ins. They go on until their key ends or someone disconnects them.

## Who it opens for

A login is not access. The hub puts everyone it invites in the group `hub-users` of its user directory, and takes them
out when they leave or their invite is canceled, with the groups of the desktop apps and shared folders it gave them.
The proxy lets only that group (and the hub's owners) into the farm, the model library and Laser Crafting, and into a
desktop app only who also has it on People. What someone sees and does inside the farm is the hub's list of people,
printers and permissions (`docs/farm.md`), so someone invited who has not accepted yet sees nothing there.

A canceled or expired invite's links stop working. Inviting the same email again replaces the invite; if they never
chose a password, it comes with a new link to do so.

## Owners and the installer

The installer (`/manage`: the installation's settings, updates and backups) opens for the hub's owners: the first owner,
who installed the hub (`HUB_ADMIN_GROUP`), and everyone whose role on People is Owner. No other role opens it.

The hub keeps the added owners in a group of its user directory (`HUB_OWNERS_GROUP`), which the proxy asks for. The
installer then asks the hub about that person at each request (`GET /api/setup/v1/installer-access`), so a changed role or
a removed person is out at once. Two-factor sign-in counts there as everywhere.

The first owner can't be locked out: no other owner changes their role, removes them or gets a password link for their
login, in the hub or in the installer. The first owner's own role in the user directory is not the hub's to change.

## Two-factor sign-in

Off until a person turns it on for their own login: the round button with your initials, **Two-factor sign-in**. After the
password they then also type the 6 digits an authenticator app shows. The page shows a QR code for the app and takes its
first code, then shows ten recovery codes, once.

From then on a password alone opens nothing of theirs, anywhere: a browser that was signed in before is asked for the code
within seconds, and the one that turned it on is not. Nobody else notices anything. Steps that ask for the password again
ask for the password only. Phones, TVs, connected computers and keys are not asked for a code; Devices disconnects them.

| Without the phone | |
|---|---|
| With a recovery code | "Lost your phone?" on the page that asks for the code: username, password and one of the ten codes turn it off. The other nine stop working too. |
| Without one | An owner turns it off on People: "Turn off two-factor" on the person's row, or, for the first owner, the column "Two-factor sign-in" under Whole hub. |
| The only owner, without one | On the machine that runs OpenPrintHQ, with the username at the end: `docker exec $(docker ps -qf name=auth-authelia$) authelia storage user totp delete USERNAME`. Whoever can do that can read everything on the hub anyway. |

Setting it up, new recovery codes and turning it off need the password typed in the last 10 minutes. The event log says who
turned it on or off.

The keys and the check of a code are Authelia's; OpenPrintHQ's build of it decides per person (`openprinthq-auth-portal`,
"Two-factor sign-in"), and the hub tells it what to do over the installation's own network. Ten wrong codes in 15 minutes
and that person's codes are not looked at until the time is over. The hub keeps only a salted hash of each recovery code
(`backend/app/services/two_factor.py`), and takes 5 tries in 15 minutes from one address and 20 for one login. With a
sign-in service that doesn't have it, the menu, the page and the column stay away.

## Steps that ask for the password again

These hand out access that outlives a sign-in, so the password must have been typed in the last 10 minutes. Otherwise
the page asks for it and comes back:

- adding a phone or a TV, making a key for the browser add-on, a phone or anything else
- letting an app in through OAuth (the MCP endpoint)
- inviting someone, adding someone to the hub, changing someone's role, permissions or printers, and making a
  password link for someone
- turning two-factor sign-in on or off, for yourself or for someone else, and making new recovery codes
- on the farm: making any key (API, browser extension, desktop slicer, OrcaSlicer add-on, the read-only token), and
  changing the engine's own keys and accounts

People and Settings keep what was filled in for such a step (`frontend/src/lib/draft.js`), and show it again after
the password. Nothing is sent by itself.

The server refuses the step: 403, `{"detail": "Sign in again to add a phone."}` and the header `Sign-In-Again: 1`. A
request with an API key is judged by the key's permissions alone, as before.

## How it works

The sign-in service is Authelia, which the OpenPrintHQ installer sets up under the hub's name at `/authelia`. The proxy
asks it about every request to the farm, the desktops, the model library, Laser Crafting and `/manage`. The hub asks it
too, itself, about every request that comes with a browser session (`HUB_SIGNIN_URL`, `backend/app/services/signin.py`),
because the hub also serves things that need no sign-in: phones with their keys, shops' webhooks, one-time links.

- The hub sends Authelia the `artisanhub_session` cookie, which the browser sends to the hub because they share a name,
  and asks about the path `/auth/session`. Authelia needs one rule for that path: anyone signed in.
- The hub's own cookie, `ahub`, only remembers which person that is. Alone it opens nothing, and it stops counting
  when Authelia names someone else.
- A connected computer's window gets its session because of its key: the hub asks for one for the person the key stands for
  (`POST /api/openprinthq/computer/session` of OpenPrintHQ's build of Authelia), with the client secret it signs people in
  with, over the installation's own network. What comes through the proxy is refused.
- An answer is used for 3 seconds. When Authelia does not answer, the hub says so (503) and lets nobody in, and nobody
  is signed out by it.
- OpenPrintHQ's build of Authelia (`norjms/openprinthq-auth-portal`) keeps both limits wherever a session is used, says
  in its answers when the session began and ends (`Remote-Session-Since`, `-Idle`, `-Ends`, Unix time), and counts only
  a page someone opened, or a request with `X-OpenPrintHQ-Activity: 1`, as activity.

### In the page

Every page loads `/session-guard.js` first. It asks `GET /auth/session`, which does not renew anything:

```json
{"signed_in": true, "who": "6b86b273ff34", "idle_in": 7112, "ends_in": 43112}
```

`idle_in` and `ends_in` are seconds from now (`idle_in` is null with "Keep me signed in"), and `who` changes when
someone else signs in. When someone is there it sends `POST /auth/activity`, at most once a minute. Only the hub's own
pages may. An app served under the hub's name needs just this in its page:

```html
<script src="/session-guard.js"></script>
```

It gives the page `ophqSession.over()`, for an answer that says 401, and `ophqSession.ask("Sign in again to …")`, for a
403 with `Sign-In-Again: 1`.

### Another provider

Without `HUB_SIGNIN_URL`, as with a hub that signs in at another OpenID Connect provider, the hub keeps the same limits
itself, in its own cookie: `HUB_SESSION_IDLE_MINUTES` (120) and `HUB_SESSION_HOURS` (12). Signing out then sends people
to `HUB_OIDC_LOGOUT_URL`, or to the provider's end-session page.

## Replacing the hub's secrets

`HUB_SESSION_SECRET` may be replaced at any time: everyone signs in once more. The hub also makes the key that locks
stored passwords and tokens of connected services from it, unless `HUB_CONNECTION_KEY` is set. So give the old key along
once, as `HUB_CONNECTION_KEY_OLD`: `hub-connections:` followed by the old session secret, or the old
`HUB_CONNECTION_KEY`. The hub locks everything again with the new key when it starts, and the old one can then go.

After the December 2026 fix (the changelog's security entry), replace what the hub's container was given:
`HUB_SESSION_SECRET` as above, `HUB_SETUP_TOKEN`, `HUB_OIDC_CLIENT_SECRET`, the database's password, and the passwords for
LLDAP and mail. The OpenPrintHQ installer does this by itself with its next update, all but the mail password, which is
yours to change at your mail provider.
