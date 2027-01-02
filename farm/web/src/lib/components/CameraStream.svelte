<script>
  import { base as basePath } from '#lib/base.js';
  // A camera's live view. Pictures (CameraImg) show at once and whenever nothing moves; go2rtc's own player
  // (#lib/cameraPlayer.js) or, for a camera the engine holds, the engine's MJPEG stream takes over when it plays.
  //
  // The rule that keeps this honest: the pictures are only given up once video MOVES. A connection, a track or a
  // `playing` event is not a picture, and treating them as one is what produced black tiles labelled LIVE.
  import { onMount, onDestroy, untrack } from 'svelte';
  import CameraImg from './CameraImg.svelte';
  import { writeFrame } from '#lib/camcache.js';
  import { engineStreamFor, engineStreamFirst, engineStreamUrl } from '#lib/cameraChoice.js';

  let {
    printerId, tick = 0, alt = 'camera', title = '',
    mode = 'fill', onclick = null,
    // onerror: a still failed to load; onframe: a picture arrived, still or live.
    onerror = null, onframe = null,
    // The printer's camera to show, from its camera list (printerCameras.svelte.js); null shows its first one.
    // A parent changing it remounts this ({#key}), so it is read once.
    camera = null,
  } = $props();

  // ?stream= names the camera for the control-plane; without it, it shows the printer's first camera.
  const streamQs = camera ? `?stream=${encodeURIComponent(camera.stream_name)}` : '';
  // A camera that does not play as video (go2rtc cannot pull it, or got nothing last time) is shown as pictures
  // at once, without nine seconds of trying for video first.
  const videoPossible = !camera || camera.live !== false;

  // Where video does not play, a camera the engine holds plays as the engine's MJPEG stream: a Klipper webcam, or a
  // Bambu printer's port 6000 preview at once, then its cloud camera at up to 10 frames a second. Pictures (CameraImg) show until
  // its first frame, and again if it fails.
  const engineStream = engineStreamFor(camera);
  const mjpegFps = mode === 'fill' ? 5 : 10;     // a grid tile needs fewer frames than the big view
  let mjpegOn = $state(engineStreamFirst(camera));
  let mjpegShowing = $state(false);
  let mjpegKey = $state(0);
  let mjpegEl = $state(null);
  let mjpegTimer = null;
  let mjpegWatch = null;

  // `beside`: while video still shows, to take over from it with the first picture.
  function startMjpeg(beside = false) {
    if (destroyed || (live && !beside) || !engineStream || mjpegOn) return;
    clearTimeout(mjpegTimer); mjpegTimer = null;
    mjpegOn = true;
  }
  // The size of the picture says what the events do not. Some browsers never fire load for a stream that has not
  // ended, and when a playing stream breaks (the engine restarts, a laptop changes networks) Chrome and Safari blank
  // the picture and fire nothing at all. So this watches for as long as the stream is up: twice without a picture in
  // a row is a broken one, which goes back to stills at once and opens again after two seconds.
  function watchMjpeg() {
    clearInterval(mjpegWatch);
    let blank = 0;
    mjpegWatch = setInterval(() => {
      if (!mjpegOn) { clearInterval(mjpegWatch); return; }
      if (mjpegEl && mjpegEl.naturalWidth > 0) { blank = 0; if (!mjpegShowing) mjpegLoaded(); return; }
      if (mjpegShowing && (blank += 1) > 1) mjpegFailed(2000);
    }, 250);
  }
  function mjpegLoaded() { mjpegShowing = true; if (live) stopVideo(); onframe?.(); }
  function mjpegFailed(retryIn = 20000) {
    mjpegShowing = false;
    mjpegOn = false;
    clearTimeout(mjpegTimer);
    mjpegTimer = setTimeout(() => { mjpegTimer = null; mjpegKey += 1; startMjpeg(); }, retryIn);
  }
  function stopMjpeg() {
    mjpegOn = false;
    mjpegShowing = false;
    clearTimeout(mjpegTimer); mjpegTimer = null;
    clearInterval(mjpegWatch);
  }
  $effect(() => { if (mjpegOn && mjpegEl) watchMjpeg(); });
  // A still that fails late, once live pictures are up, says nothing about the camera.
  function stillFailed() { if (!live && !mjpegShowing) onerror?.(); }

  let live = $state(false);       // video moves
  let direct = $state(false);     // ... over WebRTC, straight from the farm's network
  let host = $state(null);        // where the player goes
  let player = null;
  let watch = null;
  let retryTimer = null;
  let slow = false;               // the video's clock runs slow
  let destroyed = false;

  // go2rtc's player connects again by itself, but it does not look at the picture: a camera that goes away leaves the
  // last one standing with the connection open. So this looks twice a second whether the video moves. Ten seconds
  // without, on a page in view, and the pictures are back; the player starts afresh after a pause.
  //
  // Some printers' cameras stamp their video wrongly: a Bambu Lab printer was seen sending four pictures a second and
  // stamping them as thirty, so a player runs dry after each one. Where the video's clock falls behind like that and the engine has the
  // same camera, the engine's stream takes over, which shows each picture as it comes.
  function startVideo() {
    if (destroyed || !player) return;
    host.append(player);
    let at = -1;
    let moved = Date.now();
    let jpeg = false;
    slow = false;
    let pace = null;              // [time, the video's clock] a while ago
    const began = moved;
    player.onjpeg = () => { jpeg = true; moved = Date.now(); playing(); };
    clearInterval(watch);
    watch = setInterval(() => {
      const v = player.video;
      if (!v || document.hidden) { moved = Date.now(); pace = null; return; }
      // A WebRTC clock runs on without pictures, so there the pictures are counted. And a picture needs a size and
      // more than the stream's header (readyState 2), which can carry a made-up size of its own.
      const now = player.plays === 'webrtc' ? (v.getVideoPlaybackQuality?.().totalVideoFrames ?? v.currentTime) : v.currentTime;
      if (v.videoWidth && v.readyState >= 2 && !v.paused && now !== at) {
        at = now; moved = Date.now(); playing();
        if (!engineStream || direct) return;
        pace ??= [moved, now];
        if (moved - pace[0] < 4000) return;
        if (now - pace[1] >= 2.5) { pace = [moved, now]; return; }
        slow = true;
        if (!mjpegTimer) startMjpeg(true);
        return;
      }
      // The player starts over (it closes while the page is out of view): the last picture, not a black box.
      if (live && !jpeg && !v.videoWidth) { live = false; at = -1; pace = null; }
      if (!live && Date.now() - began > 5000) startMjpeg();       // meanwhile, the engine's stream
      if (Date.now() - moved > (live ? 10000 : 15000)) stopVideo();
    }, 500);
  }
  function playing() {
    direct = player.plays === 'webrtc';
    if (live) return;
    live = true;
    stopMjpeg();                  // one stream is enough
    onframe?.();
  }
  function stopVideo() {
    clearInterval(watch);
    live = false;
    startMjpeg();
    player.remove();              // go2rtc's player closes its connection 5 seconds later
    // A camera with no stream from the engine has only a picture a minute meanwhile, so it is tried again soon.
    clearTimeout(retryTimer);
    retryTimer = setTimeout(startVideo, slow ? 15 * 60 * 1000 : engineStream ? 120000 : 10000);
  }

  // A browser that wants a tap before it plays anything (an iPhone saving power) gets it with the first one.
  function tapped() { if (!live) player?.video?.play().catch(() => {}); }

  async function openVideo() {
    if (!videoPossible) return;
    // STUN and, where the farm has it, a short-lived TURN relay; without this answer, the player's own STUN servers.
    const ice = fetch(basePath + '/api/camera/ice', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [{ cameraPlayer }, servers] = await Promise.all([import('#lib/cameraPlayer.js'), ice]);
    if (destroyed) return;
    player = cameraPlayer(`${basePath}/api/camera/mse/${printerId}${streamQs}`, {
      iceServers: servers?.iceServers, className: mode,
      jpeg: !engineStream,        // a webcam's pictures play better as the engine's stream
    });
    if (onclick) player.addEventListener('click', onclick);
    startVideo();
  }

  // What was on screen last is what the next page shows first, so live pictures are kept too: once a minute, and
  // when the view goes away.
  function keepFrame() {
    const el = live ? player?.video : mjpegShowing ? mjpegEl : null;
    if (camera && el) writeFrame(camera.stream_name, el, printerId);
  }
  let lastTick = tick;
  $effect(() => { if (tick !== lastTick) { lastTick = tick; untrack(keepFrame); } });

  onMount(() => {
    openVideo().catch(() => startMjpeg());
    window.addEventListener('pagehide', keepFrame);
    document.addEventListener('visibilitychange', keepFrame);
    return () => {
      window.removeEventListener('pagehide', keepFrame);
      document.removeEventListener('visibilitychange', keepFrame);
    };
  });
  onDestroy(() => { keepFrame(); destroyed = true; clearTimeout(retryTimer); clearInterval(watch); player?.remove(); stopMjpeg(); });
</script>

<svelte:window onpointerdown={tapped} />

<div class="wrap {mode}">
  <div class="player" class:hidden={!live} bind:this={host}></div>
  {#if mjpegOn}
    {#key mjpegKey}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
      <img bind:this={mjpegEl} class="mjpeg {mode}" class:hidden={live || !mjpegShowing} {alt} {title}
           src={`${engineStreamUrl(basePath, printerId, mjpegFps)}&v=${mjpegKey}`}
           onload={mjpegLoaded} onerror={() => mjpegFailed()} onclick={onclick} />
    {/key}
  {/if}
  {#if !live && !mjpegShowing}
    <CameraImg {printerId} {tick} {alt} {title} {mode} {onclick} onerror={stillFailed} {onframe} {camera} />
  {/if}
  <!-- A still frame and a live stream look identical, so say which this is.
       Otherwise a snapshot up to a minute old reads as current video. -->
  <span class="badge" class:islive={live || mjpegShowing} title={live
      ? (direct ? 'Live video, streaming directly from your network' : 'Live video, through the farm over HTTPS')
      : mjpegShowing
        ? 'Live pictures from the printer, through the farm (up to ' + mjpegFps + ' a second)'
        : 'Still frames, refreshed every 60 seconds. A live connection could not be established.'}>
    {live || mjpegShowing ? 'Live' : 'Snapshot'}
  </span>
</div>

<style>
  .wrap { position: relative; display: inline-block; }
  .wrap.fill { display: block; width: 100%; height: 100%; }
  .badge { position: absolute; top: 8px; right: 8px; z-index: 2;
           padding: 1px 8px; border-radius: 999px; font-size: calc(11px * var(--ophq-text-scale, 1)); text-transform: uppercase;
           letter-spacing: 0.08em; font-weight: 600; pointer-events: none;
           background: rgb(from var(--ah-field) r g b / 0.6); color: var(--ah-text-2); border: 1px solid var(--ah-glass-line); }
  .badge.islive { background: linear-gradient(var(--ah-chip-ok-bg), var(--ah-chip-ok-bg)), rgb(from var(--ah-field) r g b / 0.6); border-color: var(--ah-chip-ok-line); color: var(--ah-chip-ok-text); }
  img.mjpeg.fill { width: 100%; height: 100%; object-fit: cover; display: block; cursor: pointer; }
  img.mjpeg.detail { width: 100%; max-width: 640px; aspect-ratio: 16 / 9; object-fit: contain; background: var(--ah-panel); border: 1px solid var(--ah-panel-line); border-radius: var(--ah-radius-choice); display: block; cursor: pointer; }
  img.mjpeg.contain { max-width: 96vw; max-height: 92vh; border-radius: var(--ah-radius-choice); border: 1px solid var(--ah-glass-line); display: block; }
  .wrap :global(ophq-camera.fill video) { width: 100%; height: 100%; object-fit: cover; display: block; cursor: pointer; }
  .wrap :global(ophq-camera.detail video) { width: 100%; max-width: 640px; aspect-ratio: 16 / 9; object-fit: contain; background: var(--ah-panel); border: 1px solid var(--ah-panel-line); border-radius: var(--ah-radius-choice); display: block; cursor: pointer; }
  .wrap :global(ophq-camera.contain video) { max-width: 96vw; max-height: 92vh; border-radius: var(--ah-radius-choice); border: 1px solid var(--ah-glass-line); display: block; }
  .player, .wrap :global(ophq-camera) { display: contents; }
  .hidden { display: none; }
</style>
