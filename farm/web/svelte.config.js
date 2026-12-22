import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// The public demo (demo/README.md) is files only, with no server: OPHQ_DEMO=1 builds the farm that way. Every
// other build is the Node server, as before.
const demo = process.env.OPHQ_DEMO === '1';
const out = demo
  ? (await import('@sveltejs/adapter-static')).default({ pages: 'build-demo', assets: 'build-demo', fallback: 'index.html', strict: false })
  : adapter();

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    adapter: out,
    // OpenPrintHQ Farm is served under the hub's name at /apps/farm (BASE_PATH=/apps/farm
    // at build time). Empty means the site root, as upstream OpenPrintHQ.
    paths: { base: process.env.BASE_PATH || '', relative: false },
    alias: {
      $lib: 'src/lib'
    }
  }
};

export default config;
