# Lasers and UV printers

Laser Crafting's overview page (`/crafts/laser`) shows a team's lasers and UV printers and what each is doing. The hub only
reads. It never starts, stops or moves one of these machines, and sends them no jobs.

| Model | `model` | How the hub reaches it |
|---|---|---|
| xTool P2S | `p2s` | On your network, by its address |
| xTool F1 Ultra | `f1ultra` | On your network, by its address |
| eufyMake E1 | `e1` | Through its maker's message service, with your eufyMake account |

A machine is asked when somebody looks at the page and its last answer is older than 10 seconds (30 for the E1).

## xTool

Older firmware answers over HTTP on port 8080, newer firmware over a TLS WebSocket on port 28900. The hub tries both, so a
firmware update needs nothing from you. The hub's machine must reach the laser on that port. Some newer firmware wants the
machine's button pressed once: the page then shows Connect. The token the machine gives is kept locked in the database.

xTool publishes no description of this. It comes from the [ha-xtool](https://github.com/thecodingdad/ha-xtool) project (MIT).

## eufyMake E1

The E1 has no open port on your network that a hub in a container can use, so the hub listens where the maker's own program
does: eufyMake's message service. You sign in once with your eufyMake account. The password is sealed for eufyMake's server,
used once, and not kept. The hub keeps the printer's own key, your account's number and its email address, locked. Without the
internet the E1 shows as not answering. Removing the printer on the page removes the key.

What the messages mean comes from the [liberatedbread protocol notes](https://github.com/liberatedbread/liberatedbread-protocol-specs)
(Apache-2.0) and the [E1 monitor](https://github.com/deadmeat75/eufymake-e1) (MIT).

## The API

Reading needs the permission to see the team. The rest needs the permission to connect outside services.

| Request | |
|---|---|
| `GET /api/machines/v1` | The machines with `status` (`state`, `text`, and where known `elapsed_s`, `left_s`, `progress`, `lid`, `supplies`, `waste_full`, `firmware`, `serial`), and the models that can be added |
| `POST /api/machines/v1` | `model` with `host` and `name`, or for the E1 `email`, `password` and `region` (`us`, `eu`). It can answer `needs_code` with a `step`: send the same again with the mailed `code` and that `step` |
| `POST /api/machines/v1/{id}/pair` | Waits up to 30 seconds for the press of the machine's button |
| `PATCH /api/machines/v1/{id}` | `name` |
| `DELETE /api/machines/v1/{id}` | Takes it off the hub. The machine stays as it is |

`state` is one of `idle`, `ready`, `working`, `paused`, `done`, `busy`, `asleep`, `updating`, `error`, `pairing`, `signin`,
`offline` and `unknown`.
