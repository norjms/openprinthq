// The viewer of the API reference (/api/docs), beside the hub's own pages, so that it opens without the internet.
import { cpSync, mkdirSync } from 'node:fs';
mkdirSync('build/api-viewer', { recursive: true });
for (const f of ['swagger-ui-bundle.js', 'swagger-ui.css', 'LICENSE']) cpSync(`node_modules/swagger-ui-dist/${f}`, `build/api-viewer/${f}`);
