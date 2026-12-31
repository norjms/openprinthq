<script>
  // One of the farm's own settings cards, on the hub's page. The card is the farm's component and talks to the farm at
  // /apps/farm with the person's own sign-in; farm-part.css gives it the few class names the farm's pages have.
  import './farm-part.css';
  import Card from './Card.svelte';
  /** @type {{ title: string, load: () => Promise<any> }} */
  let { title, load } = $props();
  const part = $derived(load());
</script>

<div class="farm-part">
  {#await part then m}<m.default />
  {:catch}
    <Card {title}><p class="ah-muted">This setting could not be loaded. The hub may have been updated since you opened the page.</p>
      <button type="button" class="btn sm" style="align-self:flex-start" onclick={() => location.reload()}>Load the page again</button></Card>
  {/await}
</div>
