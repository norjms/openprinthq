# The Settings page

`/settings` holds every setting of an installation: the hub's own and the print farm's. A person sees one page, in groups by what
they want to do, with a search box. What it is made of:

- `frontend/src/lib/settings/sections.js` lists the groups and every card: its title, the words people look for it by, who gets to
  see it, and the component that draws it. A new setting starts there. `ELSEWHERE` holds settings that stay on a page of
  their own (People, Connections, Devices), so that the search finds them too.
- The hub's cards are in the same folder. They save through `/api/settings` (this team, permission `settings`), `/api/farm/settings`
  (the team's farm rules) and `/api/me/prefs` (one person), and send only what changed.
- The farm's cards are the farm's own components, `farm/web/src/lib/components`. The hub's build takes them in under the name `farm-web`
  (`frontend/vite.config.js`), and each is fetched when its group is opened. They talk to the farm at `/apps/farm/api` with the
  person's own sign-in. They use `ah-*` classes and the design tokens only, and sizes in px times `--ophq-text-scale`, because the two
  programs count `rem` differently.

## Who sees what

The page shows a card to people who may change it, and the server it saves to decides. Nothing about rights lives in the page.

| Card is for | Decided by |
|---|---|
| everyone | the hub, for their own account |
| permission `settings`, `api_keys` | the hub's roles |
| who may change the installation | the hub (`can_change` in `GET /api/crafts/v1`) |
| who controls the farm, or owns it | the farm (`farm/control-plane/src/rights.js`), asked with `GET /apps/farm/api/auth/me` |

Someone who controls the farm and has no other role reaches the farm's settings here and sees nothing of the hub's.

## Addresses

`/settings?tab=GROUP` opens a group and `/settings?tab=GROUP#CARD` brings a card into view: the ids are in `sections.js`. The names of the old
tabs still work, and the farm sends `/apps/farm/app/settings` and `/apps/farm/app/instances` here.

## A farm on its own

A farm without the hub draws the same cards on its own page, `/app/settings`. A farm at an address of its own keeps them
there too, and the hub's page links to it. It also saves each person's own look there, their accent and background color
included (`PUT /api/appearance`). Under a hub, the colors come from the hub.
