// Aufnahme am Arbeitsplatz: Stereo-Funkmikrofon (links Ärzt:in, rechts Patient:in) direkt an den Server.
// Blockformat und Ablauf wie bei der iPad-App (chairside/live.py). Audio liegt nie auf der Platte dieses PCs.
import { DEMO } from "./kern.js";

const CRC = new Uint32Array(256).map((_, i) => { let c = i; for (let j = 0; j < 8; j++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; return c >>> 0; });
export const crc32 = (b) => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };

export function block(seq, start, pcm) {
  const daten = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const v = new DataView(new ArrayBuffer(24));
  v.setUint32(0, 0x43534131); // "CSA1"
  v.setUint32(4, seq, true);
  v.setBigUint64(8, BigInt(start), true);
  v.setUint32(16, pcm.length / 2, true);
  v.setUint32(20, crc32(daten), true);
  const erg = new Uint8Array(24 + daten.length);
  erg.set(new Uint8Array(v.buffer)); erg.set(daten, 24);
  return erg;
}

export const mikrofone = async () => (DEMO ? [] : (await navigator.mediaDevices.enumerateDevices()).filter((g) => g.kind === "audioinput"));

/** Startet die Aufnahme. `melde({pegel, stand, sekunden, fehler})` läuft bei jeder Änderung. */
export async function starte(bid, token, mikrofonId, melde) {
  const strom = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: mikrofonId ? { exact: mikrofonId } : undefined, channelCount: { ideal: 2 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const ctx = new AudioContext({ sampleRate: 16000 });
  await ctx.audioWorklet.addModule("js/aufnahme-prozessor.js");
  const quelle = ctx.createMediaStreamSource(strom);
  const sammler = new AudioWorkletNode(ctx, "sammler", { channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers", numberOfOutputs: 0 });
  const offen = new Map(); // noch nicht bestätigte Blöcke, für das erneute Senden nach einem Abriss
  let seq = 0, probe = 0, ws = null, ende = false, versuch = 0, fertig;
  const geschafft = new Promise((r) => { fertig = r; });
  const sende = (s) => { if (ws?.readyState === 1 && offen.has(s)) ws.send(offen.get(s)); };

  const verbinde = () => {
    ws = new WebSocket(`${location.protocol === "http:" ? "ws" : "wss"}://${location.host}/ws/aufnahme/${bid}?aufnahme_token=${encodeURIComponent(token)}`);
    ws.binaryType = "arraybuffer";
    ws.onmessage = (e) => {
      const n = JSON.parse(e.data);
      if (n.typ === "hallo") {
        versuch = 0;
        const fehlt = new Set(n.fehlt);
        for (const s of [...offen.keys()]) { if (s < n.naechste_seq && !fehlt.has(s)) offen.delete(s); else sende(s); }
        melde({ stand: "verbunden" });
        if (ende) ws.send('{"typ":"stopp"}');
      } else if (n.typ === "ack") { for (const s of offen.keys()) if (s <= n.bis_seq) offen.delete(s); }
      else if (n.typ === "pegel") melde({ pegel: n });
      else if (n.typ === "fehlt") { n.seq.forEach(sende); if (n.seq.every((s) => offen.has(s))) ws.send('{"typ":"stopp"}'); else fertig("luecke"); }
      else if (n.typ === "gestoppt") fertig("ok");
      else if (n.typ === "fehler") { if (n.seq !== null && offen.has(n.seq)) sende(n.seq); else melde({ fehler: n.code }); }
    };
    ws.onclose = (e) => {
      if ([4401, 4403, 4409].includes(e.code)) return fertig("ok");
      melde({ stand: "getrennt" });
      setTimeout(verbinde, Math.min(1000 * 2 ** versuch++, 10000));
    };
  };
  let zerlegt;
  sammler.port.onmessage = ({ data }) => {
    if (data === "ende") return zerlegt?.();
    offen.set(seq, block(seq, probe, data));
    sende(seq++);
    probe += data.length / 2;
    melde({ sekunden: Math.round(probe / 16000) });
  };
  verbinde();
  quelle.connect(sammler);
  strom.getTracks()[0].onended = () => melde({ fehler: "mikrofon_weg" });
  const schliessen = () => { strom.getTracks().forEach((t) => t.stop()); ctx.close(); };
  return {
    async stopp() {
      const rest = new Promise((r) => { zerlegt = r; setTimeout(r, 1500); });
      sammler.port.postMessage("ende");
      await rest;
      quelle.disconnect(); schliessen();
      ende = true;
      if (ws?.readyState === 1) ws.send('{"typ":"stopp"}');
      const erg = await Promise.race([geschafft, new Promise((r) => setTimeout(() => r("zeit"), 60000))]);
      ws.onclose = null; ws.close();
      return erg;
    },
    abbruch() { ende = true; schliessen(); ws.onclose = null; ws.close(); },
  };
}
