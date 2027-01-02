# openprinthq-ui

The shared look of every OpenPrintHQ app: the hub, the farm, the sign-in, the installer and the
companion apps. The look is "glass over a live feed": translucent cards over a dark blue page.

One source, `tokens/tokens.json`, generates:

| File | For |
|---|---|
| `dist/theme.css` | CSS custom properties (`--ah-*`) for every web app |
| `dist/tailwind.css` | a Tailwind 4 `@theme` mapping those properties |
| `dist/openprinthq_ui.dart` | the Flutter phone app |
| `dist/openprinthq_ui.h` | the OrcaSlicer recolor |
| `dist/tokens.json` | anything else |
| `dist/mark.svg`, `dist/mark-mono.svg` | the OpenPrintHQ mark: on its accent tile, and in the text's color |
| `dist/app-icon.svg` | phone and desktop app icons, full bleed on the page gradient |

Plus `src/lib/base.css` (shared classes), `src/lib/fonts.css` (Manrope, Sora and JetBrains Mono, all SIL Open Font
License) and Svelte 5 components: AppShell, Sidebar, GlassCard, WidgetCard, Button, Chip, StatusMenu, ZoomStage, PrintLine, Segmented, Toggle, Field,
GridTable, ProgressBar, Banner, ColorChoice, Icon and Mark (the OpenPrintHQ mark beside the product name, used by the Sidebar).

## Use it

Inside this repository, an app takes it from the folder, installed as a copy (`install-links=true` in the app's
`.npmrc`), so every app always has the current look:

```json
"openprinthq-ui": "file:../ui"
```

(`file:../../ui` from `farm/web`.)

From outside, use a release: `ui-vX.Y.Z` tags of `norjms/openprinthq`, with the package in `ui/`. Releases up to
0.3.0 are also tagged `vX.Y.Z` in the archived `norjms/openprinthq-ui`.

Then, once in the app's root layout:

```js
import 'openprinthq-ui/fonts.css'; // leave out where fonts must not load, such as the offline installer
import 'openprinthq-ui/theme.css';
import 'openprinthq-ui/base.css';
import { applyTheme } from 'openprinthq-ui/themes';
applyTheme(document.documentElement, savedTheme, savedTransparency);
```

The outer element gets the class `ah-root`; `AppShell` sets it for desktop pages.

## Themes

`glass-dark` is the only theme. Themes are named so that a light or high-contrast theme can be added in
`tokens/tokens.json` and `src/lib/themes.js` without changing apps. `resolveTheme` maps any older saved value, such
as the hub's former skins, to the default. Transparency follows the device's "reduce transparency" setting unless
`data-transparency` is `on` or `off`; off swaps glass for solid panels.

## A person's own colors

A person can pick an accent and a background tint. `src/lib/colors.js` works out everything that follows from the two, and
no app repeats any of it:

```js
import { setColors, keepColors } from 'openprinthq-ui/colors';
setColors(document.documentElement, { accent: '#7c3aed', tint: '#2347c4' }); // '' is the theme's own color
keepColors({ accent: '#7c3aed', tint: '#2347c4' });                          // for the next page's first paint
```

- `colorOverrides({ accent, tint })` returns `values`, the `--ah-*` properties to set over the theme's, and `adjusted`, what had
  to move to stay readable. `colorNotes(adjusted)` has the words for it. Nothing chosen gives no values. It throws for
  anything that is not `#rrggbb` or empty; `setColors` and `keepColors` take such a value as nothing chosen.
- A tint keeps the lightness (OKLCH) and the opacity of `page`, `page-mid`, `page-top`, `solid-panel`, `table-head`, `field` and
  `panel`, and changes their hue and, up to 1.5 times the theme's, their chroma.
- An accent has three versions. `--ah-accent-fill` is for fills with words on them, as picked. `--ah-accent` is for lines, bars,
  icons and the focus ring, and is made lighter until it passes 3:1. `--ah-accent-text` is for words in the accent color and
  passes 4.5:1, like `--ah-link`. The first and last exist only while an accent is chosen, so they are written with the theme's
  behind them: `var(--ah-accent-fill, var(--ah-accent))`.
- A shade of a page color that is not in the theme follows the tint when it is made from one that is:
  `rgb(from var(--ah-field) r g b / 0.6)`. Write no page color out as a number in an app, except over a picture, such as
  the dark edges of a camera.
- A page that draws with the accent itself (a canvas, 3D) draws again on the window's `ophq-colors` event.
- `src/lib/first-paint.js` stands inline in the hub's and the farm's `app.html`, and as a file in Laser. `test/copies.test.mjs`
  compares these copies, and Laser's copy of `colors.js`, with the ones here.
- `ACCENTS` and `TINTS` are what Settings offers, with the ColorChoice component.

Success, attention and failure never change. The numbers in `dist/` are the theme's, for every app, and know nothing of this.

## Rules the values keep

- Text on glass passes 4.5:1 over every stop of the page gradient; muted text under 18px is 0.85 for that reason.
- A person's own accent and tint keep that rule: a color that does not pass moves to the nearest lightness that does.
- Chips, badges and banners sit on a dark underlay so their text passes over the lightest page stop and camera feeds.
- Accent `#8fd3ff` is live data, primary actions and selection; `#ffb38a` needs attention; `#e66767` is failure only.
- No em dashes in copy. Icons are stroke SVG, never emoji.

## Develop

```sh
npm install
npm test               # builds, checks the golden files, contrast, themes, copy rules
npm run check          # svelte-check
npm run gallery        # builds the gallery
node scripts/gallery-check.mjs   # renders it at 1920 x 1080 and 1280 x 860; fails if the page scrolls
```

A change to `tokens/tokens.json` changes `dist/`: rerun the build, review, and copy `dist/*` to `test/golden/`.

## License

MIT. The bundled fonts keep their own SIL Open Font License.
