import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-static';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// The Settings page shows the farm's own settings cards, straight from the farm's source (farm/web/src/lib): one copy of
// each, and one page for people. In here they need the farm's address instead of the hub's (lib/settings/farm-base.js).
const farmLib = fileURLToPath(new URL('../farm/web/src/lib', import.meta.url));
const farmCards = {
  name: 'farm-cards',
  enforce: 'pre',
  resolveId(source, importer) {
    if (source === '#lib/base.js' && importer?.replaceAll('\\', '/').includes('/farm/web/src/lib/')) return fileURLToPath(new URL('./src/lib/settings/farm-base.js', import.meta.url));
  }
};

export default defineConfig({
  // The commit an image is built from, for the link to the source of what runs here (AGPL-3.0, section 13).
  define: { __OPHQ_APP_COMMIT__: JSON.stringify(process.env.OPHQ_APP_COMMIT || '') },
  resolve: { alias: { 'farm-web': farmLib }, dedupe: ['svelte', 'openprinthq-ui'] },
  plugins: [
    farmCards,
    tailwindcss(),
    sveltekit({ adapter: adapter({ pages: 'build', assets: 'build', fallback: 'index.html', strict: false }) })
  ],
  server: { fs: { allow: ['..'] }, proxy: { '/apps/farm': 'http://localhost:8080', '/api': 'http://localhost:8080', '/media': 'http://localhost:8080', '/auth': 'http://localhost:8080' } }
});
