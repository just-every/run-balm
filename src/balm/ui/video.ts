import { usStates } from '../domain/us-clinic'
import { videoConsentText } from '../video/rooms'
import { h } from './shared'

export interface VideoPage {
  clinician?: boolean
  path?: string
  ice?: RTCIceServer[]
  notice?: string
}

export function videoPage(view: VideoPage) {
  const consent = view.clinician ? '' : `<label>Where are you right now?<select name="location" required>
    <option value="">Choose location</option><option value="home">At home</option><option value="away">Somewhere other than home</option>
    </select></label><label>State or territory<select name="state" required><option value="">Choose state or territory</option>
    ${usStates.map(state => `<option>${state}</option>`).join('')}</select></label>
    <label class="check"><input type="checkbox" name="consent" required><span>${h(videoConsentText)}</span></label>`
  const call = view.path ? `<section id="video-room" data-path="${h(view.path)}" data-role="${view.clinician ? 'clinician' : 'patient'}" data-ice="${h(JSON.stringify(view.ice ?? []))}">
    <form id="video-join-form" method="post" action="${h(view.path)}">${consent}<button type="submit">${view.clinician ? 'Start video visit' : 'Consent and join video'}</button></form>
    <p id="video-status" role="status">Your browser will ask to use your camera and microphone.</p>
    ${view.clinician ? '<div id="video-invite" hidden><label>Private patient link<input id="video-link" readonly></label><button id="video-copy" type="button" class="secondary">Copy patient link</button></div>' : ''}
    <div id="video-call" hidden>
      <div class="video-streams">
        <section><h2>${view.clinician ? 'Patient' : 'Clinician'}</h2><video id="video-remote" aria-label="Remote video" autoplay playsinline></video></section>
        <section><h2>You</h2><video id="video-local" aria-label="Your video" autoplay playsinline muted></video></section>
      </div>
      <div class="actions"><button type="button" id="video-mic" class="secondary" aria-pressed="false">Mute microphone</button>
        <button type="button" id="video-camera" class="secondary" aria-pressed="false">Turn camera off</button>
        <button type="button" id="video-leave">${view.clinician ? 'End video visit' : 'Leave video visit'}</button></div>
    </div>
    <noscript><p>Enable JavaScript in this browser to join the video visit.</p></noscript>
    </section>` : ''
  return `<h1>Video visit</h1>${view.notice ? `<p role="status">${h(view.notice)}</p>` : ''}${call}
    ${view.clinician ? '<p><a href="/app">Back to schedule</a></p>' : ''}`
}

