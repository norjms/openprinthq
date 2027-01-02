<script>
  import ProgressBar from './ProgressBar.svelte';
  /** What a printer is doing, in one line under its video: its name and state, the job, how far it is, the time left
   *  and the temperatures.
   *  @type {{ name: string, state?: string, tone?: string, job?: string, progress?: number | null, left?: string, layer?: string, temps?: string[],
   *  status?: import('svelte').Snippet }} status takes the place of the state's label. */
  let { name, state: doing = '', tone = 'neutral', job = '', progress = null, left = '', layer = '', temps = [], status } = $props();
</script>

<div class="line" data-testid="print-line">
  <div class="who"><b>{name}</b>{#if status}{@render status()}{:else if doing}<span class="chip {tone === 'neutral' ? '' : tone}">{doing}</span>{/if}
    {#if job}<span class="job" title={job}>{job}</span>{/if}</div>
  {#if progress != null}
    <div class="bar"><ProgressBar value={progress} label="{name} progress" /><span class="num">{Math.round(progress)}%</span></div>
  {/if}
  <div class="more">{#each [left, layer, ...temps].filter(Boolean) as t (t)}<span>{t}</span>{/each}</div>
</div>

<style>
  .line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; padding: 10px 18px; background: var(--ah-page, #131c23); color: var(--ah-text); font-size: calc(14px * var(--ophq-text-scale, 1));
          border-top: 1px solid var(--ah-row-line); }
  .who { display: flex; align-items: center; gap: 10px; min-width: 0; max-width: 100%; }
  .job { color: var(--ah-text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .bar { flex: 1 1 200px; display: flex; align-items: center; gap: 10px; min-width: 160px; }
  .bar > :global(:first-child) { flex: 1; }
  .num { font-weight: 600; font-variant-numeric: tabular-nums; }
  .more { display: flex; flex-wrap: wrap; gap: 4px 16px; color: var(--ah-text-2); font-variant-numeric: tabular-nums; }
</style>
