// Sammelt 16-kHz-Stereo in Blöcken von einer Sekunde (AudioWorklet).
class Sammler extends AudioWorkletProcessor {
  constructor() { super(); this.puffer = new Int16Array(32000); this.n = 0; this.port.onmessage = () => { this.gib(); this.port.postMessage("ende"); }; }
  gib() { if (this.n) { const b = this.puffer.slice(0, this.n * 2); this.port.postMessage(b, [b.buffer]); this.n = 0; } }
  process(eingang) {
    const k = eingang[0];
    if (!k?.length) return true;
    const l = k[0], r = k[1] ?? k[0];
    for (let i = 0; i < l.length; i++) {
      this.puffer[this.n * 2] = Math.max(-1, Math.min(1, l[i])) * 32767;
      this.puffer[this.n * 2 + 1] = Math.max(-1, Math.min(1, r[i])) * 32767;
      if (++this.n === 16000) this.gib();
    }
    return true;
  }
}
registerProcessor("sammler", Sammler);
