/**
 * Assets que no son modelos: imágenes (texturas e iconos de interfaz) y sonidos.
 *
 * - Imagen (PNG, JPEG, WebP, KTX2, SVG): ficha (lado, alfa, potencia de dos, memoria en la GPU), miniatura y, para
 *   cada plataforma que no cumple, una variante reducida (y en KTX2 si está KTX-Software y se pide comprimir).
 * - Sonido (WAV, OGG, MP3): ficha (duración, frecuencia, canales; del WAV también el pico y el silencio inicial),
 *   miniatura con la forma de onda y revisión automática. El WAV se lee entero; de OGG y MP3 solo las cabeceras
 *   (sin decodificador: no hace falta para la duración ni para el presupuesto, que en audio es el tamaño).
 */

import sharp from "sharp";

import { Budget, overBudget, Platform, PLATFORMS, TARGET_FRACTION } from "./budget.js";
import type { Check } from "./checks.js";
import { InputError } from "./convert.js";
import { ALL_STEPS, encodeKtx2, hasKtx, OptimizeOptions, Variant } from "./optimize.js";
import { AudioInfo, emptyStats, Stats, textureGpuBytes } from "./stats.js";
import { THUMBNAIL_SIZE } from "./thumbnail.js";

export type ImageFormat = "png" | "jpg" | "webp" | "ktx2" | "svg";
export type AudioFormat = "wav" | "ogg" | "mp3";
export const IMAGE_FORMATS: ImageFormat[] = ["png", "jpg", "webp", "ktx2", "svg"];
export const AUDIO_FORMATS: AudioFormat[] = ["wav", "ogg", "mp3"];

const MIME: Record<ImageFormat, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  ktx2: "image/ktx2",
  svg: "image/svg+xml",
};

export interface MediaResult {
  thumbnail: Uint8Array;
  stats: Stats;
  checks: Check[];
  variants: Partial<Record<Platform, Variant>>;
}

const fmt = (n: number) => n.toLocaleString("es-ES", { maximumFractionDigits: 1 });
const isPowerOfTwo = (n: number) => n > 0 && (n & (n - 1)) === 0;
const powerOfTwoBelow = (n: number) => 2 ** Math.floor(Math.log2(Math.max(4, n)));
const mb = (bytes: number) => `${fmt(bytes / 1024 / 1024)} MB`;

// ---------- Imágenes ----------

/** Lado y alfa de una imagen. KTX2: de su cabecera (sharp no la lee). */
async function imageMeta(bytes: Uint8Array, format: ImageFormat): Promise<{ width: number; height: number; alpha: boolean }> {
  if (format === "ktx2") {
    const magic = Buffer.from(bytes.subarray(0, 12)).toString("latin1");
    if (!magic.includes("KTX 20")) throw new InputError("El archivo no es un KTX2");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(20, true), height: view.getUint32(24, true), alpha: true };
  }
  try {
    const meta = await sharp(bytes).metadata();
    if (!meta.width || !meta.height) throw new Error("sin tamaño");
    return { width: meta.width, height: meta.height, alpha: Boolean(meta.hasAlpha) };
  } catch {
    throw new InputError("No se puede leer la imagen: ¿está dañada o no es del formato que dice?");
  }
}

async function imageThumbnail(bytes: Uint8Array, format: ImageFormat): Promise<Uint8Array> {
  if (format === "ktx2") {
    // Sin transcodificador en el motor: una placa neutra (la web la enseña con su visor)
    return new Uint8Array(await plate("#1B2030", "#8B7BFF"));
  }
  const webp = await sharp(bytes, { density: format === "svg" ? 192 : undefined })
    .resize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 86 })
    .toBuffer();
  return new Uint8Array(webp);
}

