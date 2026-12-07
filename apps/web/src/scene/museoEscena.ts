// Escenario del museo (pantalla 7, ADR 0017): un solo lienzo de Three.js que pinta primero el vídeo de Cycles (la
// sala, los estandartes y los pedestales, con los aros teñidos según la fase de cada asset gracias a la máscara) y,
// encima, el asset de verdad en 3D con la MISMA cámara del render (anclas.json): así se apoya en el pedestal con su
// perspectiva. Los pedestales laterales salen VACÍOS del render (nada del render depende del estudio): aquí se ponen,
// también en 3D y en tiempo real, los siguientes assets del estudio, y el aro de cada uno se tiñe con su fase. El asset gira (no la cámara, que tiene que coincidir con el vídeo), se compara con otra versión
// (silueta translúcida o deslizador), se ve con el mapa de densidad o con rayos X y con la luz de cuatro HDRI.

import * as THREE from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";

import { cover, densityColor, displayScale, hexRgb, MUSEO, normalizeDensity, type Cover, type LightPreset, type MuseoAnclas } from "../museo";

const VERT = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// El render cubre el escenario (cover). Los aros (R de la máscara = índice × 40) se recolorean con el color de su fase
// conservando el brillo; el halo del suelo (G = índice, B = fuerza) se desplaza hacia el color nuevo.
const FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uVideo;
uniform sampler2D uMask;
uniform vec2 uStage;
uniform vec4 uCover;
uniform vec3 uTint[6];
uniform vec3 uOrig[6];
uniform float uDim;
void main() {
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uStage;
  vec2 uv = (px - uCover.xy) / uCover.zw;
  vec3 fondo = vec3(0.027, 0.031, 0.051);
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { gl_FragColor = vec4(fondo, 1.0); return; }
  vec2 tuv = vec2(uv.x, 1.0 - uv.y);
  vec3 c = texture2D(uVideo, tuv).rgb;
  vec3 m = texture2D(uMask, tuv).rgb;
  int ring = int(m.r * 255.0 / 40.0 + 0.5);
  int halo = int(m.g * 255.0 / 40.0 + 0.5);
  for (int i = 1; i <= 5; i++) {
    if (ring == i) {
      float luz = max(c.r, max(c.g, c.b));
      c = mix(c, uTint[i] * luz * 1.15 + vec3(0.08) * luz, 0.9);
    } else if (halo == i && m.b > 0.0) {
      c += (uTint[i] - uOrig[i]) * m.b * 0.35 * max(c.r, max(c.g, c.b));
    }
  }
  c *= uDim;
  gl_FragColor = vec4(max(c, 0.0), 1.0);
}`;

export type Placement = { scale: number; offset: THREE.Vector3 };
export type AssetInfo = {
  triangles: number;
  animations: string[];
  parts: string[];
  size: number[];
  hasXray: boolean;
};
export type Mode = { density: boolean; xray: boolean; wireframe: boolean };
export type Split = { at: number; right: "compare" | "variant" } | null;

type Loaded = { root: THREE.Object3D; mixer: THREE.AnimationMixer | null; clips: THREE.AnimationClip[]; original: Map<THREE.Mesh, THREE.Material | THREE.Material[]> };

const VIOLET = new THREE.Color("#a78bfa");

export class MuseoStage {
  readonly renderer: THREE.WebGLRenderer;
  private bg: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private bgScene = new THREE.Scene();
  private bgCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private loader: GLTFLoader;
  private ktx2: KTX2Loader;
  private pivot = new THREE.Group(); // gira (y escala) sobre el pedestal
  private main: Loaded | null = null;
  private ghost: Loaded | null = null; // otra versión: silueta o mitad derecha del deslizador
  private variant: Loaded | null = null; // variante optimizada (vista partida)
  private shadow: THREE.Mesh;
  private keyLight = new THREE.DirectionalLight("#ffffff", 1.4);
  private rim = new THREE.PointLight("#8b7bff", 30, 12);
  private envs = new Map<LightPreset, THREE.Texture>();
  private sides: { pivot: THREE.Group; item: Loaded | null; key: string | null; phase: number }[] = [];
  private pmrem: THREE.PMREMGenerator;
  private cover: Cover = { scale: 1, x: 0, y: 0, width: 1, height: 1 };
  private size = { w: 1, h: 1 };
  private frame = 0;
  private clock = new THREE.Clock();
  private videoTexture: THREE.Texture | null = null;
  private mode: Mode = { density: false, xray: false, wireframe: false };
  private split: Split = null;
  private ghostVisible = false;
  private changedPart: string | null = null;
  placement: Placement = { scale: 1, offset: new THREE.Vector3() };
  yaw = 0.35;
  zoom = 1;
  spin = true;
  /** Se llama en cada fotograma (para mover las marcas y etiquetas sin pasar por React). */
  onFrame: (() => void) | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    readonly anclas: MuseoAnclas,
    private reduced: boolean,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.autoClear = false;
    this.pmrem = new THREE.PMREMGenerator(this.renderer);

    const tints = Array.from({ length: 6 }, () => new THREE.Vector3(1, 1, 1));
    // Color con el que salen los aros del render (neutro: el del pedestal central), para desplazar el halo del suelo
    const orig = Array.from({ length: 6 }, () => new THREE.Vector3(...hexRgb(anclas.side[0]?.color ?? "#7b8bff")));
    for (const s of anclas.side) orig[s.index].set(...hexRgb(s.color));
    this.bg = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uVideo: { value: null },
          uMask: { value: null },
          uStage: { value: new THREE.Vector2(1, 1) },
          uCover: { value: new THREE.Vector4(0, 0, 1, 1) },
          uTint: { value: tints },
          uOrig: { value: orig },
          uDim: { value: 1 },
        },
      }),
    );
    this.bgScene.add(this.bg);

    const c = anclas.camera;
    this.camera = new THREE.PerspectiveCamera(c.fov, anclas.image.width / anclas.image.height, 0.05, c.far);
    this.camera.position.fromArray(c.position);
    this.camera.lookAt(new THREE.Vector3().fromArray(c.target));

    this.pivot.position.fromArray(anclas.pedestal.top);
    this.scene.add(this.pivot);
    this.keyLight.position.set(3, 9, 6);
    this.rim.position.set(-2.5, 4, -2);
    this.scene.add(this.keyLight, this.rim, new THREE.HemisphereLight("#cfd8ff", "#14121f", 0.5));

    // Sombra de contacto: un disco oscuro y difuminado bajo el asset, sobre el plato del pedestal
    const g = document.createElement("canvas");
    g.width = g.height = 128;
    const ctx = g.getContext("2d")!;
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    grad.addColorStop(0, "rgba(0,0,0,0.85)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(1, 48),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(g), transparent: true, depthWrite: false, opacity: 0.7 }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.fromArray(anclas.pedestal.top).add(new THREE.Vector3(0, 0.005, 0));
    this.scene.add(this.shadow);

    // Pedestales laterales: un pivote en cada plato (gira despacio, cada uno a su ritmo)
    anclas.side.forEach((side, i) => {
      const pivot = new THREE.Group();
      pivot.position.fromArray(side.world);
      this.scene.add(pivot);
      this.sides.push({ pivot, item: null, key: null, phase: i * 1.7 });
    });

    this.ktx2 = new KTX2Loader().setTranscoderPath("/basis/").detectSupport(this.renderer);
    this.loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(this.ktx2);
    this.loop();
  }

  // ---------- Fondo ----------

  setBackground(src: HTMLVideoElement | HTMLImageElement) {
    this.videoTexture?.dispose();
    const t = src instanceof HTMLVideoElement ? new THREE.VideoTexture(src) : new THREE.Texture(src);
    t.colorSpace = THREE.SRGBColorSpace;
    t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    this.videoTexture = t;
    this.bg.material.uniforms.uVideo.value = t;
  }

  setMask(img: HTMLImageElement) {
    const t = new THREE.Texture(img);
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    this.bg.material.uniforms.uMask.value = t;
  }

  /** Color del aro de cada pedestal (1–4 laterales, 5 el central). */
  setRings(colors: Record<number, string>) {
    const tints = this.bg.material.uniforms.uTint.value as THREE.Vector3[];
    for (const [i, hex] of Object.entries(colors)) tints[Number(i)].set(...hexRgb(hex));
  }

  // ---------- Tamaño ----------

  resize(w: number, h: number) {
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    const { width, height } = this.anclas.image;
    this.cover = cover(w, h, width, height, 0.35);
    this.bg.material.uniforms.uStage.value.set(w, h);
    this.bg.material.uniforms.uCover.value.set(this.cover.x, this.cover.y, this.cover.width, this.cover.height);
    // La cámara ve exactamente la parte del render que se enseña (mismo recorte que el fondo)
    this.camera.setViewOffset(this.cover.width, this.cover.height, -this.cover.x, -this.cover.y, w, h);
    this.camera.updateProjectionMatrix();
  }

  get stageCover(): Cover {
    return this.cover;
  }

  // ---------- Iluminación ----------

  async setLight(preset: LightPreset, keyColor: string, exposure: number) {
    this.keyLight.color.set(keyColor);
    this.renderer.toneMappingExposure = exposure;
    let env = this.envs.get(preset);
    if (!env) {
      const hdr = await new HDRLoader().loadAsync(`${MUSEO}/luces/${preset}.hdr`);
      env = this.pmrem.fromEquirectangular(hdr).texture;
      hdr.dispose();
      this.envs.set(preset, env);
    }
    this.scene.environment = env;
  }

  // ---------- Assets ----------

  private async parse(buffer: ArrayBuffer): Promise<Loaded> {
    const gltf = await this.loader.parseAsync(buffer, "");
    const original = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) original.set(mesh, mesh.material);
    });
    return { root: gltf.scene, mixer: gltf.animations.length ? new THREE.AnimationMixer(gltf.scene) : null, clips: gltf.animations, original };
  }

  /** Carga el asset del centro. `size`: tamaño real (de la ficha) para escalarlo igual en todas sus versiones. */
  async setMain(buffer: ArrayBuffer, withRuler: boolean): Promise<AssetInfo> {
    const loaded = await this.parse(buffer);
    this.clear("main");
    this.main = loaded;
    const box = new THREE.Box3().setFromObject(loaded.root);
    const size = box.getSize(new THREE.Vector3());
    const scale = displayScale(size.toArray(), withRuler);
    const center = box.getCenter(new THREE.Vector3());
    this.placement = { scale, offset: new THREE.Vector3(-center.x, -box.min.y, -center.z) };
    this.place(loaded.root);
    this.pivot.add(loaded.root);
    this.shadow.scale.setScalar(Math.min(1.6, Math.max(0.45, Math.max(size.x, size.z) * scale * 0.55)));
    let triangles = 0;
    const parts: string[] = [];
    let hasXray = false;
    loaded.root.traverse((o) => {
      if (o.userData.gms_tipo) hasXray = true;
      if (o.name && !(o as THREE.Mesh).isMesh && o.children.length) parts.push(o.name);
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        const g = mesh.geometry;
        triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
        if (mesh.name) parts.push(mesh.name);
      }
    });
    this.applyMode();
    if (loaded.mixer && loaded.clips[0]) loaded.mixer.clipAction(loaded.clips[0]).play();
    return { triangles: Math.round(triangles), animations: loaded.clips.map((c) => c.name), parts: [...new Set(parts)], size: size.toArray(), hasXray };
  }

  /** Texturas, iconos y sonidos: un cuadro de pie sobre el pedestal (la imagen, o la forma de onda del sonido). */
  setPicture(source: Picture): AssetInfo {
    this.clear("main");
    this.clear("ghost");
    this.clear("variant");
    const { item, w, h } = pictureItem(source, 2.7, 3.6);
    this.main = item;
    this.placement = { scale: 1, offset: new THREE.Vector3() };
    this.pivot.add(item.root);
    this.shadow.scale.setScalar(0.6);
    return { triangles: 0, animations: [], parts: [], size: [w, h + 0.35, 0.06], hasXray: false };
  }

  /**
   * Asset real en un pedestal lateral: un GLB (o un cuadro, para texturas, iconos y sonidos), escalado para caber en
   * el plato y a la altura de las estatuas de la imagen. `key` evita volver a cargar el mismo.
   */
  async setSide(i: number, key: string | null, source: ArrayBuffer | Picture | null) {
    const slot = this.sides[i];
    if (!slot) return;
    if (slot.item) {
      slot.pivot.remove(slot.item.root);
      disposeItem(slot.item);
      slot.item = null;
    }
    slot.key = key;
    if (!source) return;
    let item: Loaded;
    if (source instanceof ArrayBuffer) {
      item = await this.parse(source);
      if (slot.key !== key) return disposeItem(item); // llegó otro mientras se cargaba
      const box = new THREE.Box3().setFromObject(item.root);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const radius = this.anclas.side[i].radius;
      const scale = Math.min(2.1 / Math.max(size.y, 0.01), (radius * 1.7) / Math.max(size.x, size.z, 0.01));
      item.root.scale.setScalar(scale);
      item.root.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
      // Sin colisión ni puntos de agarre (eso es de los rayos X del central)
      item.root.traverse((o) => {
        if (o.userData.gms_tipo) o.visible = false;
      });
      if (item.mixer && item.clips[0]) item.mixer.clipAction(item.clips[0]).play();
    } else {
      item = pictureItem(source, 1.5, 1.5).item;
    }
    slot.item = item;
    slot.pivot.add(item.root);
  }

  /** ¿Qué pedestal lateral hay bajo el ratón? (índice en `anclas.side`, o null). */
  pickSide(x: number, y: number): number | null {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / this.size.w) * 2 - 1, -(y / this.size.h) * 2 + 1), this.camera);
    let best: { i: number; d: number } | null = null;
    this.sides.forEach((slot, i) => {
      if (!slot.item) return;
      const hit = ray.intersectObject(slot.item.root, true)[0];
      if (hit && (!best || hit.distance < best.d)) best = { i, d: hit.distance };
    });
    return (best as { i: number; d: number } | null)?.i ?? null;
  }

  /** Otra versión, alineada con la principal (mismo origen y misma escala): silueta o mitad del deslizador. */
  async setGhost(buffer: ArrayBuffer | null, changedPart: string | null) {
    this.clear("ghost");
    this.changedPart = changedPart;
    if (!buffer) return;
    this.ghost = await this.parse(buffer);
    this.place(this.ghost.root);
    this.pivot.add(this.ghost.root);
    this.styleGhost();
  }

  /** Variante optimizada (vista partida de la optimización). */
  async setVariant(buffer: ArrayBuffer | null) {
    this.clear("variant");
    if (!buffer) return;
    this.variant = await this.parse(buffer);
    this.place(this.variant.root);
    this.pivot.add(this.variant.root);
    this.variant.root.visible = false;
  }

  private place(root: THREE.Object3D) {
    root.scale.setScalar(this.placement.scale);
    root.position.copy(this.placement.offset).multiplyScalar(this.placement.scale);
  }

  private clear(which: "main" | "ghost" | "variant") {
    const item = this[which];
    if (!item) return;
    this.pivot.remove(item.root);
    disposeItem(item);
    this[which] = null;
  }

  showGhost(on: boolean) {
    this.ghostVisible = on;
    this.styleGhost();
  }

  private styleGhost() {
    const g = this.ghost;
    if (!g) return;
    const silhouette = this.ghostVisible && !this.split;
    g.root.visible = silhouette || this.split?.right === "compare";
    g.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (!silhouette) {
        mesh.material = g.original.get(mesh)!;
        mesh.renderOrder = 0;
        return;
      }
      // Silueta: blanca y translúcida; la parte que se pidió cambiar, en violeta (por encima de todo)
      const inPart = this.changedPart ? isInside(mesh, this.changedPart) : false;
      mesh.material = new THREE.MeshBasicMaterial({
        color: inPart ? VIOLET : new THREE.Color("#dfe6ff"),
        transparent: true,
        opacity: inPart ? 0.55 : 0.22,
        depthTest: false,
        depthWrite: false,
      });
      mesh.renderOrder = 10;
    });
  }

  setMode(mode: Mode) {
    this.mode = mode;
    this.applyMode();
  }

  private applyMode() {
    for (const item of [this.main, this.variant]) {
      if (!item) continue;
      item.root.traverse((o) => {
        const tipo = o.userData.gms_tipo as string | undefined;
        const mesh = o as THREE.Mesh;
        // Colisión y puntos de agarre: solo con rayos X
        if (tipo === "colision") {
          o.visible = this.mode.xray;
          if (mesh.isMesh) mesh.material = new THREE.MeshBasicMaterial({ color: "#3ee0ff", wireframe: true, transparent: true, opacity: 0.8 });
          return;
        }
        if (tipo && !mesh.isMesh) {
          setMarker(o, this.mode.xray);
          return;
        }
        if (!mesh.isMesh) return;
        const original = item.original.get(mesh)!;
        if (this.mode.density) mesh.material = densityMaterial(mesh);
        else if (this.mode.xray) {
          mesh.material = new THREE.MeshBasicMaterial({ color: "#8ea2ff", transparent: true, opacity: 0.16, depthWrite: false, wireframe: false });
        } else mesh.material = original;
        for (const m of [mesh.material].flat()) (m as THREE.MeshStandardMaterial).wireframe = this.mode.wireframe && !this.mode.xray;
      });
    }
  }

  /** Vista partida: a la izquierda el asset principal; a la derecha, la otra versión o la variante optimizada. */
  setSplit(split: Split) {
    this.split = split;
    this.styleGhost();
  }

  // ---------- Pantalla ----------

  /** Punto del modelo (sus coordenadas glTF) → píxel del escenario. null si queda detrás de la cámara. */
  project(local: number[]): [number, number] | null {
    if (!this.main) return null;
    const v = new THREE.Vector3().fromArray(local).add(this.placement.offset).multiplyScalar(this.placement.scale);
    v.applyMatrix4(this.pivot.matrixWorld).project(this.camera);
    if (v.z > 1) return null;
    return [((v.x + 1) / 2) * this.size.w, ((1 - v.y) / 2) * this.size.h];
  }

  /** Punto del mundo (metros de la escena) → píxel. */
  projectWorld(p: number[]): [number, number] {
    const v = new THREE.Vector3().fromArray(p).project(this.camera);
    return [((v.x + 1) / 2) * this.size.w, ((1 - v.y) / 2) * this.size.h];
  }

  /** Punto del asset bajo el ratón (coordenadas del modelo, para medir entre dos puntos). */
  pick(x: number, y: number): number[] | null {
    if (!this.main) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / this.size.w) * 2 - 1, -(y / this.size.h) * 2 + 1), this.camera);
    const hit = ray.intersectObject(this.main.root, true).find((h) => h.object.visible && !h.object.userData.gms_tipo);
    if (!hit) return null;
    const local = this.pivot.worldToLocal(hit.point.clone()).divideScalar(this.placement.scale).sub(this.placement.offset);
    return local.toArray();
  }

  /** Mira al asset desde un comentario anclado: el ángulo de la cámara del visor se convierte en un giro del asset. */
  lookFrom(camera: { position: number[]; target: number[] }) {
    const dx = camera.position[0] - camera.target[0];
    const dz = camera.position[2] - camera.target[2];
    this.yaw = -Math.atan2(dx, dz);
    this.spin = false;
  }

  private loop = () => {
    this.frame = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta());
    if (this.spin && !this.reduced) this.yaw += dt * 0.25;
    this.pivot.rotation.y = this.yaw;
    this.pivot.scale.setScalar(this.zoom);
    for (const item of [this.main, this.ghost, this.variant]) item?.mixer?.update(this.reduced ? 0 : dt);
    for (const slot of this.sides) {
      slot.phase += this.reduced ? 0 : dt * 0.18;
      slot.pivot.rotation.y = 0.5 + slot.phase;
      slot.item?.mixer?.update(this.reduced ? 0 : dt);
    }
    this.pivot.updateMatrixWorld(true);
    this.render();
    this.onFrame?.();
  };

  private render() {
    const r = this.renderer;
    const { w, h } = this.size;
    r.setScissorTest(false);
    r.clear();
    r.render(this.bgScene, this.bgCamera);
    if (!this.split) {
      r.clearDepth();
      r.render(this.scene, this.camera);
      return;
    }
    // Vista partida con tijera: la misma cámara, a cada lado un modelo
    const cut = Math.round(w * this.split.at);
    const right = this.split.right === "variant" ? this.variant : this.ghost;
    const show = (left: boolean) => {
      if (this.main) this.main.root.visible = left;
      if (right) right.root.visible = !left;
    };
    r.setScissorTest(true);
    show(true);
    r.setScissor(0, 0, cut, h);
    r.clearDepth();
    r.render(this.scene, this.camera);
    show(false);
    r.setScissor(cut, 0, w - cut, h);
    r.clearDepth();
    r.render(this.scene, this.camera);
    show(true);
    if (right) right.root.visible = false;
    r.setScissorTest(false);
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.clear("main");
    this.clear("ghost");
    this.clear("variant");
    for (const slot of this.sides) if (slot.item) disposeItem(slot.item);
    this.videoTexture?.dispose();
    for (const env of this.envs.values()) env.dispose();
    this.pmrem.dispose();
    this.ktx2.dispose();
    this.renderer.dispose();
  }
}

export type Picture = HTMLImageElement | HTMLCanvasElement;

/** Cuadro de pie (marco de metal y peana) con una imagen, de alto `maxH` y ancho como mucho `maxW`. */
function pictureItem(source: Picture, maxH: number, maxW: number): { item: Loaded; w: number; h: number } {
  const texture = source instanceof HTMLCanvasElement ? new THREE.CanvasTexture(source) : new THREE.Texture(source);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  const aspect = source.width / Math.max(1, source.height);
  let h = maxH;
  let w = h * aspect;
  if (w > maxW) {
    w = maxW;
    h = w / aspect;
  }
  const lift = maxH * 0.13;
  const root = new THREE.Group();
  const picture = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide, toneMapped: false }),
  );
  picture.position.y = h / 2 + lift;
  const metal = new THREE.MeshStandardMaterial({ color: "#191d2b", metalness: 0.85, roughness: 0.35 });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.05 * maxH, h + 0.05 * maxH, 0.06), metal);
  frame.position.set(0, picture.position.y, -0.045);
  const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, lift, 16), metal);
  stand.position.y = lift / 2;
  root.add(frame, picture, stand);
  const original = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  for (const m of [frame, picture, stand]) original.set(m, m.material);
  return { item: { root, mixer: null, clips: [], original }, w, h };
}

function disposeItem(item: Loaded) {
  item.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const m of [item.original.get(mesh) ?? mesh.material].flat()) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
      m.dispose();
    }
  });
}

function isInside(o: THREE.Object3D, name: string): boolean {
  const wanted = name.toLowerCase();
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.name.toLowerCase() === wanted) return true;
  return false;
}

function setMarker(o: THREE.Object3D, on: boolean) {
  let marker = o.children.find((c) => c.userData.gmsMarker);
  if (!marker && on) {
    marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.025, 16, 12),
      new THREE.MeshBasicMaterial({ color: o.userData.gms_tipo === "agarre" ? "#ffd166" : "#ff7a59", depthTest: false }),
    );
    marker.userData.gmsMarker = true;
    marker.renderOrder = 20;
    o.add(marker);
  }
  if (marker) marker.visible = on;
}

const densityCache = new WeakMap<THREE.Mesh, THREE.Material>();

/** Colorea cada vértice según el tamaño de los triángulos de alrededor: donde hay más polígonos, más rojo. */
function densityMaterial(mesh: THREE.Mesh): THREE.Material {
  const cached = densityCache.get(mesh);
  if (cached) return cached;
  const g = mesh.geometry;
  const pos = g.attributes.position;
  const index = g.index;
  const tris = (index ? index.count : pos.count) / 3;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const areas: number[] = [];
  const at = (i: number) => (index ? index.getX(i) : i);
  for (let t = 0; t < tris; t++) {
    a.fromBufferAttribute(pos, at(t * 3));
    b.fromBufferAttribute(pos, at(t * 3 + 1));
    c.fromBufferAttribute(pos, at(t * 3 + 2));
    areas.push(b.sub(a).cross(c.sub(a)).length() / 2);
  }
  const density = normalizeDensity(areas);
  const sum = new Float32Array(pos.count);
  const n = new Float32Array(pos.count);
  for (let t = 0; t < tris; t++) {
    for (let k = 0; k < 3; k++) {
      const v = at(t * 3 + k);
      sum[v] += density[t];
      n[v] += 1;
    }
  }
  const colors = new Float32Array(pos.count * 3);
  for (let v = 0; v < pos.count; v++) colors.set(densityColor(n[v] ? sum[v] / n[v] : 0), v * 3);
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const material = new THREE.MeshBasicMaterial({ vertexColors: true });
  densityCache.set(mesh, material);
  return material;
}
