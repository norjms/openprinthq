<script>
  // The OpenPrintHQ installer's own pages, when one looks after this hub (docs/updates.md).
  import Card from './Card.svelte';
</script>

<Card id="installer" title="Backups and the installer">
  {#snippet side()}<a class="btn sm" href="/manage/" data-sveltekit-reload>Open the installer</a>{/snippet}
  <p class="ah-muted" style="margin-top:-6px">Backups and restoring one, the apps that are installed, the hub's name and address, and this machine's own updates. It asks for a sign-in of its own.</p>
</Card>
