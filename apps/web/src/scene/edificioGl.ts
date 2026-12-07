// Pintor WebGL2 del edificio renderizado (ADR 0017): dibuja el vídeo de Cycles y, con la máscara por planta, recolorea
// cada planta según su estado (su color, gris, gris oscuro o coral del simulacro). El zoom de la cámara también se
// hace aquí (el lienzo tiene siempre la resolución de la pantalla: al acercarse no se ve borroso). Sin Three.js.

import type { View } from "./edificio";

const VERT = `#version 300 es
in vec2 aPos;
uniform vec2 uSize;
out vec2 vPx;
void main() {
  vPx = (aPos * 0.5 + 0.5) * uSize;
  vPx.y = uSize.y - vPx.y;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 vPx;
uniform vec2 uSize;
uniform float uStage;
uniform vec3 uView;
uniform sampler2D uVideo;
uniform sampler2D uClose;
uniform sampler2D uMask;
uniform vec4 uRect;
uniform float uFade;
uniform float uModo[7];
uniform float uLuz[7];
uniform vec3 uTint[7];
uniform float uTime;
out vec4 outColor;
void main() {
  vec2 uv = uView.xy + (vPx - uSize * 0.5) / (uStage * uView.z);
  vec3 fondo = vec3(0.027, 0.031, 0.051);
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { outColor = vec4(fondo, 1.0); return; }
  vec3 c = texture(uVideo, uv).rgb;
  vec2 r = (uv - uRect.xy) / (uRect.zw - uRect.xy);
  if (uFade > 0.0 && r.x >= 0.0 && r.y >= 0.0 && r.x <= 1.0 && r.y <= 1.0) {
    c = mix(c, texture(uClose, r).rgb, uFade);
  }
  int i = int(texture(uMask, uv).r * 255.0 / 40.0 + 0.5);
  if (i >= 1 && i <= 5) {
    float modo = uModo[i];
    float gris = dot(c, vec3(0.299, 0.587, 0.114));
    if (modo > 0.5 && modo < 1.5) {
      c = mix(c, c * uTint[i] * 1.7, 0.18) * 1.06;
    } else if (modo > 1.5 && modo < 3.5) {
      // Sin acceso: atenuada, pero con su color. El neón (lo más brillante) se apaga menos que el interior, así la
      // planta sigue leyéndose por su borde de color. «Solo la ve» un poco más viva que «cerrada».
      float neon = smoothstep(0.42, 0.85, max(c.r, max(c.g, c.b)));
      float base = modo < 2.5 ? 0.5 : 0.32;
      c = mix(c, vec3(gris), 0.18) * mix(base, base + 0.4, neon);
    } else if (modo > 3.5) {
      float pulso = 0.85 + 0.15 * sin(uTime * 3.0);
      c = mix(vec3(gris), vec3(1.0, 0.48, 0.35) * (gris * 2.0 + 0.08), 0.8) * pulso;
    }
    c *= uLuz[i];
  }
  // El borde del render se funde con el fondo (en el plano general se ve el cuadrado entero)
  float borde = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  c = mix(fondo, c, smoothstep(0.0, 0.05, borde));
  outColor = vec4(c, 1.0);
}`;

export type Pintor = {
  /** Fuente de cada textura: vídeo (se sube cada fotograma) o imagen (una vez). */
  setVideo(src: HTMLVideoElement | HTMLImageElement): void;
  setClose(src: HTMLVideoElement | HTMLImageElement | null): void;
  setMask(img: HTMLImageElement): void;
  draw(p: {
    width: number;
    height: number;
    stage: number;
    view: View;
    rect: [number, number, number, number];
    fade: number;
    modo: number[];
    luz: number[];
    tint: [number, number, number][];
    time: number;
  }): void;
  dispose(): void;
};

function shader(gl: WebGL2RenderingContext, tipo: number, src: string) {
  const s = gl.createShader(tipo)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
  return s;
}

export function crearPintor(canvas: HTMLCanvasElement): Pintor | null {
  const gl = canvas.getContext("webgl2", { antialias: false, premultipliedAlpha: false, alpha: false });
  if (!gl) return null;
  const prog = gl.createProgram()!;
  gl.attachShader(prog, shader(gl, gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, shader(gl, gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "programa");
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
  const u = (n: string) => gl.getUniformLocation(prog, n);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);

  const textura = (unidad: number, nearest: boolean) => {
    const t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + unidad);
    gl.bindTexture(gl.TEXTURE_2D, t);
    const f = nearest ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([7, 8, 13, 255]));
    return t;
  };
  const tex = { video: textura(0, false), close: textura(1, false), mask: textura(2, true) };
  gl.uniform1i(u("uVideo"), 0);
  gl.uniform1i(u("uClose"), 1);
  gl.uniform1i(u("uMask"), 2);

  let video: HTMLVideoElement | HTMLImageElement | null = null;
  let close: HTMLVideoElement | HTMLImageElement | null = null;
  const subidas = new WeakSet<HTMLImageElement>();
  const subir = (unidad: number, t: WebGLTexture, src: HTMLVideoElement | HTMLImageElement) => {
    if (src instanceof HTMLVideoElement) {
      if (src.readyState < 2) return;
    } else if (!src.complete || !src.naturalWidth || subidas.has(src)) return;
    gl.activeTexture(gl.TEXTURE0 + unidad);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    if (src instanceof HTMLImageElement) subidas.add(src);
  };

  return {
    setVideo(src) {
      video = src;
    },
    setClose(src) {
      close = src;
    },
    setMask(img) {
      subir(2, tex.mask, img);
    },
    draw(p) {
      if (canvas.width !== p.width || canvas.height !== p.height) {
        canvas.width = p.width;
        canvas.height = p.height;
      }
      gl.viewport(0, 0, p.width, p.height);
      if (video) subir(0, tex.video, video);
      if (close && p.fade > 0) subir(1, tex.close, close);
      gl.uniform2f(u("uSize"), p.width, p.height);
      gl.uniform1f(u("uStage"), p.stage);
      gl.uniform3f(u("uView"), p.view.c[0], p.view.c[1], p.view.z);
      gl.uniform4f(u("uRect"), ...p.rect);
      gl.uniform1f(u("uFade"), p.fade);
      gl.uniform1fv(u("uModo"), p.modo);
      gl.uniform1fv(u("uLuz"), p.luz);
      gl.uniform3fv(u("uTint"), p.tint.flat());
      gl.uniform1f(u("uTime"), p.time);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() {
      gl.deleteTexture(tex.video);
      gl.deleteTexture(tex.close);
      gl.deleteTexture(tex.mask);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
    },
  };
}