export const videoScript = String.raw`
(() => {
  const $ = (id) => document.getElementById(id);
  const room = $('video-room');
  const clinician = room.dataset.role === 'clinician';
  const form = $('video-join-form');
  const status = $('video-status');
  const call = $('video-call');
  const invite = $('video-invite');
  const local = $('video-local');
  const remote = $('video-remote');
  let endpoint = room.dataset.path, peer, stream, token, joined = false, connected = false, timer;
  let stopping = false, lastHeartbeat = 0, retrying = false;

  async function send(action, fields = {}, keepalive = false) {
    const response = await fetch(endpoint, {
      method: 'POST', keepalive, headers: { 'content-type': 'application/json' },
      signal: keepalive ? undefined : AbortSignal.timeout?.(8000),
      body: JSON.stringify({ action, token, ...fields }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) {
      throw Object.assign(new Error(result?.error || 'Video visit unavailable.'), { status: response.status });
    }
    return result;
  }

  async function sendSignaling(action, fields) {
    try {
      return await send(action, fields);
    } catch (error) {
      if (stopping || (error.status && error.status < 500)) throw error;
      return send(action, fields);
    }
  }

  function release() {
    clearTimeout(timer);
    peer?.close();
    stream?.getTracks().forEach((track) => track.stop());
    local.srcObject = null;
    remote.srcObject = null;
    call.hidden = true;
    if (invite) {
      invite.hidden = true;
      $('video-link').value = '';
    }
  }

  function finish(text, notify = true) {
    if (stopping) return;
    stopping = true;
    if (joined && notify) void send('leave', {}, true).catch(() => {});
    release();
    status.textContent = text;
  }

  function gather(connection) {
    if (connection.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      const finishGathering = () => {
        clearTimeout(deadline);
        connection.removeEventListener('icegatheringstatechange', onState);
        resolve();
      };
      const onState = () => {
        if (connection.iceGatheringState === 'complete') finishGathering();
      };
      const deadline = setTimeout(finishGathering, 8000);
      connection.addEventListener('icegatheringstatechange', onState);
    });
  }

  async function localSdp() {
    await gather(peer);
    const sdp = peer.localDescription.sdp;
    if (!sdp.includes('a=candidate:')) throw new Error('No video network connection was found. Ask the clinic about its video relay.');
    return sdp;
  }

  async function poll() {
    if (stopping) return;
    let result;
    try {
      result = await send('poll');
    } catch (error) {
      if (stopping) return;
      if ((!error.status || error.status >= 500) && Date.now() - lastHeartbeat < 20_000) {
        retrying = true;
        status.textContent = 'Checking the video connection…';
        timer = setTimeout(poll, 2000);
      } else {
        finish('The video room closed or the connection was lost.', false);
      }
      return;
    }
    if (stopping) return;
    lastHeartbeat = Date.now();
    if (retrying) {
      status.textContent = connected ? 'Video connected.' : clinician && !peer.remoteDescription ? 'Waiting for the patient.' : 'Connecting the video…';
      retrying = false;
    }
    if (clinician && result.answer && !peer.remoteDescription) {
      try {
        await peer.setRemoteDescription({ type: 'answer', sdp: result.answer });
        if (!connected && !stopping) status.textContent = 'Connecting the video…';
      } catch {
        finish('Video could not connect. Contact the clinic to continue your visit.');
      }
    }
    if (!stopping) timer = setTimeout(poll, connected ? 5000 : 2000);
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    form.querySelector('button').disabled = true;
    const fields = new FormData(form);
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
        throw new Error('Video needs a supported browser on HTTPS or localhost.');
      }
      status.textContent = 'Opening your camera and microphone…';
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      local.srcObject = stream;
      let offer;
      let iceServers = JSON.parse(room.dataset.ice);
      if (!clinician) {
        const result = await send('join', {
          consent: fields.has('consent'), location: fields.get('location'), state: fields.get('state'),
        });
        joined = true;
        token = result.token;
        endpoint = result.session;
        history.replaceState(null, '', endpoint);
        offer = result.offer;
        iceServers = result.ice;
      }
      peer = new RTCPeerConnection({ iceServers });
      stream.getTracks().forEach((track) => peer.addTrack(track, stream));
      peer.ontrack = (event) => { remote.srcObject = event.streams[0]; };
      peer.onconnectionstatechange = async () => {
        if (stopping) return;
        if (peer.connectionState === 'failed') finish('Video could not connect. Contact the clinic to continue your visit.');
        if (peer.connectionState !== 'connected' || connected) return;
        connected = true;
        try {
          if (clinician) await sendSignaling('connected');
          if (!stopping) status.textContent = 'Video connected.';
        } catch {
          finish('The video room closed or the connection was lost.', false);
        }
      };
      if (clinician) {
        await peer.setLocalDescription(await peer.createOffer());
        const result = await send('start', { sdp: await localSdp() });
        joined = true;
        $('video-link').value = new URL(result.invite, location.origin).href;
        invite.hidden = false;
        status.textContent = 'Waiting for the patient.';
      } else {
        await peer.setRemoteDescription({ type: 'offer', sdp: offer });
        await peer.setLocalDescription(await peer.createAnswer());
        await sendSignaling('answer', { sdp: await localSdp() });
        if (!connected) status.textContent = 'Connecting the video…';
      }
      if (stopping) return;
      call.hidden = false;
      form.hidden = true;
      lastHeartbeat = Date.now();
      void poll();
    } catch (error) {
      const text = error.name === 'NotAllowedError' ? 'Allow camera and microphone access and try again.'
        : error.name === 'NotFoundError' ? 'Connect a camera and microphone and try again.' : error.message;
      if (joined) finish(text);
      else {
        release();
        status.textContent = text;
        form.querySelector('button').disabled = false;
      }
    }
  });

  for (const [id, kind] of [['video-mic', 'audio'], ['video-camera', 'video']]) {
    $(id).addEventListener('click', () => {
      const muted = $(id).getAttribute('aria-pressed') === 'true';
      stream.getTracks().filter((track) => track.kind === kind).forEach((track) => { track.enabled = muted; });
      $(id).setAttribute('aria-pressed', String(!muted));
    });
  }
  $('video-copy')?.addEventListener('click', async () => {
    const link = $('video-link');
    link.select();
    try {
      await navigator.clipboard.writeText(link.value);
      status.textContent = 'Private link copied. Share it only with the patient.';
    } catch {
      status.textContent = 'Select and copy the private link to share with the patient.';
    }
  });
  $('video-leave').addEventListener('click', () => finish('You left the video visit.'));
  window.addEventListener('pagehide', () => finish('You left the video visit.'));
})();
`
