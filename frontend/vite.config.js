import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-static';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({ adapter: adapter({ pages: 'build', assets: 'build', fallback: 'index.html', strict: false }) })
  ],
  server: { proxy: { '/api': 'http://localhost:8080', '/media': 'http://localhost:8080', '/auth': 'http://localhost:8080' } }
});
