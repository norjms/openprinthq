import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

// The public demo (demo/README.md) is files only, with no server: OPHQ_DEMO=1 builds the farm that way. Every
// other build is the Node server, as before.
const demo = process.env.OPHQ_DEMO === '1';
const out = demo
  ? (await import('@sveltejs/adapter-static')).default({ pages: 'build-demo', assets: 'build-demo', fallback: 'index.html', strict: false })
  : adapter();

export default defineConfig({
  plugins: [
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: out,
      // OpenPrintHQ Farm is served under the hub's name at /apps/farm (BASE_PATH=/apps/farm
      // at build time). Empty means the site root, as upstream OpenPrintHQ.
      paths: { base: process.env.BASE_PATH || '', relative: false }
    })
  ],
  // Deployed commit SHAs, injected at build time so the /legal AGPL §13 source
  // offer can pin the exact running version of the app + engine. Empty when not
  // provided (e.g. local dev builds), in which case /legal falls back to the repo.
  define: {
    __OPHQ_APP_COMMIT__: JSON.stringify(process.env.OPHQ_APP_COMMIT || ''),
    __OPHQ_ENGINE_COMMIT__: JSON.stringify(process.env.OPHQ_ENGINE_COMMIT || '')
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.CONTROL_PLANE_URL || 'http://localhost:8080',
        changeOrigin: true
      }
    }
  }
});
