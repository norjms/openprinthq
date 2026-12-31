<script>
  // A sentence with a number in it: "Say a loaded spool is low at [150] g". Saved when the box is left.
  /** @type {{ before: string, after?: string, value: any, min?: number, max?: number, step?: number|string, width?: string, onsave: (n: number) => any }} */
  let { before, after = '', value, min = 0, max, step = 1, width = '5.5rem', onsave } = $props();
</script>

<label>{before} <input class="input" style="width:{width}" type="number" {min} {max} {step} {value} aria-label="{before} {after}"
    onchange={(e) => { if (e.currentTarget.value !== '') onsave(Number(e.currentTarget.value)); }} /> {after}</label>

<style>
  label { line-height: 2.6; }
  input { display: inline-block; margin: 0 4px; }
</style>
