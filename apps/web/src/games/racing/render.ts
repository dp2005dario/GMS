/**
 * Dibujo de la carrera con Three.js: circuito nocturno neón, coches de Kenney, humo, turbo y cámara.
 * El coche del jugador es el MAD A14 (CC BY-NC 4.0), en la versión que el propio museo de assets de GMS
 * optimizó (46.000 triángulos, texturas KTX2 y geometría meshopt). Solo cambia el dibujo: la física es la misma.
 */
import * as THREE from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

import { rng } from "../shared/rng";
import type { Car, Race } from "./sim";
import { ROAD_HALF_WIDTH, SAMPLES, TRACK, at } from "./track";

const MODELS = ["race-future", "race", "sedan-sports", "hatchback-sports", "police", "taxi"];
const CAR_SCALE = 2.1;
/** Largo del coche del jugador en el mundo (el de Kenney mide 5,6, pero es más alto: el MAD A14 es un deportivo bajo y se alarga para que no parezca menor). */
const PLAYER_LENGTH = 6;
export const PLAYER_CAR_CREDIT = {
  model: "car concept MAD A14",
  author: "carmodifier · diseño de Mohammad Ali Derogar",
  license: "CC BY-NC 4.0",
  url: "https://sketchfab.com/3d-models/car-concept-mad-a14-e64f22cef9604f8e9193cd78b07ee87f",
};
const CYAN = 0x5cc8ff;
const VIOLET = 0x8b7bff;
const LIME = 0xb7f36b;

type CarView = { root: THREE.Group; wheels: THREE.Object3D[]; front: THREE.Object3D[]; flame: THREE.Mesh; glow: THREE.Mesh };

