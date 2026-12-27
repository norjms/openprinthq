<script>
  import { base as basePath } from '$app/paths';
  // Live camera via WebRTC (peer-to-peer to go2rtc, co-located with the
  // printers) with graceful fallback to the cached-snapshot path.
  //
  // Flow: the browser makes a WebRTC offer, exchanges it with go2rtc through a
  // tiny control-plane signaling passthrough, and the video then streams
  // browser<->go2rtc DIRECTLY, so the control-plane never carries video. While
  // WebRTC negotiates, and whenever it cannot connect, the cached snapshot from
  // CameraImg shows instead, so the feed is always responsive and never blank.
  //
  // The rule that keeps that promise: the snapshot is only given up once the
  // video element reports it is PLAYING. Negotiating a track is not the same
  // thing, and treating it as the same thing is what produced black tiles
  // labelled LIVE on the Cameras grid.
  import { onMount, onDestroy, untrack } from 'svelte';
  import CameraImg from './CameraImg.svelte';
  import { writeFrame } from '$lib/camcache.js';
  import { engineStreamFor, engineStreamFirst, engineStreamUrl } from '$lib/cameraChoice.js';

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

  function startMjpeg() {
    if (destroyed || live || !engineStream || mjpegOn) return;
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
  function mjpegLoaded() { mjpegShowing = true; onframe?.(); }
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

  let videoEl;
  let pc = null;
  // Live video over the page's own HTTPS connection (B51): when WebRTC cannot connect (a farm on a cloud
  // machine, reached only through its proxy), go2rtc's fragmented MP4 over a WebSocket, played with Media
  // Source Extensions. A second or so behind real time, but at the camera's own frame rate.
  let ws = null;
  let mse = $state(false);    // the HTTPS stream is the one in use
  // Remembered for a day: where WebRTC cannot connect, the next page goes straight to the HTTPS stream.
  const MSE_PREF = 'ahi.camera.mse';
  const PREF_MS = 24 * 60 * 60 * 1000;
  function prefersMse() { try { return Date.now() - Number(localStorage.getItem(MSE_PREF) || 0) < PREF_MS; } catch { return false; } }
  function rememberMse(on) { try { if (on) localStorage.setItem(MSE_PREF, String(Date.now())); else localStorage.removeItem(MSE_PREF); } catch { /* */ } }
  let live = $state(false);   // true once WebRTC media is playing
  let attempts = $state(0);   // how many times we've tried to go live
  let retryTimer = null;
  let destroyed = false;

  function cleanup() {
    const old = pc;
    pc = null;                            // first: closing it says so, and that must not count as a drop
    try { old && old.close(); } catch { /* */ }
    // A video element plays its srcObject whatever its src says, so the stream of a WebRTC try that never connected
    // kept the HTTPS stream from ever starting.
    if (videoEl && videoEl.srcObject) videoEl.srcObject = null;
  }
  function cleanupMse() {
    try { ws && ws.close(); } catch { /* */ }
    ws = null;
    if (videoEl && mse && videoEl.src) { try { URL.revokeObjectURL(videoEl.src); } catch { /* */ } videoEl.removeAttribute('src'); }
    mse = false;
  }

  const MS = typeof window !== 'undefined' ? (window.ManagedMediaSource || window.MediaSource) : null;
  // The codecs this browser plays, for go2rtc to choose from (its own list, video-rtc.js).
  const CODECS = ['avc1.640029', 'avc1.64002A', 'avc1.640033', 'hvc1.1.6.L153.B0', 'mp4a.40.2', 'mp4a.40.5', 'flac', 'opus'];
  function codecs() {
    return CODECS.filter((c) => MS && MS.isTypeSupported(`video/mp4; codecs="${c}"`)).join();
  }

  function startMse() {
    if (destroyed || live || !MS || !videoEl) return false;
    cleanup();
    cleanupMse();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${proto}//${window.location.host}${basePath}/api/camera/mse/${printerId}${streamQs}`);
    socket.binaryType = 'arraybuffer';
    ws = socket;
    mse = true;
    // Opened, yet no picture: close it, which tries again later. Without this it waited for as long as the page was open.
    setTimeout(() => { if (ws === socket && !live) socket.close(); }, 15000);
    const source = new MS();
    let buffer = null;
    const queue = [];
    const feed = () => {
      if (!buffer || buffer.updating || !queue.length) return;
      try { buffer.appendBuffer(queue.shift()); } catch { socket.close(); }
    };
    // Keep near the live edge, and keep the buffer small: a camera is for now, not for scrubbing back.
    const keepLive = () => {
      if (!buffer || buffer.updating || !videoEl.buffered.length) return;
      const end = videoEl.buffered.end(videoEl.buffered.length - 1);
      if (end - videoEl.currentTime > 2.5) videoEl.currentTime = end - 0.4;
      const start = videoEl.buffered.start(0);
      if (videoEl.currentTime - start > 20) { try { buffer.remove(start, videoEl.currentTime - 10); } catch { /* */ } }
    };
    videoEl.disableRemotePlayback = true;
    videoEl.src = URL.createObjectURL(source);
    source.addEventListener('sourceopen', () => {
      if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'mse', value: codecs() }));
      else socket.addEventListener('open', () => socket.send(JSON.stringify({ type: 'mse', value: codecs() })), { once: true });
    }, { once: true });
    socket.onmessage = (e) => {
      if (typeof e.data === 'string') {
        let msg = null;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg.type === 'mse' && !buffer) {
          try {
            buffer = source.addSourceBuffer(msg.value);
            buffer.mode = 'segments';
            buffer.addEventListener('updateend', () => { feed(); keepLive(); });
            startPlayback();
          } catch { socket.close(); }
        } else if (msg.type === 'error') {
          socket.close();
        }
        return;
      }
      queue.push(e.data);
      if (queue.length > 120) queue.splice(0, queue.length - 60); // never fall far behind
      feed();
    };
    socket.onclose = () => {
      if (ws !== socket) return;
      const wasLive = live;
      live = false;
      cleanupMse();
      if (!destroyed) {
        if (!wasLive) rememberMse(false);
        scheduleRetry(wasLive ? 2000 : null);
      }
    };
    return true;
  }

  // The element itself is the authority on whether video is playing. Anything
  // else is a guess, and a guess here is what put a LIVE badge over a still
  // picture.
  // Firefox says a WebRTC video is playing before a single picture arrived, so there also has to be a picture: a size,
  // and more than the stream's header (readyState 2), which can carry a made-up size of its own.
  function onPlaying() {
    if (destroyed || !videoEl?.videoWidth || videoEl.readyState < 2) return;
    if (!live) watchVideo();
    live = true;
    onframe?.();
    stopMjpeg();                          // video plays: no second stream
    if (mse) rememberMse(true);
    attempts = 0;                         // reset the backoff after success
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  }

  // A camera that goes away (it restarts, its Wi-Fi drops) leaves the last picture standing and the connection open,
  // and the browser says nothing. So while video plays, it is watched: ten seconds without moving, on a page
  // that is in view, is a dead stream. It goes back to stills and tries again.
  let videoWatch = null;
  function watchVideo() {
    clearInterval(videoWatch);
    let at = -1; let still = 0;
    // A WebRTC clock runs on without pictures, so there the pictures are counted.
    const now = () => (mse ? videoEl.currentTime : (videoEl.getVideoPlaybackQuality?.().totalVideoFrames ?? videoEl.currentTime));
    videoWatch = setInterval(() => {
      if (!live || !videoEl) { clearInterval(videoWatch); return; }
      if (document.hidden || videoEl.paused || now() !== at) { at = now(); still = 0; return; }
      if ((still += 1) < 10) return;
      clearInterval(videoWatch);
      live = false;
      cleanup();
      cleanupMse();
      scheduleRetry(2000);
    }, 1000);
  }

  // Autoplay is exempt from the browser's user-gesture requirement only while
  // the element is muted, and it is the muted PROPERTY that the policy reads.
  // The markup carries the attribute, but Svelte sets media attributes as
  // properties after insertion, so set it explicitly here rather than trusting
  // that ordering: it costs nothing and removes a whole class of "works on my
  // machine, black square on yours".
  //
  // A rejected play() is an ordinary outcome, not an error. It means the
  // browser wants a gesture first, which is exactly why the printer detail page
  // (reached by clicking a card) always worked while a grid opened directly
  // from the nav did not.
  async function startPlayback() {
    if (!videoEl || destroyed) return;
    videoEl.muted = true;
    try {
      await videoEl.play();
    } catch {
      armGestureRetry();                  // stay on snapshots until allowed
    }
  }

  // When a gesture is what is missing, the next interaction anywhere on the
  // page is the moment the browser will relent. Cheaper and far less startling
  // than making the user hunt for a play button on every tile.
  let gestureArmed = false;
  function armGestureRetry() {
    if (gestureArmed || destroyed) return;
    gestureArmed = true;
    const go = () => {
      window.removeEventListener('pointerdown', go, true);
      window.removeEventListener('keydown', go, true);
      gestureArmed = false;
      startPlayback();
    };
    window.addEventListener('pointerdown', go, true);
    window.addEventListener('keydown', go, true);
  }

  // Falling back is not a permanent verdict. A failed negotiation usually means
  // the connector was momentarily away or go2rtc was restarting, and giving up
  // for the life of the page left the viewer on relayed snapshots -- paying the
  // bandwidth this design exists to avoid -- until they happened to reload.
  // Retry on a slow backoff so a transient failure costs one interval, not the
  // whole session, while a genuinely unreachable peer is not hammered.
  // A camera with no stream from the engine has only a picture a minute meanwhile, so it is tried at least twice a minute.
  function scheduleRetry(soon = null) {
    if (destroyed || live || retryTimer) return;
    startMjpeg();                         // meanwhile, the engine's stream rather than a picture a minute
    const delay = soon ?? Math.min(15000 * Math.max(1, attempts), engineStream ? 120000 : 30000);
    retryTimer = setTimeout(() => { retryTimer = null; start(); }, delay);
  }

  // WebRTC did not play: the HTTPS stream next, at once, before still frames.
  function giveUp() {
    if (live) return;
    cleanup();
    if (!mse && startMse()) return;
    scheduleRetry();
  }

  // Resolve once ICE candidates are gathered (non-trickle), capped so a slow
  // gather can't stall the handshake.
  function waitForIce(peer) {
    return new Promise((resolve) => {
      if (peer.iceGatheringState === 'complete') return resolve();
      // 2.5s was enough when only host and STUN candidates were in play. TURN
      // allocation adds a round trip to Cloudflare, and on the CGNAT networks
      // where the relay is the ONLY workable path, cutting gathering short
      // discards the candidate that would actually have connected.
      const t = setTimeout(resolve, 6000);
      peer.addEventListener('icegatheringstatechange', () => {
        if (peer.iceGatheringState === 'complete') { clearTimeout(t); resolve(); }
      });
    });
  }

  async function start() {
    if (destroyed || live || !videoPossible) return;
    attempts += 1;
    // Where WebRTC failed and the HTTPS stream played before in this browser, go straight to it: no nine-second
    // wait for a connection that will not come.
    if ((prefersMse() || typeof RTCPeerConnection === 'undefined') && startMse()) return;
    if (typeof RTCPeerConnection === 'undefined') return;   // no retry: never going to work
    cleanupMse();
    cleanup();
    try {
      // Fresh ICE servers (STUN + short-lived TURN for remote/CGNAT) from the
      // control-plane; STUN-only fallback if that call fails.
      let ice = [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }];
      try {
        const r = await fetch(basePath + '/api/camera/ice', { credentials: 'include' });
        if (r.ok) { const j = await r.json(); if (Array.isArray(j.iceServers) && j.iceServers.length) ice = j.iceServers; }
      } catch { /* keep STUN default */ }
      pc = new RTCPeerConnection({ iceServers: ice });
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.addTransceiver('audio', { direction: 'recvonly' });
      pc.addEventListener('track', (e) => {
        if (videoEl && e.streams && e.streams[0]) {
          videoEl.srcObject = e.streams[0];
          // Deliberately NOT `live = true` here.
          //
          // A track event means a stream object was negotiated, not that a
          // single pixel will ever be painted: videoWidth is still 0 at this
          // point. Declaring victory here was wrong in three ways at once, all
          // of them irreversible. It unhid the video, it DESTROYED the working
          // snapshot fallback below, and it disarmed the 9s giveUp timer, which
          // returns early when live is set. So a browser that declined to
          // autoplay left a black tile labelled LIVE, with no retry and no way
          // back short of a page reload.
          //
          // Playback is now the only thing that counts as live, and the element
          // reports that itself through its `playing` event.
          startPlayback();
        }
      });
      const mine = pc;
      pc.addEventListener('connectionstatechange', () => {
        if (pc === mine && ['failed', 'disconnected', 'closed'].includes(mine.connectionState)) {
          // A stream that drops mid-view should also come back on its own.
          live = false;
          giveUp();
        }
      });

      await pc.setLocalDescription(await pc.createOffer());
      await waitForIce(pc);

      const res = await fetch(`${basePath}/api/camera/webrtc/${printerId}${streamQs}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'offer', sdp: pc.localDescription.sdp }),
      });
      if (!res.ok) throw new Error('signaling ' + res.status);
      const ans = await res.json();
      const sdp = ans.sdp || (typeof ans === 'string' ? ans : null);
      if (!sdp) throw new Error('no answer sdp');
      await pc.setRemoteDescription({ type: 'answer', sdp });

      // If media hasn't started shortly after negotiation, fall back: sooner when it is not even connected.
      setTimeout(() => { if (pc === mine && mine.connectionState !== 'connected') giveUp(); }, 5000);
      setTimeout(() => { if (pc === mine) giveUp(); }, 9000);
    } catch { giveUp(); }
  }

  // What was on screen last is what the next page shows first, so live pictures are kept too: once a minute, and
  // when the view goes away.
  function keepFrame() {
    const el = live ? videoEl : mjpegShowing ? mjpegEl : null;
    if (camera && el) writeFrame(camera.stream_name, el, printerId);
  }
  let lastTick = tick;
  $effect(() => { if (tick !== lastTick) { lastTick = tick; untrack(keepFrame); } });

  onMount(() => {
    start();
    window.addEventListener('pagehide', keepFrame);
    return () => window.removeEventListener('pagehide', keepFrame);
  });
  onDestroy(() => { keepFrame(); destroyed = true; if (retryTimer) clearTimeout(retryTimer); clearInterval(videoWatch); cleanup(); cleanupMse(); stopMjpeg(); });
</script>

<!-- svelte-ignore a11y_media_has_caption -->
<div class="wrap {mode}">
  <video bind:this={videoEl} class={mode} class:hidden={!live} autoplay muted playsinline
         onplaying={onPlaying} onresize={() => { if (!videoEl?.paused) onPlaying(); }} onclick={onclick}></video>
  {#if mjpegOn && !live}
    {#key mjpegKey}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
      <img bind:this={mjpegEl} class="mjpeg {mode}" class:hidden={!mjpegShowing} {alt} {title}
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
      ? (mse ? 'Live video, through the farm over HTTPS' : 'Live video, streaming directly from your network')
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
           padding: 1px 8px; border-radius: 999px; font-size: 11px; text-transform: uppercase;
           letter-spacing: 0.08em; font-weight: 600; pointer-events: none;
           background: rgba(20, 30, 38, 0.6); color: var(--ah-text-2); border: 1px solid var(--ah-glass-line); }
  .badge.islive { background: linear-gradient(var(--ah-chip-ok-bg), var(--ah-chip-ok-bg)), rgba(20, 30, 38, 0.6); border-color: var(--ah-chip-ok-line); color: var(--ah-chip-ok-text); }
  img.mjpeg.fill { width: 100%; height: 100%; object-fit: cover; display: block; cursor: pointer; }
  img.mjpeg.detail { width: 100%; max-width: 640px; aspect-ratio: 16 / 9; object-fit: contain; background: var(--ah-panel); border: 1px solid var(--ah-panel-line); border-radius: var(--ah-radius-choice); display: block; cursor: pointer; }
  img.mjpeg.contain { max-width: 96vw; max-height: 92vh; border-radius: var(--ah-radius-choice); border: 1px solid var(--ah-glass-line); display: block; }
  video.fill { width: 100%; height: 100%; object-fit: cover; display: block; cursor: pointer; }
  video.detail { width: 100%; max-width: 640px; aspect-ratio: 16 / 9; object-fit: contain; background: var(--ah-panel); border: 1px solid var(--ah-panel-line); border-radius: var(--ah-radius-choice); display: block; cursor: pointer; }
  video.contain { max-width: 96vw; max-height: 92vh; border-radius: var(--ah-radius-choice); border: 1px solid var(--ah-glass-line); display: block; }
  .hidden { display: none; }
</style>
