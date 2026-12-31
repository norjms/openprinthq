import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

export default defineConfig({
  site: 'https://openprinthq.com',
  base: '/guide',
  trailingSlash: 'always',
  telemetry: false,
  integrations: [
    starlight({
      title: 'OpenPrintHQ',
      description: 'The user guide of OpenPrintHQ: install it, add your printers and filament, and make your first print.',
      favicon: '/favicon.svg',
      customCss: ['./src/styles/openprinthq.css'],
      components: {
        SiteTitle: './src/components/SiteTitle.astro',
        SocialIcons: './src/components/SiteLinks.astro',
        ThemeProvider: './src/components/DarkOnly.astro',
        ThemeSelect: './src/components/Nothing.astro',
        Footer: './src/components/Footer.astro'
      },
      expressiveCode: { themes: ['github-dark'], styleOverrides: {
        borderRadius: '12px', borderColor: '#2f404c', codeBackground: '#121b22',
        frames: { terminalBackground: '#121b22', terminalTitlebarBackground: '#1a2730', terminalTitlebarBorderBottomColor: '#2f404c' }
      } },
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 },
      lastUpdated: true,
      // The titles come from the chapters themselves.
      sidebar: [
        { label: 'All chapters', slug: 'index' },
        { label: 'Start here', items: ['install', 'first-steps', 'add-printer', 'filament', 'first-print'] },
        { label: 'Models and printing', items: ['models', 'slicers', 'queue'] },
        { label: 'Shop', items: ['shop'] },
        { label: 'Phones and other services', items: ['phone', 'connections'] },
        { label: 'Keep it running', items: ['cameras', 'printer-care', 'backups'] }
      ]
    })
  ]
});
