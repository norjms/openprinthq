// Whether Home Assistant or the MQTT broker really answers with what was just saved. A saved address says nothing about that.
// SPDX-License-Identifier: AGPL-3.0-or-later
const KEPT = '********'; // stands for the token the farm has already

/** What to say once Home Assistant's address and token are saved: { ok, text }. */
export async function homeAssistantAnswers(api, url, token) {
  const r = await api.testHomeAssistant({ url, token: token || KEPT });
  return r.success ? { ok: true, text: 'Home Assistant is saved, and it answers.' } : { ok: false, text: `Home Assistant is saved, but it doesn't answer as it should: ${r.error || 'no reason given'}` };
}

/** What to say once the broker is saved. The farm signs in to it by itself, which takes a moment. */
export async function brokerAnswers(api, { tries = 8, pause = 1000, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let i = 0; i < tries; i++) {
    if ((await api.mqttStatus()).connected) return { ok: true, text: 'The broker is saved, and the farm is connected to it.' };
    await wait(pause);
  }
  return { ok: false, text: "The broker is saved, but the farm can't connect to it. Check the address, the port, the user name and the password." };
}
