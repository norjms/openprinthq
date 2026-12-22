# The public demo

The code behind demo.openprinthq.com: the hub's and the farm's own pages, with example data, in the visitor's browser.
How it works, how to build it, and what keeps it apart from a real installation: [docs/demo.md](../docs/demo.md).

| Folder | |
|---|---|
| `src/` | What runs in the visitor's browser: the stand-in for the hub and the farm (`sim.js`, `live.js`), the service worker, the bar, the popup and the suggestion form |
| `relay/` | The mailbox on Cloudflare: the latest status and stills, and suggestions until they are picked up |
| `feed/` | The program at home that fills the mailbox, and the camera switch |
| `seed/`, `snapshot/` | The example shop, and what a throwaway hub and farm answered about it |
| `tools/` | Making the snapshot, the pictures and the private-data check |
| `test/` | `node --test test/*.test.mjs` |
