# openprinthq.com

The product site for [OpenPrintHQ](https://github.com/norjms/openprinthq), served by GitHub Pages at https://openprinthq.com.

## What is where

- `index.html`, `privacy.html` (the privacy policy; each earlier version that still counts is beside it, by its date), `support.html` (the support page), `favicon.svg`: plain files, no
  build step. The app stores link to `/privacy` and `/support`, so those addresses stay.
- `pictures/`: pages of the demo with its example shop, and the phone app's example shop. They never show a real
  installation.
- `guide/`: makes [openprinthq.com/guide](https://openprinthq.com/guide/) from the chapters in `docs/`. To change a
  chapter, change it there.

## How it is published

`.github/workflows/website.yml` puts the plain files and the built guide together. A pull request only builds them. Once a
change here or in a chapter is merged to `main`, it is on the website a few minutes later. When a build fails, the site
stays as it was. https://openprinthq.com/commit.txt names the commit that is live.

The site had a repository of its own until December 31, 2026 (`norjms/openprinthq-site`, now archived), which has its
history until then.

## License

Copyright (C) 2026 James Norman. Licensed under the GNU AGPL-3.0 (`LICENSE` at the top of this repository).
