import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-static';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  // The commit an image is built from, for the link to the source of what runs here (AGPL-3.0, section 13).
  define: { __OPHQ_APP_COMMIT__: JSON.stringify(process.env.OPHQ_APP_COMMIT || '') },
  plugins: [
    tailwindcss(),
    sveltekit({ adapter: adapter({ pages: 'build', assets: 'build', fallback: 'index.html', strict: false }) })
  ],
  server: { proxy: { '/api': 'http://localhost:8080', '/media': 'http://localhost:8080', '/auth': 'http://localhost:8080' } }
});