function imageChecks(kind: "texture" | "ui", width: number, height: number, alpha: boolean): Check[] {
  const checks: Check[] = [];
  const pot = isPowerOfTwo(width) && isPowerOfTwo(height);
  if (kind === "texture") {
    checks.push({
      code: "power_of_two",
      ok: pot,
      message: pot
        ? `Lado en potencia de dos (${width} × ${height}): mipmaps y compresión sin sorpresas`
        : `${width} × ${height} no es potencia de dos: en la GPU se reescala o pierde mipmaps (usa 1024, 2048, 4096…)`,
    });
  } else {
    checks.push({
      code: "alpha",
      ok: alpha,
      message: alpha ? "Con transparencia (canal alfa)" : "Sin transparencia: un icono de interfaz suele necesitarla",
    });
  }
  const largest = Math.max(width, height);
  checks.push({
    code: "scale",
    ok: largest <= 8192 && largest >= 16,
    message: largest > 8192 ? `Demasiado grande (${largest} px): ninguna plataforma la carga entera` : `Lado mayor ${largest} px`,
  });
  return checks;
}

/** Lado que cabe en el presupuesto (memoria y lado máximo) con el formato de destino. */
function imageSide(width: number, height: number, budget: Budget, mime: string): number {
  let side = powerOfTwoBelow(Math.min(budget.max_texture_size, Math.max(width, height)));
  const memory = (s: number) => {
    const scale = Math.min(1, s / Math.max(width, height));
    return textureGpuBytes(Math.max(4, Math.round(width * scale)), Math.max(4, Math.round(height * scale)), mime);
  };
  while (side > 32 && memory(side) > budget.max_texture_memory * TARGET_FRACTION) side /= 2;
  return side;
}

function imageStats(bytes: number, width: number, height: number, mime: string, format: string, alpha: boolean, name: string): Stats {
  const stats = emptyStats(bytes);
  const gpu = textureGpuBytes(width, height, mime);
  stats.textures = [{ name, mime, width, height, bytes, gpu_bytes: gpu, slots: ["baseColorTexture"] }];
  stats.texture_count = 1;
  stats.texture_memory = gpu;
  stats.max_texture_size = Math.max(width, height);
  stats.image = { format, width, height, alpha, power_of_two: isPowerOfTwo(width) && isPowerOfTwo(height) };
  return stats;
}

async function imageVariant(
  bytes: Uint8Array,
  meta: { width: number; height: number; alpha: boolean },
  budget: Budget,
  options: OptimizeOptions,
  ktx: boolean,
): Promise<Variant> {
  const steps: Variant["steps"] = [];
  const warnings: string[] = [];
  const toKtx = options.compress && ktx;
  const mime = toKtx ? "image/ktx2" : "image/webp";
  const side = options.textures ? imageSide(meta.width, meta.height, budget, mime) : Math.max(meta.width, meta.height);
  const scale = Math.min(1, side / Math.max(meta.width, meta.height));
  const width = Math.max(4, Math.round(meta.width * scale));
  const height = Math.max(4, Math.round(meta.height * scale));
  const png = await sharp(bytes, { density: 192 }).resize(width, height, { fit: "fill", kernel: "lanczos3" }).png().toBuffer();
  if (options.textures && scale < 1) {
    steps.push({ step: "textures", detail: `${meta.width} × ${meta.height} → ${width} × ${height} px` });
  } else if (!options.textures) {
    warnings.push("Sin reducir: se queda a su tamaño original");
  }
  let out: Uint8Array;
  if (toKtx) {
    out = await encodeKtx2(new Uint8Array(png), ["baseColorTexture"]);
    steps.push({ step: "compress", detail: "A KTX2 (Basis): la GPU la lee comprimida (BC7 en PC y consola, ASTC en Switch y móvil)" });
  } else {
    out = new Uint8Array(await sharp(png).webp({ quality: 90, alphaQuality: 100 }).toBuffer());
    if (options.compress) steps.push({ step: "compress", detail: "A WebP (no hay KTX-Software: ahorra descarga, no memoria de GPU)" });
  }
  const stats = imageStats(out.byteLength, width, height, mime, toKtx ? "ktx2" : "webp", meta.alpha, "imagen");
  for (const metric of overBudget(stats, budget)) {
    if (metric === "file_bytes") warnings.push(`Sigue pesando ${mb(stats.file_bytes)} (límite ${mb(budget.max_file_bytes)})`);
  }
  const thumbnail = new Uint8Array(
    await sharp(png).resize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 86 }).toBuffer(),
  );
  return {
    glb: out,
    thumbnail,
    stats,
    lods: [{ level: 0, glb: out, triangles: 0, vertices: 0 }],
    steps,
    warnings,
    ext: toKtx ? "ktx2" : "webp",
    contentType: mime,
  };
}

