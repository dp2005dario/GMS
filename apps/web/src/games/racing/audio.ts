/** Sonido del motor sintetizado con Web Audio: sin archivos de audio, el tono sigue a la velocidad. */
export class EngineSound {
  private ctx: AudioContext | null = null;
  private osc1!: OscillatorNode;
  private osc2!: OscillatorNode;
  private gain!: GainNode;
  private filter!: BiquadFilterNode;
  private whoosh!: GainNode;

  get enabled() {
    return this.ctx !== null && this.ctx.state === "running";
  }

  /** Los navegadores solo permiten sonido tras un clic o una tecla. */
  async enable() {
    if (this.ctx) return this.ctx.resume();
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.frequency.value = 900;
    this.osc1 = ctx.createOscillator();
    this.osc1.type = "sawtooth";
    this.osc2 = ctx.createOscillator();
    this.osc2.type = "square";
    const mix2 = ctx.createGain();
    mix2.gain.value = 0.35;
    this.osc1.connect(this.filter);
    this.osc2.connect(mix2).connect(this.filter);
    this.filter.connect(this.gain).connect(ctx.destination);
    // Ruido para el soplido del turbo
    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 1400;
    this.whoosh = ctx.createGain();
    this.whoosh.gain.value = 0;
    source.connect(band).connect(this.whoosh).connect(ctx.destination);
    this.osc1.start();
    this.osc2.start();
    source.start();
  }

  update(speed: number, maxSpeed: number, boosting: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // Seis «marchas»: el tono sube dentro de cada una y cae al cambiar
    const ratio = Math.max(0, speed) / Math.max(maxSpeed, 1);
    const gear = Math.min(5, Math.floor(ratio * 6));
    const within = ratio * 6 - gear;
    const rpm = 0.25 + within * 0.75;
    const base = 55 + gear * 8 + rpm * 120;
    this.osc1.frequency.setTargetAtTime(base, t, 0.05);
    this.osc2.frequency.setTargetAtTime(base * 0.5, t, 0.05);
    this.filter.frequency.setTargetAtTime(500 + rpm * 1600, t, 0.08);
    this.gain.gain.setTargetAtTime(0.05 + rpm * 0.06, t, 0.1);
    this.whoosh.gain.setTargetAtTime(boosting ? 0.08 : 0, t, 0.1);
  }

  dispose() {
    this.ctx?.close();
  }
}
