/** Efectos de sonido sintetizados con Web Audio (sin archivos): golpes, tajos, esquivas y daño. */
export class Sfx {
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;

  get enabled() {
    return this.ctx?.state === "running";
  }

  async enable() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    await this.ctx.resume();
  }

  /** Ráfaga de ruido filtrado: tajos de espada y esquivas. */
  whoosh(pitch = 1, volume = 0.18) {
    if (!this.ctx || !this.noise) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(600 * pitch, t);
    filter.frequency.exponentialRampToValueAtTime(2600 * pitch, t + 0.12);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(t, Math.random() * 0.5, 0.2);
  }

  /** Golpe seco con cuerpo grave: impactos. */
  thump(pitch = 1, volume = 0.35) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(180 * pitch, t);
    osc.frequency.exponentialRampToValueAtTime(45 * pitch, t + 0.16);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.25);
    this.whoosh(0.5 * pitch, volume * 0.4);
  }

  /** Acorde breve: inicio de oleada, victoria. */
  chime(notes: number[], volume = 0.08) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    notes.forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      osc.type = "sine";
      osc.frequency.value = freq;
      const gain = this.ctx!.createGain();
      gain.gain.setValueAtTime(0, t + i * 0.08);
      gain.gain.linearRampToValueAtTime(volume, t + i * 0.08 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.08 + 0.9);
      osc.connect(gain).connect(this.ctx!.destination);
      osc.start(t + i * 0.08);
      osc.stop(t + i * 0.08 + 1);
    });
  }

  dispose() {
    this.ctx?.close();
  }
}