export class RacingRenderer {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(62, 1, 0.5, 2500);
  private templates: THREE.Group[] = [];
  /** El MAD A14; si no carga, el jugador lleva el coche de Kenney de siempre. */
  private playerTemplate: THREE.Group | null = null;
  private ktx2: KTX2Loader | null = null;
  private views = new Map<number, CarView>();
  private smoke: THREE.Points;
  private smokeData: { x: number; y: number; z: number; life: number }[] = [];
  private smokeCursor = 0;
  private shake = 0;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  ready: Promise<void>;
  private glowTexture = canvasTexture(128, 128, (g, w) => {
    const grad = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    grad.addColorStop(0, "rgba(255,255,255,0.7)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, w, w);
  });

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.scene.fog = new THREE.FogExp2(0x0b0b1e, 0.0022);
    this.buildSky();
    this.buildLights();
    this.buildGround();
    this.buildTrack();
    this.buildScenery();
    this.buildStartArch();
    this.smoke = this.buildSmoke();

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.85, 0.55, 0.2));
    this.composer.addPass(new OutputPass());
    this.resize();
    this.ready = this.loadCars();
  }

  /** ¿El jugador lleva el MAD A14? (Para enseñar su crédito.) */
  get playerCarIsMadA14() {
    return this.playerTemplate !== null;
  }

  private async loadCars() {
    const loader = new GLTFLoader();
    this.ktx2 = new KTX2Loader().setTranscoderPath("/basis/").detectSupport(this.renderer);
    const optimized = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(this.ktx2);
    const player = optimized
      .loadAsync("/assets/cars/mad-a14.glb")
      .then((gltf) => (this.playerTemplate = fitCar(gltf.scene, PLAYER_LENGTH)))
      .catch((e) => console.warn("Sin MAD A14, el jugador lleva el coche de Kenney:", e));
    this.templates = await Promise.all(
      MODELS.map(async (name) => {
        const gltf = await loader.loadAsync(`/assets/cars/${name}.glb`);
        gltf.scene.scale.setScalar(CAR_SCALE);
        gltf.scene.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.castShadow = false;
        });
        return gltf.scene;
      }),
    );
    await player;
  }

  private buildSky() {
    // Cielo con degradado (sombreador) y estrellas
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(1800, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {},
        vertexShader: "varying vec3 v; void main(){ v = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: `varying vec3 v; void main(){
          float h = clamp(v.y, -0.1, 1.0);
          vec3 horizon = vec3(0.36, 0.20, 0.62); vec3 mid = vec3(0.07, 0.06, 0.20); vec3 top = vec3(0.02, 0.02, 0.06);
          vec3 c = mix(horizon, mid, smoothstep(0.0, 0.18, h)); c = mix(c, top, smoothstep(0.18, 0.7, h));
          gl_FragColor = vec4(c, 1.0); }`,
      }),
    );
    this.scene.add(sky);
    const random = rng(99);
    const stars = new Float32Array(1500 * 3);
    for (let i = 0; i < 1500; i++) {
      const theta = random() * Math.PI * 2;
      const y = 0.15 + random() * 0.85;
      const r = Math.sqrt(1 - y * y);
      stars.set([Math.cos(theta) * r * 1700, y * 1700, Math.sin(theta) * r * 1700], i * 3);
    }
    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute("position", new THREE.BufferAttribute(stars, 3));
    this.scene.add(new THREE.Points(starGeometry, new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, fog: false })));
  }

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight(0x8a7dff, 0x0a0c11, 0.9));
    const moon = new THREE.DirectionalLight(0xc9d6ff, 1.4);
    moon.position.set(-300, 400, 200);
    this.scene.add(moon);
  }

  private buildGround() {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(4000, 4000),
      new THREE.MeshStandardMaterial({ color: 0x0c0e16, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.05;
    this.scene.add(ground);
    const grid = new THREE.GridHelper(4000, 200, VIOLET, VIOLET);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.07;
    grid.position.y = 0;
    this.scene.add(grid);
  }

  private ribbon(offsetA: number, offsetB: number, y: number, uRepeat: number) {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= SAMPLES; i++) {
      const p = at(i);
      positions.push(p.x + p.nx * offsetA, y, p.z + p.nz * offsetA, p.x + p.nx * offsetB, y, p.z + p.nz * offsetB);
      const v = (i / SAMPLES) * TRACK.length / uRepeat;
      uvs.push(0, v, 1, v);
      if (i < SAMPLES) {
        const k = i * 2;
        indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return geometry;
  }

  private wall(offset: number, height: number, material: THREE.Material) {
    const positions: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= SAMPLES; i++) {
      const p = at(i);
      const x = p.x + p.nx * offset;
      const z = p.z + p.nz * offset;
      positions.push(x, 0, z, x, height, z);
      if (i < SAMPLES) {
        const k = i * 2;
        indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    this.scene.add(mesh);
  }

  private buildTrack() {
    // Asfalto con líneas discontinuas dibujadas en un lienzo
    const asphalt = canvasTexture(256, 512, (g, w, h) => {
      g.fillStyle = "#15171f";
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 2500; i++) {
        g.fillStyle = `rgba(255,255,255,${Math.random() * 0.04})`;
        g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
      }
      g.fillStyle = "rgba(236,238,243,0.55)";
      g.fillRect(w / 2 - 3, 0, 6, h * 0.45);
      g.fillStyle = "rgba(236,238,243,0.25)";
      g.fillRect(14, 0, 4, h);
      g.fillRect(w - 18, 0, 4, h);
    });
    asphalt.wrapT = THREE.RepeatWrapping;
    asphalt.anisotropy = 8;
    const road = new THREE.Mesh(
      this.ribbon(ROAD_HALF_WIDTH, -ROAD_HALF_WIDTH, 0.02, 24),
      new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.75, metalness: 0.1 }),
    );
    this.scene.add(road);

    // Pianos: franjas alternas en los bordes
    const curb = canvasTexture(64, 128, (g, w, h) => {
      g.fillStyle = "#ECEEF3";
      g.fillRect(0, 0, w, h / 2);
      g.fillStyle = "#8B7BFF";
      g.fillRect(0, h / 2, w, h / 2);
    });
    curb.wrapT = THREE.RepeatWrapping;
    const curbMaterial = new THREE.MeshStandardMaterial({ map: curb, emissive: 0x2a2060, roughness: 0.6 });
    this.scene.add(new THREE.Mesh(this.ribbon(ROAD_HALF_WIDTH + 1.4, ROAD_HALF_WIDTH, 0.04, 6), curbMaterial));
    this.scene.add(new THREE.Mesh(this.ribbon(-ROAD_HALF_WIDTH, -ROAD_HALF_WIDTH - 1.4, 0.04, 6), curbMaterial));

    // Barreras con franja de neón: cian a un lado, violeta al otro
    const barrier = new THREE.MeshStandardMaterial({ color: 0x1b1f2b, roughness: 0.8, side: THREE.DoubleSide });
    this.wall(ROAD_HALF_WIDTH + 2, 1.1, barrier);
    this.wall(-ROAD_HALF_WIDTH - 2, 1.1, barrier);
    const neonA = new THREE.Mesh(this.ribbon(ROAD_HALF_WIDTH + 2.15, ROAD_HALF_WIDTH + 1.85, 1.12, 10), new THREE.MeshBasicMaterial({ color: CYAN }));
    const neonB = new THREE.Mesh(this.ribbon(-ROAD_HALF_WIDTH - 1.85, -ROAD_HALF_WIDTH - 2.15, 1.12, 10), new THREE.MeshBasicMaterial({ color: VIOLET }));
    this.scene.add(neonA, neonB);
  }

  private buildScenery() {
    // Torres con ventanas iluminadas, colocadas lejos de la pista
    const random = rng(2026);
    const windows = canvasTexture(64, 128, (g, w, h) => {
      g.fillStyle = "#0d1018";
      g.fillRect(0, 0, w, h);
      for (let y = 4; y < h; y += 8)
        for (let x = 4; x < w; x += 8) {
          const on = Math.random();
          g.fillStyle = on > 0.72 ? (on > 0.94 ? "#8B7BFF" : on > 0.86 ? "#5CC8FF" : "#ffd9a0") : "#141826";
          g.fillRect(x, y, 4, 5);
        }
    });
    const tower = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, map: windows, emissiveMap: windows, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.9 });
    const count = 220;
    const towers = new THREE.InstancedMesh(tower, material, count);
    const m = new THREE.Matrix4();
    let placed = 0;
    for (let tries = 0; placed < count && tries < 6000; tries++) {
      const x = -300 + random() * 1200;
      const z = -700 + random() * 1300;
      if (distanceToTrack(x, z) < 45) continue;
      const w = 14 + random() * 26;
      const h = 20 + random() ** 2 * 160;
      m.compose(new THREE.Vector3(x, h / 2, z), new THREE.Quaternion(), new THREE.Vector3(w, h, w * (0.7 + random() * 0.6)));
      towers.setMatrixAt(placed++, m);
    }
    towers.count = placed;
    this.scene.add(towers);

    // Farolas a lo largo del circuito (esferas que brillan con el bloom)
    const lamp = new THREE.InstancedMesh(new THREE.SphereGeometry(0.6, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }), 200);
    const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.15, 0.2, 9, 6), new THREE.MeshStandardMaterial({ color: 0x2a2f3d }), 200);
    let n = 0;
    for (let i = 0; i < SAMPLES && n < 200; i += 22) {
      const p = at(i);
      const side = (i / 22) % 2 === 0 ? 1 : -1;
      const x = p.x + p.nx * side * (ROAD_HALF_WIDTH + 4);
      const z = p.z + p.nz * side * (ROAD_HALF_WIDTH + 4);
      m.makeTranslation(x, 9, z);
      lamp.setMatrixAt(n, m);
      m.makeTranslation(x, 4.5, z);
      pole.setMatrixAt(n++, m);
    }
    lamp.count = pole.count = n;
    this.scene.add(lamp, pole);
  }

  private buildStartArch() {
    const p = at(0);
    const banner = canvasTexture(1024, 128, (g, w, h) => {
      g.fillStyle = "#0A0C11";
      g.fillRect(0, 0, w, h);
      g.font = "700 64px Inter, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillStyle = "#5CC8FF";
      g.fillText("GMS · CIRCUITO CRONOS", w / 2, h / 2 + 4);
    });
    const span = ROAD_HALF_WIDTH * 2 + 6;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span, 3, 1), [
      ...Array(4).fill(new THREE.MeshStandardMaterial({ color: 0x1b1f2b })),
      new THREE.MeshBasicMaterial({ map: banner }),
      new THREE.MeshBasicMaterial({ map: banner }),
    ]);
    const angle = Math.atan2(p.nx, p.nz);
    beam.position.set(p.x, 9, p.z);
    beam.rotation.y = angle + Math.PI / 2;
    this.scene.add(beam);
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(1.2, 10.5, 1.2), new THREE.MeshBasicMaterial({ color: side > 0 ? CYAN : VIOLET }));
      post.position.set(p.x + p.nx * side * (span / 2), 5.25, p.z + p.nz * side * (span / 2));
      this.scene.add(post);
    }
    // Línea de meta a cuadros
    const checker = canvasTexture(256, 32, (g, w, h) => {
      for (let x = 0; x < w; x += 16)
        for (let y = 0; y < h; y += 16) {
          g.fillStyle = (x + y) % 32 === 0 ? "#ECEEF3" : "#0A0C11";
          g.fillRect(x, y, 16, 16);
        }
    });
    const line = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2, 3), new THREE.MeshBasicMaterial({ map: checker }));
    line.rotation.x = -Math.PI / 2;
    line.rotation.z = angle + Math.PI / 2;
    line.position.set(p.x, 0.05, p.z);
    this.scene.add(line);
  }

  private buildSmoke() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(400 * 3), 3));
    this.smokeData = Array.from({ length: 400 }, () => ({ x: 0, y: -100, z: 0, life: 0 }));
    const sprite = canvasTexture(64, 64, (g, w) => {
      const grad = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      grad.addColorStop(0, "rgba(220,225,240,0.55)");
      grad.addColorStop(1, "rgba(220,225,240,0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, w, w);
    });
    const points = new THREE.Points(geometry, new THREE.PointsMaterial({ size: 3.5, map: sprite, transparent: true, depthWrite: false }));
    this.scene.add(points);
    return points;
  }

  private viewFor(car: Car): CarView | null {
    let view = this.views.get(car.id);
    if (view) return view;
    const template = car.id === 0 && this.playerTemplate ? this.playerTemplate : this.templates[car.model];
    if (!template) return null;
    const root = new THREE.Group();
    const model = template.clone(true);
    root.add(model);
    const wheels: THREE.Object3D[] = [];
    const front: THREE.Object3D[] = [];
    model.traverse((o) => {
      if (o.name.startsWith("wheel")) wheels.push(o);
      if (o.name.startsWith("wheel-front")) front.push(o);
    });
    // Llama del turbo y luz de neón bajo el coche
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.55, 3.2, 12), new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0.85 }));
    flame.rotation.x = -Math.PI / 2;
    flame.position.set(0, 0.8, -2.9);
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 7),
      new THREE.MeshBasicMaterial({ map: this.glowTexture, color: car.id === 0 ? CYAN : VIOLET, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.06;
    root.add(flame, glow);
    this.scene.add(root);
    view = { root, wheels, front, flame, glow };
    this.views.set(car.id, view);
    return view;
  }

  draw(race: Race, dt: number, time: number) {
    const alive = new Set(race.cars.map((c) => c.id));
    for (const [id, view] of this.views)
      if (!alive.has(id)) {
        this.scene.remove(view.root);
        this.views.delete(id);
      }

    for (const car of race.cars) {
      const view = this.viewFor(car);
      if (!view) continue;
      view.root.position.set(car.x, 0, car.z);
      view.root.rotation.y = car.heading;
      // Inclinación lateral al derrapar o girar fuerte
      const slip = Math.atan2(car.vx, car.vz) - car.heading;
      view.root.rotation.z = Math.sin(slip) * 0.25 + car.steer * Math.min(car.speed / 60, 1) * 0.05;
      for (const wheel of view.wheels) wheel.rotation.x = car.wheelSpin;
      for (const wheel of view.front) wheel.rotation.y = -car.steer * 0.45;
      view.flame.visible = car.boosting;
      view.flame.scale.set(1, 0.8 + Math.random() * 0.5, 1);
      (view.flame.material as THREE.MeshBasicMaterial).color.setHex(race.config.infinite_boost ? LIME : CYAN);
      if (car.drifting || (car.boosting && Math.random() < 0.3)) this.emitSmoke(car);
    }
    this.updateSmoke(dt);

    // Cámara de persecución con un poco de retardo, campo de visión que se abre con el turbo
    const p = race.player;
    const fx = Math.sin(p.heading);
    const fz = Math.cos(p.heading);
    const speedFactor = Math.min(p.speed / 70, 1);
    const behind = 7.5 + speedFactor * 2.5;
    const target = new THREE.Vector3(p.x - fx * behind, 3.1 + speedFactor * 0.6, p.z - fz * behind);
    const look = new THREE.Vector3(p.x + fx * 10, 1.6, p.z + fz * 10);
    const k = 1 - Math.exp(-dt * 6);
    if (this.camPos.lengthSq() === 0) this.camPos.copy(target);
    this.camPos.lerp(target, k);
    this.camLook.lerp(look, 1 - Math.exp(-dt * 10));
    if (p.wallHit > 0.2) this.shake = 0.6;
    this.shake = Math.max(0, this.shake - dt * 2);
    this.camera.position.copy(this.camPos).add(new THREE.Vector3((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake, 0));
    this.camera.lookAt(this.camLook);
    const fov = 62 + speedFactor * 8 + (p.boosting ? 10 : 0);
    this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-dt * 4));
    this.camera.updateProjectionMatrix();
    void time;
    this.composer.render();
  }

  private emitSmoke(car: Car) {
    const bx = car.x - Math.sin(car.heading) * 2;
    const bz = car.z - Math.cos(car.heading) * 2;
    for (const side of [-1, 1]) {
      const s = this.smokeData[this.smokeCursor];
      this.smokeCursor = (this.smokeCursor + 1) % this.smokeData.length;
      s.x = bx + Math.cos(car.heading) * side * 1.1;
      s.z = bz - Math.sin(car.heading) * side * 1.1;
      s.y = 0.5;
      s.life = 1;
    }
  }

  private updateSmoke(dt: number) {
    const attr = this.smoke.geometry.getAttribute("position") as THREE.BufferAttribute;
    this.smokeData.forEach((s, i) => {
      if (s.life > 0) {
        s.life -= dt * 0.9;
        s.y += dt * 1.6;
      }
      attr.setXYZ(i, s.x, s.life > 0 ? s.y : -100, s.z);
    });
    attr.needsUpdate = true;
  }

  resize() {
    const parent = this.canvas.parentElement ?? this.canvas;
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.ktx2?.dispose();
    this.renderer.dispose();
  }
}

function canvasTexture(w: number, h: number, paint: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext("2d")!, w, h);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function distanceToTrack(x: number, z: number) {
  let best = Infinity;
  for (let i = 0; i < SAMPLES; i += 6) {
    const p = at(i);
    best = Math.min(best, Math.hypot(p.x - x, p.z - z));
  }
  return best;
}

/** Centra el modelo, lo apoya en el suelo y lo escala a un largo dado (el morro ya mira a +Z, como los de Kenney). */
function fitCar(scene: THREE.Group, length: number): THREE.Group {
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const scale = length / size.z;
  const inner = new THREE.Group();
  inner.add(scene);
  scene.position.set(-center.x, -box.min.y, -center.z);
  inner.scale.setScalar(scale);
  const outer = new THREE.Group();
  outer.add(inner);
  return outer;
}
