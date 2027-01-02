<script>
  import { base as basePath } from '#lib/base.js';
  import Header from '#lib/components/Header.svelte';
  import Footer from '#lib/components/Footer.svelte';
  import Icon from '#lib/components/AppIcon.svelte';
  import { branding } from '#lib/stores/appearance.js';

  const printers = [
    { name: 'Bambu Lab', models: 'X1 · P1 · A1 · H2D', note: 'AMS, HMS, LAN & cloud' },
    { name: 'Prusa', models: 'MK4 · XL · CORE One', note: 'PrusaLink / Buddy' },
    { name: 'Creality', models: 'K1 · K2 · Ender', note: 'not tested yet' },
    { name: 'Voron / Klipper', models: '2.4 · Trident · V0', note: 'not tested yet' },
    { name: 'OctoPrint', models: 'any OctoPrint host', note: 'not tested yet' },
    { name: 'Snapmaker', models: 'U1 · Artisan · J1', note: 'U1 tested, others not yet' },
    { name: 'FlashForge', models: 'Adventurer · Creator', note: 'not tested yet' },
    { name: 'MKS', models: 'Robin · Klipper boards', note: 'not tested yet' },
    { name: 'Duet / RRF', models: 'Duet 2 · 3 · 6HC', note: 'not tested yet' }
  ];

  const features = [
    { icon: 'home', title: 'Your own private instance', body: 'Every account gets an isolated OpenPrintHQ Farm: its own database, printers and storage. No shared tenancy, no noisy neighbors.' },
    { icon: 'printer', title: 'Multi-brand, one HQ', body: 'Built around OrcaSlicer, so it targets what OrcaSlicer targets: Bambu Lab today, with Prusa, Creality, Klipper/Voron and more in active validation. One queue, one dashboard, every machine.' },
    { icon: 'layers', title: 'OrcaSlicer, built in', body: 'Slice STL and 3MF right in the browser with a bundled OrcaSlicer. No desktop install. Send straight to any printer in your fleet.' },
    { icon: 'camera', title: 'Live monitoring', body: 'Peer-to-peer WebRTC camera streams, temperatures, progress and health in real time. Catch failures before they waste a spool.' },
    { icon: 'shield', title: 'Single sign-on, invites and roles', body: 'Secure Authentik single sign-on with invite-gated onboarding. An owner admin console with per-instance controls and owner and user roles: add teammates in a click.' },
    { icon: 'bolt', title: 'Staggered batch printing', body: 'Fire the same job across many printers at once. Heat-up is serialized per breaker circuit and runs in parallel across circuits, so no breaker trips.' },
    { icon: 'plug', title: 'Reach printers anywhere', body: 'OpenPrintHQ Link reaches printers on another network, behind NAT or CGNAT: remote monitoring and control with no port forwarding.' },
    { icon: 'list-queue', title: 'Fleet queue and scheduling', body: 'One print queue across the whole farm. Assign jobs, reorder, and keep every machine busy from a single command center.' },
    { icon: 'film', title: 'Timelapses and projects', body: 'Automatic per-print timelapses and project organization: capture, group and revisit every build.' },
    { icon: 'spool', title: 'Filament and spool tracking', body: 'Track spools, usage and cost automatically. Know what you have on hand and what a print really costs.' },
    { icon: 'chart', title: 'Statistics and reports', body: 'Success rates, throughput and usage across the fleet, with printable reports for your records or clients.' },
    { icon: 'puzzle', title: 'Integrations', body: 'Per-user read-only tokens expose fleet status to Home Assistant, Homepage and Prometheus, so OpenPrintHQ Farm plugs into your dashboards.' },
    { icon: 'users', title: 'Accessible by design', body: 'Glass that turns to solid panels on request, text scaling, larger targets, underlined links and a legible font. Add your own name, logo and favicon.' },
    { icon: 'key', title: 'Social sign-in', body: 'Sign in with Google, Facebook or Microsoft as well as email. Onboarding stays invite-gated, so you keep control of who joins.' },
    { icon: 'scan', title: 'GenFilament, AI profiles', body: 'Generate tuned filament profiles for new or unusual materials with AI, ready to slice. Available as an optional paid add-on.' },
    { icon: 'lock', title: 'Yours to host', body: 'Self-hostable and fully open source under AGPL-3.0. Your data never has to leave your network.' }
  ];

  const steps = [
    { n: '01', t: 'Create your account', d: 'Sign in and we provision a dedicated instance just for you in seconds.' },
    { n: '02', t: 'Add your printers', d: 'Point OpenPrintHQ Farm at your machines: Bambu Lab, Prusa, Creality, Klipper/Voron, OctoPrint and more.' },
    { n: '03', t: 'Run your farm', d: 'Queue, slice, monitor and manage everything from one command center.' }
  ];
</script>

<svelte:head><title>{$branding.siteName}: one HQ for every printer</title></svelte:head>

<Header />

<div class="ah-root landing">
<!-- HERO -->
<section class="hero">
  <div class="container">
    <span class="chip primary">Open source · AGPL-3.0 · Self-hostable</span>
    <h1>One command center for<br /><span class="grad">every 3D printer.</span></h1>
    <p class="lead">
      {$branding.siteName} brings Bambu Lab, Prusa, Creality, Klipper/Voron and more OrcaSlicer-compatible
      printers into a single private HQ: queue, slice, monitor and manage your whole farm from one place.
      Every user gets their own isolated instance.
    </p>
    <div class="cta">
      <a href="{basePath}/signup" class="btn btn-primary">Launch your HQ</a>
      <a href="/#how" class="btn btn-ghost">See how it works</a>
    </div>
    <div class="stat-row">
      <div><b>9</b><span>kinds of printers, 3 of them tested</span></div>
      <div><b>1</b><span>isolated instance per user</span></div>
      <div><b>100%</b><span>open source</span></div>
    </div>
  </div>