export async function processImage(
  bytes: Uint8Array,
  format: ImageFormat,
  kind: "texture" | "ui",
  budgets: Partial<Record<Platform, Budget>>,
  optionsFor: (platform: Platform) => OptimizeOptions = () => ALL_STEPS,
): Promise<MediaResult> {
  const meta = await imageMeta(bytes, format);
  const stats = imageStats(bytes.byteLength, meta.width, meta.height, MIME[format], format, meta.alpha, "imagen");
  const checks = imageChecks(kind, meta.width, meta.height, meta.alpha);
  const thumbnail = await imageThumbnail(bytes, format);
  const variants: Partial<Record<Platform, Variant>> = {};
  if (format === "ktx2") return { thumbnail, stats, checks, variants }; // ya va comprimida: no se rehace
  const ktx = await hasKtx();
  const done = new Map<string, Variant>();
  for (const platform of PLATFORMS) {
    const budget = budgets[platform];
    if (!budget || overBudget(stats, budget).length === 0) continue;
    const options = optionsFor(platform);
    const key = JSON.stringify([budget, options]);
    if (!done.has(key)) done.set(key, await imageVariant(bytes, meta, budget, options, ktx));
    variants[platform] = done.get(key)!;
  }
  return { thumbnail, stats, checks, variants };
}

// ---------- Sonido ----------

interface Decoded {
  info: AudioInfo;
  /** Picos por columna (0–1) para dibujar la onda; null si no se decodifica (OGG, MP3). */
  peaks: number[] | null;
}

const COLUMNS = 96;

function readWav(bytes: Uint8Array): Decoded {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new InputError("El archivo no es un WAV");
  let at = 12;
  let fmtChunk: { format: number; channels: number; rate: number; bits: number } | null = null;
  let data: { start: number; size: number } | null = null;
  while (at + 8 <= bytes.byteLength) {
    const id = tag(at);
    const size = view.getUint32(at + 4, true);
    if (id === "fmt ") {
      let format = view.getUint16(at + 8, true);
      if (format === 0xfffe && size >= 26) format = view.getUint16(at + 32, true); // WAVE_FORMAT_EXTENSIBLE
      fmtChunk = { format, channels: view.getUint16(at + 10, true), rate: view.getUint32(at + 12, true), bits: view.getUint16(at + 22, true) };
    } else if (id === "data") {
      data = { start: at + 8, size: Math.min(size, bytes.byteLength - at - 8) };
      break;
    }
    at += 8 + size + (size % 2);
  }
  if (!fmtChunk || !data) throw new InputError("WAV sin formato o sin datos");
  const { format, channels, rate, bits } = fmtChunk;
  if (!channels || !rate || ![1, 3].includes(format) || ![8, 16, 24, 32].includes(bits)) {
    throw new InputError("WAV no admitido: usa PCM de 8, 16, 24 o 32 bits (o coma flotante de 32)");
  }
  const width = bits / 8;
  const frames = Math.floor(data.size / (width * channels));
  const sample = (offset: number): number => {
    if (format === 3) return view.getFloat32(offset, true);
    switch (bits) {
      case 8:
        return (view.getUint8(offset) - 128) / 128;
      case 16:
        return view.getInt16(offset, true) / 32768;
      case 24: {
        const v = view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getInt8(offset + 2) << 16);
        return v / 8388608;
      }
      default:
        return view.getInt32(offset, true) / 2147483648;
    }
  };
  let peak = 0;
  let firstLoud = -1;
  const peaks = new Array<number>(COLUMNS).fill(0);
  for (let f = 0; f < frames; f++) {
    let loudest = 0;
    for (let c = 0; c < channels; c++) {
      const v = Math.abs(sample(data.start + (f * channels + c) * width));
      if (v > loudest) loudest = v;
    }
    if (loudest > peak) peak = loudest;
    if (firstLoud < 0 && loudest > 0.001) firstLoud = f; // −60 dBFS
    const column = Math.min(COLUMNS - 1, Math.floor((f / frames) * COLUMNS));
    if (loudest > peaks[column]) peaks[column] = loudest;
  }
  const max = Math.max(...peaks, 1e-6);
  return {
    info: {
      format: "wav",
      duration: Math.round((frames / rate) * 1000) / 1000,
      sample_rate: rate,
      channels,
      bit_depth: bits,
      bitrate: Math.round((rate * channels * bits) / 1000),
      peak_db: peak > 0 ? Math.round(20 * Math.log10(peak) * 10) / 10 : -120,
      leading_silence: Math.round(((firstLoud < 0 ? frames : firstLoud) / rate) * 1000) / 1000,
    },
    peaks: peaks.map((p) => p / max),
  };
}

