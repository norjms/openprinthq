// A Chromium for the demo's tools and tests: PW_CHROMIUM when set, else the one from the npm package
// @sparticuz/chromium. SPDX-License-Identifier: AGPL-3.0-or-later
import { chromium } from 'playwright-core';
export async function launch(args = []) {
  let executablePath = process.env.PW_CHROMIUM;
  if (!executablePath) executablePath = await (await import('@sparticuz/chromium')).default.executablePath();
  return chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', ...args] });
}