</section>

<!-- PRINTERS -->
<section id="printers" class="section">
  <div class="container">
    <span class="eyebrow">Supported out of the box</span>
    <h2>Built for the printers you actually run</h2>
    <div class="printer-grid">
      {#each printers as p}
        <div class="card card-pad printer">
          <h3>{p.name}</h3>
          <div class="mono models">{p.models}</div>
          <span class="chip">{p.note}</span>
        </div>
      {/each}
    </div>
    <p class="small note-validating">
      OpenPrintHQ Farm targets every printer OrcaSlicer can talk to: Bambu Lab, Prusa, Creality,
      Voron/Klipper (Moonraker), OctoPrint, Snapmaker, FlashForge, MKS and Duet/RepRapFirmware.
      Tried on real printers so far: <strong>Bambu Lab, a Prusa MK4S and a Snapmaker U1</strong>. The
      others are there to use and are marked until somebody has tried them.
    </p>
  </div>
</section>

<!-- FEATURES -->
<section id="features" class="section">
  <div class="container">
    <span class="eyebrow">Everything in one place</span>
    <h2>A real HQ, not a dashboard bolt-on</h2>
    <div class="feature-grid">
      {#each features as f}
        <div class="card card-pad feature">
          <div class="ficon"><Icon name={f.icon} size={20} /></div>
          <h3>{f.title}</h3>
          <p>{f.body}</p>
        </div>
      {/each}
    </div>
  </div>
</section>

<!-- HOW -->
<section id="how" class="section">
  <div class="container">
    <span class="eyebrow">How it works</span>
    <h2>Your own instance in three steps</h2>
    <div class="steps">
      {#each steps as s}
        <div class="step">
          <span class="mono num">{s.n}</span>
          <h3>{s.t}</h3>
          <p>{s.d}</p>
        </div>
      {/each}
    </div>
  </div>
</section>

<!-- OPEN -->
<section id="open" class="section">
  <div class="container open-cta">
    <div class="card card-pad glow">
      <span class="eyebrow">Open by principle</span>
      <h2>Free software. Forever.</h2>
      <p>
        OpenPrintHQ Farm is licensed under the GNU AGPL-3.0. You can read the source, self-host it, audit it and
        improve it. Built on the shoulders of the open 3D-printing community, with full attribution to the
        projects that made it possible.
      </p>
      <div class="cta">
        <a href="{basePath}/legal" class="btn btn-primary">Read the source</a>
        <a href="{basePath}/signup" class="btn btn-ghost">Launch your HQ</a>
      </div>
    </div>
  </div>
</section>

<Footer />
</div>

<style>
  .landing { background: transparent; }
  .hero { padding: 5.5rem 0 3rem; text-align: center; }
  .hero .chip { margin-bottom: 1.4rem; }
  .grad { color: var(--ah-accent-text, var(--ah-accent)); }
  .lead { font-size: 1.2rem; max-width: 60ch; margin: 1.2rem auto 2rem; color: var(--ophq-text-2); }
  .cta { display: flex; gap: 0.8rem; justify-content: center; flex-wrap: wrap; }
  .stat-row { display: flex; gap: 2.5rem; justify-content: center; margin-top: 3rem; flex-wrap: wrap; }
  .stat-row div { display: flex; flex-direction: column; }
  .stat-row b { font-size: 2rem; color: var(--ophq-text); font-family: var(--ah-font-display); font-weight: 500; letter-spacing: -0.03em; }
  .stat-row span { color: var(--ophq-muted); font-size: 0.9rem; }

  .section { padding: 3.5rem 0; }
  .section h2 { margin-top: 0.4rem; margin-bottom: 2rem; }
  .small { font-size: 0.9rem; margin-top: 1.2rem; }
  .note-validating {
    margin-top: 1.4rem; padding: 0.85rem 1.1rem;
    border: 1px solid var(--ophq-border); border-left: 3px solid var(--ophq-accent);
    border-radius: var(--radius-sm); background: var(--ophq-surface);
    color: var(--ophq-text-2); max-width: 90ch;
  }
  .note-validating strong { color: var(--ophq-text); }

  .printer-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 1rem; }
  .printer h3 { margin-bottom: 0.3rem; }
  .printer .models { color: var(--ophq-primary-2); font-size: 0.85rem; margin-bottom: 0.8rem; }

  .feature-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1.2rem; }
  .feature .ficon { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; background: var(--ah-chip-live-bg); color: var(--ah-accent); margin-bottom: 10px; }
  .feature h3 { font-size: 1.1rem; }
  .feature p { font-size: 0.95rem; margin: 0; }

  .steps { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1.2rem; }
  .step { padding: 1.4rem; border-left: 2px solid var(--ophq-primary); background: var(--ophq-surface); border-radius: 0 var(--radius) var(--radius) 0; }
  .step .num { color: var(--ophq-accent); font-size: 1.4rem; font-weight: 700; }
  .step h3 { margin: 0.4rem 0 0.3rem; font-size: 1.1rem; }
  .step p { font-size: 0.95rem; margin: 0; }

  .open-cta .glow { box-shadow: var(--shadow-glow); text-align: center; padding: 3rem; }
  .open-cta p { max-width: 62ch; margin: 1rem auto 1.6rem; }

  @media (max-width: 900px) {
    .printer-grid { grid-template-columns: repeat(2, 1fr); }
    .feature-grid, .steps { grid-template-columns: 1fr; }
  }
</style>