function readOgg(bytes: Uint8Array): Decoded {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer.toString("latin1", 0, 4) !== "OggS") throw new InputError("El archivo no es un OGG");
  const segments = buffer[26];
  const packet = 27 + segments;
  let rate = 0;
  let channels = 0;
  let opus = false;
  let preskip = 0;
  if (buffer.toString("latin1", packet + 1, packet + 7) === "vorbis") {
    channels = buffer[packet + 11];
    rate = buffer.readUInt32LE(packet + 12);
  } else if (buffer.toString("latin1", packet, packet + 8) === "OpusHead") {
    opus = true;
    channels = buffer[packet + 9];
    preskip = buffer.readUInt16LE(packet + 10);
    rate = buffer.readUInt32LE(packet + 12) || 48000;
  } else {
    throw new InputError("OGG no admitido: usa Vorbis u Opus");
  }
  // La última página dice cuántas muestras hay (posición de gránulo)
  const last = buffer.lastIndexOf("OggS", buffer.length - 4, "latin1");
  const granule = last >= 0 ? Number(buffer.readBigUInt64LE(last + 6)) : 0;
  const duration = opus ? Math.max(0, granule - preskip) / 48000 : granule / rate;
  return {
    info: {
      format: opus ? "opus" : "vorbis",
      duration: Math.round(duration * 1000) / 1000,
      sample_rate: rate,
      channels,
      bit_depth: null,
      bitrate: duration > 0 ? Math.round((bytes.byteLength * 8) / duration / 1000) : null,
      peak_db: null,
      leading_silence: null,
    },
    peaks: null,
  };
}

const MP3_BITRATES = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_RATES = [44100, 48000, 32000];

function readMp3(bytes: Uint8Array): Decoded {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  if (buffer.toString("latin1", 0, 3) === "ID3") {
    // Etiqueta ID3v2: tamaño en 4 bytes de 7 bits
    at = 10 + ((buffer[6] << 21) | (buffer[7] << 14) | (buffer[8] << 7) | buffer[9]);
  }
  while (at + 4 < buffer.length && !(buffer[at] === 0xff && (buffer[at + 1] & 0xe0) === 0xe0)) at++;
  if (at + 4 >= buffer.length) throw new InputError("No se encuentra ningún fotograma MP3");
  const b1 = buffer[at + 1];
  const b2 = buffer[at + 2];
  const b3 = buffer[at + 3];
  const versionBits = (b1 >> 3) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
  const layer = (b1 >> 1) & 3;
  if (layer !== 1 || versionBits === 1) throw new InputError("Solo se admite MP3 (MPEG capa III)");
  const mpeg1 = versionBits === 3;
  const bitrate = MP3_BITRATES[mpeg1 ? 1 : 2][(b2 >> 4) & 15];
  const rateIndex = (b2 >> 2) & 3;
  if (!bitrate || rateIndex === 3) throw new InputError("Cabecera MP3 no válida");
  const rate = MP3_RATES[rateIndex] / (mpeg1 ? 1 : versionBits === 2 ? 2 : 4);
  const mono = (b3 >> 6) === 3;
  const perFrame = mpeg1 ? 1152 : 576;
  const side = mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17;
  const xing = at + 4 + side;
  const tag = buffer.toString("latin1", xing, xing + 4);
  let duration: number;
  if ((tag === "Xing" || tag === "Info") && buffer.readUInt32BE(xing + 4) & 1) {
    duration = (buffer.readUInt32BE(xing + 8) * perFrame) / rate;
  } else {
    duration = ((buffer.length - at) * 8) / (bitrate * 1000); // CBR
  }
  return {
    info: {
      format: "mp3",
      duration: Math.round(duration * 1000) / 1000,
      sample_rate: rate,
      channels: mono ? 1 : 2,
      bit_depth: null,
      bitrate,
      peak_db: null,
      leading_silence: null,
    },
    peaks: null,
  };
}

