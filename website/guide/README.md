# The user guide, openprinthq.com/guide

Turns `docs/guide.md` and `docs/guide-*.md` into web pages with a menu and search, made with
[Starlight](https://starlight.astro.build). **To change a chapter, change it in `docs/`.** The chapters are read when the
site is built and are never copied: the hub's Help page uses the same files.

Try it, with Node 22:

    npm ci
    npm run build && npx astro preview

- `scripts/chapters.mjs` reads the chapters. A new `docs/guide-NAME.md` becomes `/guide/NAME/`; add it to the menu in
  `astro.config.mjs`.
- `scripts/check-links.mjs` stops the build when a link, a heading or a picture is missing.
- The last-changed day comes from git, so the build needs the whole history.
- `overrides` in `package.json` holds three packages at versions without known security faults. Take it out once Astro
  brings them itself.
