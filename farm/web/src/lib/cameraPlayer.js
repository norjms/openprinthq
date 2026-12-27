// go2rtc's own web player (vendor/go2rtc/video-rtc.js, MIT, unchanged), set up for the farm's camera views. The player
// asks for video both ways at once over one websocket, WebRTC and the HTTPS stream (MSE), shows whichever arrives, and
// connects again when the connection drops. Only its looks are set here: no buttons, no sound, the page's own sizes.
//
// Import this in the browser only (import() in onMount): it extends HTMLElement, which a server has not.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { VideoRTC } from './vendor/go2rtc/video-rtc.js';

const TAG = 'ophq-camera';

class CameraPlayer extends VideoRTC {
  onjpeg = null;             // a picture of a camera that sends JPEG pictures, which show as the video's poster

  oninit() {
    super.oninit();
    this.video.removeAttribute('style');
    this.video.controls = false;
    this.video.muted = true;
  }

  onmjpeg() {
    super.onmjpeg();
    const show = this.ondata;
    this.ondata = (data) => { show(data); this.onjpeg?.(); };
  }

  /** What is playing: 'webrtc' (straight from the farm's network), 'mse' (through the farm) or null. */
  get plays() { return this.pcState === WebSocket.OPEN ? 'webrtc' : this.wsState === WebSocket.OPEN ? 'mse' : null; }
}

/**
 * A player for this websocket address, not yet on the page: putting it there starts it, taking it off stops it.
 * jpeg: also show a camera that sends only JPEG pictures.
 */
export function cameraPlayer(url, { iceServers, className, jpeg = true }) {
  if (!customElements.get(TAG)) customElements.define(TAG, CameraPlayer);
  const p = document.createElement(TAG);
  p.mode = jpeg ? 'webrtc,mse,mjpeg' : 'webrtc,mse';
  p.media = 'video';           // the view is silent, so the picture need not wait for the sound's clock
  if (iceServers?.length) p.pcConfig = { ...p.pcConfig, iceServers };
  p.src = url;
  p.className = className;
  return p;
}