/** Placa de miniatura (SVG → WebP): sin texto, que el contenedor no tiene fuentes. */
async function plate(background: string, accent: string, peaks?: number[] | null): Promise<Buffer> {
  const size = THUMBNAIL_SIZE;
  const mid = size / 2;
  let body: string;
  if (peaks) {
    const w = size / peaks.length;
    body = peaks
      .map((p, i) => {
        const h = Math.max(2, p * size * 0.36);
        return `<rect x="${(i * w + w * 0.2).toFixed(1)}" y="${(mid - h).toFixed(1)}" width="${(w * 0.6).toFixed(1)}" height="${(2 * h).toFixed(1)}" rx="${(w * 0.3).toFixed(1)}" fill="${accent}"/>`;
      })
      .join("");
  } else {
    // Sin decodificar: un altavoz con sus ondas
    body = `<path d="M${mid - 70} ${mid - 30}h40l50-40v140l-50-40h-40z" fill="${accent}"/>
      <path d="M${mid + 40} ${mid - 40}q30 40 0 80M${mid + 65} ${mid - 65}q50 65 0 130" stroke="${accent}" stroke-width="12" fill="none" stroke-linecap="round"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" rx="24" fill="${background}"/>${body}</svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 90 }).toBuffer();
}

function audioChecks(info: AudioInfo): Check[] {
  const checks: Check[] = [];
  const standard = [44100, 48000].includes(info.sample_rate);
  checks.push({
    code: "sample_rate",
    ok: standard,
    message: standard
      ? `${fmt(info.sample_rate / 1000)} kHz, ${info.channels === 1 ? "mono" : info.channels === 2 ? "estéreo" : `${info.channels} canales`}`
      : `Frecuencia de ${fmt(info.sample_rate / 1000)} kHz: los motores esperan 44,1 o 48 kHz (se remuestrea al cargar)`,
  });
  if (info.peak_db !== null) {
    const clips = info.peak_db >= -0.1;
    checks.push({
      code: "clipping",
      ok: !clips,
      message: clips ? "Satura: el pico llega a 0 dBFS (deja al menos −1 dB de margen)" : `Pico a ${fmt(info.peak_db)} dBFS, sin saturar`,
    });
  }
  if (info.leading_silence !== null) {
    const late = info.leading_silence > 0.05;
    checks.push({
      code: "silence",
      ok: !late,
      message: late
        ? `Empieza con ${fmt(info.leading_silence * 1000)} ms de silencio: un efecto sonará con retraso`
        : "Empieza sin silencio",
    });
  }
  checks.push({
    code: "scale",
    ok: info.duration > 0 && info.duration <= 600,
    message: info.duration > 600 ? `Dura ${fmt(info.duration / 60)} min: mejor en streaming que cargado en memoria` : `Dura ${fmt(info.duration)} s`,
  });
  return checks;
}

export async function processAudio(bytes: Uint8Array, format: AudioFormat, budgets: Partial<Record<Platform, Budget>>): Promise<MediaResult> {
  const decoded = format === "wav" ? readWav(bytes) : format === "ogg" ? readOgg(bytes) : readMp3(bytes);
  const stats = emptyStats(bytes.byteLength);
  stats.audio = decoded.info;
  const checks = audioChecks(decoded.info);
  // Sin codificador en el motor: si pesa demasiado para una plataforma, se dice cómo arreglarlo
  for (const platform of PLATFORMS) {
    const budget = budgets[platform];
    if (budget && bytes.byteLength > budget.max_file_bytes && format === "wav") {
      checks.push({
        code: "format",
        ok: false,
        message: `WAV de ${mb(bytes.byteLength)}: pásalo a OGG (Vorbis, ~160 kbps) para que quepa en todas las plataformas`,
      });
      break;
    }
  }
  const thumbnail = new Uint8Array(await plate("#111521", "#3EE0FF", decoded.peaks));
  return { thumbnail, stats, checks, variants: {} };
}
