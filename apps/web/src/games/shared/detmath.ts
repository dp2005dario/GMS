/**
 * Matemáticas deterministas para las simulaciones.
 *
 * El estándar de JavaScript deja que cada motor aproxime `Math.sin`, `Math.cos`, `Math.atan2`,
 * `Math.exp`… a su manera, y de hecho cambian entre versiones (Chrome 156 y Node 22 no dan los mismos
 * decimales). En cambio `+ - * /` y `Math.sqrt` siguen IEEE 754 con redondeo exacto y JavaScript no
 * permite fusionarlas (FMA), así que dan el mismo resultado bit a bit en cualquier motor y CPU.
 *
 * Estas funciones usan solo esas operaciones (algoritmos de fdlibm, error ≤ 1 ulp en el rango que
 * usan los juegos). Así una partida grabada en el navegador de un jugador se reproduce idéntica en el
 * de cualquier desarrollador. El dibujo (Three.js) puede seguir usando Math: no afecta al estado.
 */

const PIO2_1 = 1.5707963267341256e0; // primeros 33 bits de π/2
const PIO2_1T = 6.077100506506192e-11; // π/2 − PIO2_1
const INV_PIO2 = 6.366197723675814e-1;

const S1 = -1.6666666666666632e-1;
const S2 = 8.333333333322489e-3;
const S3 = -1.9841269829857949e-4;
const S4 = 2.7557313707070068e-6;
const S5 = -2.5050760253406863e-8;
const S6 = 1.5896909952115501e-10;

const C1 = 4.16666666666666e-2;
const C2 = -1.388888888887411e-3;
const C3 = 2.480158728947673e-5;
const C4 = -2.7557314351390663e-7;
const C5 = 2.087572321298175e-9;
const C6 = -1.1359647557788195e-11;

function kernelSin(x: number): number {
  const z = x * x;
  const v = z * x;
  const r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
  return x + v * (S1 + z * r);
}

function kernelCos(x: number): number {
  const z = x * x;
  const r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
  const hz = 0.5 * z;
  const w = 1 - hz;
  return w + (1 - w - hz + z * r);
}

/** Reduce el ángulo a [−π/4, π/4] y devuelve también el cuadrante. */
function reduce(x: number): [number, number] {
  const n = Math.round(x * INV_PIO2);
  return [x - n * PIO2_1 - n * PIO2_1T, ((n % 4) + 4) % 4];
}

export function sin(x: number): number {
  if (!Number.isFinite(x)) return NaN;
  if (x > -0.7853981633974483 && x < 0.7853981633974483) return kernelSin(x);
  const [r, q] = reduce(x);
  return q === 0 ? kernelSin(r) : q === 1 ? kernelCos(r) : q === 2 ? -kernelSin(r) : -kernelCos(r);
}

export function cos(x: number): number {
  if (!Number.isFinite(x)) return NaN;
  if (x > -0.7853981633974483 && x < 0.7853981633974483) return kernelCos(x);
  const [r, q] = reduce(x);
  return q === 0 ? kernelCos(r) : q === 1 ? -kernelSin(r) : q === 2 ? -kernelCos(r) : kernelSin(r);
}

const ATAN_HI = [4.636476090008061e-1, 7.853981633974483e-1, 9.827937232473291e-1, 1.5707963267948966e0];
const ATAN_LO = [2.2698777452961687e-17, 3.061616997868383e-17, 1.3903311031230998e-17, 6.123233995736766e-17];
const AT = [
  3.333333333333293e-1, -1.9999999999876483e-1, 1.4285714272503466e-1, -1.1111110405462356e-1, 9.090887133436507e-2,
  -7.691876205044830e-2, 6.661073137387531e-2, -5.833570133790573e-2, 4.976877994615932e-2, -3.6531572744216916e-2,
  1.6285820115365782e-2,
];

export function atan(value: number): number {
  if (Number.isNaN(value)) return NaN;
  const negative = value < 0;
  let x = negative ? -value : value;
  if (x >= 7.37e19) return negative ? -ATAN_HI[3] - ATAN_LO[3] : ATAN_HI[3] + ATAN_LO[3];
  let id = -1;
  if (x >= 0.4375) {
    if (x < 1.1875) {
      if (x < 0.6875) {
        id = 0;
        x = (2 * x - 1) / (2 + x);
      } else {
        id = 1;
        x = (x - 1) / (x + 1);
      }
    } else if (x < 2.4375) {
      id = 2;
      x = (x - 1.5) / (1 + 1.5 * x);
    } else {
      id = 3;
      x = -1 / x;
    }
  }
  const z = x * x;
  const w = z * z;
  const s1 = z * (AT[0] + w * (AT[2] + w * (AT[4] + w * (AT[6] + w * (AT[8] + w * AT[10])))));
  const s2 = w * (AT[1] + w * (AT[3] + w * (AT[5] + w * (AT[7] + w * AT[9]))));
  const result = id < 0 ? x - x * (s1 + s2) : ATAN_HI[id] - (x * (s1 + s2) - ATAN_LO[id] - x);
  return negative ? -result : result;
}

const PI = 3.141592653589793;
const PI_LO = 1.2246467991473532e-16;
const PI_O2 = 1.5707963267948966;

/** atan2 con las mismas reglas de signos y ceros que Math.atan2. */
export function atan2(y: number, x: number): number {
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  if (x === 1) return atan(y);
  if (y === 0) return x > 0 || (x === 0 && 1 / x > 0) ? y : 1 / y > 0 ? PI : -PI;
  if (x === 0) return y > 0 ? PI_O2 : -PI_O2;
  if (!Number.isFinite(x)) {
    if (Number.isFinite(y)) return x > 0 ? (y > 0 ? 0 : -0) : y > 0 ? PI : -PI;
    const q = x > 0 ? PI / 4 : (3 * PI) / 4;
    return y > 0 ? q : -q;
  }
  if (!Number.isFinite(y)) return y > 0 ? PI_O2 : -PI_O2;
  const z = atan(Math.abs(y / x));
  if (x > 0) return y < 0 ? -z : z;
  return y >= 0 ? PI - (z - PI_LO) : z - PI_LO - PI;
}

/** √(x² + y²) solo con operaciones exactas (Math.hypot también es «aproximada» según el estándar). */
export function hypot(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}
