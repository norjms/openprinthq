<script>
  // A model in 3D, from the bytes of an STL. three is loaded only when a page shows one. A new model keeps the view the
  // person turned it to.
  let { data = null, label = 'The model in 3D', onsize } = $props();
  let host, scene3 = null, failed = $state(false);
  async function start() {
    const THREE = await import('three');
    const [{ OrbitControls }, { STLLoader }] = await Promise.all([import('three/examples/jsm/controls/OrbitControls.js'), import('three/examples/jsm/loaders/STLLoader.js')]);
    if (!host) return null;
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(40, 1, 0.1, 20000), renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    host.replaceChildren(renderer.domElement);
    camera.up.set(0, 0, 1);                                    // a print stands on its bed
    scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.8); key.position.set(-1, -2, 3); scene.add(key);
    const controls = new OrbitControls(camera, renderer.domElement);
    const draw = () => renderer.render(scene, camera);
    controls.addEventListener('change', draw);
    const fit = () => { const w = host?.clientWidth, h = host?.clientHeight; if (w && h) { camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.setSize(w, h); draw(); } };
    const ro = new ResizeObserver(fit); ro.observe(host);
    let mesh = null, bed = null;
    const drop = (o) => { if (o) { scene.remove(o); o.geometry.dispose(); o.material.dispose(); } };
    return {
      show(bytes) {
        const g = new STLLoader().parse(bytes); g.computeBoundingBox();
        const b = g.boundingBox, size = b.getSize(new THREE.Vector3()), mid = b.getCenter(new THREE.Vector3());
        g.translate(-mid.x, -mid.y, -b.min.z);
        const first = !mesh; drop(mesh); drop(bed);
        mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: getComputedStyle(host).getPropertyValue('--ah-accent').trim(), roughness: 0.6 })); scene.add(mesh);
        const most = Math.max(size.x, size.y, size.z, 1), side = Math.ceil((most * 1.6) / 10) * 10;
        bed = new THREE.GridHelper(side, side / 10, 0x8899aa, 0x8899aa); bed.rotation.x = Math.PI / 2; bed.material.transparent = true; bed.material.opacity = 0.35; scene.add(bed);
        if (first) camera.position.set(most * 0.9, -most * 1.7, most * 1.2);
        controls.target.set(0, 0, size.z / 2); controls.update(); fit();
        onsize?.([size.x, size.y, size.z].map((x) => Math.round(x * 10) / 10));
      },
      // The person picked another accent (openprinthq-ui, colors.js).
      recolor() { if (mesh) { mesh.material.color.set(getComputedStyle(host).getPropertyValue('--ah-accent').trim()); draw(); } },
      end() { ro.disconnect(); controls.dispose(); drop(mesh); drop(bed); renderer.dispose(); renderer.forceContextLoss?.(); },
    };
  }
  $effect(() => {
    let over = false, made = null;
    start().then((s) => { if (over) s?.end(); else { made = s; scene3 = s; if (data) s?.show(data); } }).catch(() => { failed = true; });
    return () => { over = true; made?.end(); scene3 = null; };
  });
  const recolor = () => scene3?.recolor();
  let last = null;
  $effect(() => { if (data && data !== last) { last = data; scene3?.show(data); } });
</script>

<svelte:window onophq-colors={recolor} />

<div class="stl" role="img" aria-label={label}>
  <div class="host" bind:this={host}></div>
  {#if failed}<p class="muted">This browser can't show models in 3D. You can still save the model.</p>{/if}
</div>

<style>
  .stl { position: relative; width: 100%; height: 100%; min-height: 18rem; display: grid; place-items: center; border-radius: 14px; background: var(--ah-track); overflow: hidden; }
  .host { position: absolute; inset: 0; }
</style>
