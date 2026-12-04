// Motor de escenas 3D de GMS (fase 6): la base común de las pantallas 3D (edificio, museo, ciudad, mapa…).
// Se carga en diferido con cada pantalla: la portada y las pantallas 2D no descargan Three.js.
//
// - Cámara en perspectiva con órbita limitada y vuelos suaves (`flyTo`).
// - Posprocesado ligero: bloom para los neones.
// - Pausa sola cuando la escena no se ve (otra pestaña o fuera de la pantalla) y cuando nada se mueve.
// - `prefers-reduced-motion`: sin animaciones automáticas y los vuelos son saltos.
// - Presupuesto de rendimiento: si los fotogramas tardan, baja la resolución y quita el bloom.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

import { prefersReducedMotion } from "./support";

export type EngineOptions = {
  background?: number;
  fov?: number;
  position: [number, number, number];
  target: [number, number, number];
  /** Límites de la órbita */
  minDistance?: number;
  maxDistance?: number;
  maxPolarAngle?: number;
  bloom?: { strength: number; radius: number; threshold: number };
  /** Giro lento de la cámara mientras nadie toca nada (no con movimiento reducido) */
  autoRotate?: number;
};

export type Engine = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  reducedMotion: boolean;
  /** Se llama en cada fotograma con el tiempo en segundos y el paso; devuelve true si aún se está animando algo */
  onFrame: (fn: (t: number, dt: number) => boolean | void) => () => void;
  flyTo: (position: THREE.Vector3Like, target: THREE.Vector3Like, ms?: number) => void;
  /** Pide un fotograma (tras cambiar algo de la escena) */
  invalidate: () => void;
  /** Objeto 3D bajo el puntero (para elegir plantas, personas…) */
  pick: (clientX: number, clientY: number, objects: THREE.Object3D[]) => THREE.Intersection | null;
  quality: () => "alta" | "ligera";
  dispose: () => void;
};

const ease = (x: number) => 1 - Math.pow(1 - x, 3);

export function createEngine(container: HTMLElement, opts: EngineOptions): Engine {
  const reducedMotion = prefersReducedMotion();
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  let pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.domElement.style.display = "block";
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  if (opts.background !== undefined) scene.background = new THREE.Color(opts.background);
  const camera = new THREE.PerspectiveCamera(opts.fov ?? 35, 1, 0.1, 400);
  camera.position.set(...opts.position);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...opts.target);
  controls.enableDamping = !reducedMotion;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.minDistance = opts.minDistance ?? 10;
  controls.maxDistance = opts.maxDistance ?? 80;
  controls.maxPolarAngle = opts.maxPolarAngle ?? Math.PI * 0.48;
  controls.autoRotate = Boolean(opts.autoRotate) && !reducedMotion;
  controls.autoRotateSpeed = opts.autoRotate ?? 0;
  controls.update();

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloomOpts = opts.bloom ?? { strength: 0.7, radius: 0.5, threshold: 0.6 };
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), bloomOpts.strength, bloomOpts.radius, bloomOpts.threshold);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  let useBloom = true;

  const resize = () => {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    composer.setPixelRatio(pixelRatio);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    invalidate();
  };

  const frameFns = new Set<(t: number, dt: number) => boolean | void>();
  let raf = 0;
  let visible = true;
  let dirty = true;
  let lastTime = performance.now();
  let flight: { from: [THREE.Vector3, THREE.Vector3]; to: [THREE.Vector3, THREE.Vector3]; start: number; ms: number } | null =
    null;
  // Presupuesto: media móvil de lo que tarda un fotograma
  let slowFrames = 0;
  let measured = 0;
  let verySlow = 0;
  let wasAnimating = false;

  function invalidate() {
    dirty = true;
    if (!raf && visible) raf = requestAnimationFrame(loop);
  }

  function loop(now: number) {
    raf = 0;
    if (!visible) return;
    const gap = now - lastTime;
    const dt = Math.min(0.1, gap / 1000);
    lastTime = now;
    // Entre dos fotogramas seguidos de una animación, el hueco es lo que de verdad cuesta dibujar (la GPU va aparte)
    if (wasAnimating && gap > 250) verySlow += 1;
    let animating = false;
    if (flight) {
      const k = Math.min(1, (now - flight.start) / flight.ms);
      const e = ease(k);
      camera.position.lerpVectors(flight.from[0], flight.to[0], e);
      controls.target.lerpVectors(flight.from[1], flight.to[1], e);
      if (k >= 1) flight = null;
      else animating = true;
    }
    if (controls.update()) animating = true;
    if (controls.autoRotate) animating = true;
    for (const fn of frameFns) if (fn(now / 1000, dt)) animating = true;
    if (animating || dirty) {
      const start = performance.now();
      if (useBloom) composer.render();
      else renderer.render(scene, camera);
      budget(performance.now() - start, dt);
      dirty = false;
    }
    wasAnimating = animating;
    if (animating) raf = requestAnimationFrame(loop);
  }

  /** Si 40 fotogramas seguidos pasan de 22 ms (en tiempo real o de render), modo ligero: menos píxeles y sin bloom. */
  function budget(renderMs: number, dt: number) {
    // Fotogramas de más de 120 ms (WebGL por software): fuera el giro automático, que no deja de pedir fotogramas
    if (renderMs > 120) verySlow += 1;
    if (verySlow >= 3 && controls.autoRotate) {
      controls.autoRotate = false;
      opts.autoRotate = 0;
      slowFrames = 41;
    }
    if (!useBloom && pixelRatio <= 1) return;
    measured += 1;
    if (renderMs > 22 || (measured > 5 && dt > 0.045)) slowFrames += 1;
    else slowFrames = Math.max(0, slowFrames - 1);
    if (slowFrames > 40 || verySlow >= 3) {
      useBloom = false;
      pixelRatio = 1;
      renderer.setPixelRatio(1);
      resize();
      slowFrames = 0;
    }
  }

  const observer = new ResizeObserver(resize);
  observer.observe(container);
  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting && document.visibilityState === "visible";
    if (visible) {
      wasAnimating = false;
      lastTime = performance.now();
      invalidate();
    }
  });
  io.observe(container);
  const onVisibility = () => {
    visible = document.visibilityState === "visible";
    if (visible) {
      wasAnimating = false;
      lastTime = performance.now();
      invalidate();
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  controls.addEventListener("change", invalidate);
  // Al tocar la cámara se para el giro automático (se reanuda solo si nadie la toca en 20 s)
  let resumeTimer = 0;
  controls.addEventListener("start", () => {
    controls.autoRotate = false;
    window.clearTimeout(resumeTimer);
    if (opts.autoRotate && !reducedMotion) {
      resumeTimer = window.setTimeout(() => {
        controls.autoRotate = true;
        invalidate();
      }, 20_000);
    }
  });

  const raycaster = new THREE.Raycaster();
  resize();

  return {
    scene,
    camera,
    renderer,
    controls,
    reducedMotion,
    onFrame(fn) {
      frameFns.add(fn);
      invalidate();
      return () => frameFns.delete(fn);
    },
    flyTo(position, target, ms = 900) {
      const to: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3().copy(position), new THREE.Vector3().copy(target)];
      if (reducedMotion) {
        camera.position.copy(to[0]);
        controls.target.copy(to[1]);
        invalidate();
        return;
      }
      flight = { from: [camera.position.clone(), controls.target.clone()], to, start: performance.now(), ms };
      invalidate();
    },
    invalidate,
    pick(clientX, clientY, objects) {
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      return raycaster.intersectObjects(objects, true)[0] ?? null;
    },
    quality: () => (useBloom ? "alta" : "ligera"),
    dispose() {
      cancelAnimationFrame(raf);
      window.clearTimeout(resumeTimer);
      observer.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      controls.dispose();
      scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
        for (const m of mats) {
          for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
          m.dispose();
        }
      });
      composer.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

/** Textura de un texto o dibujo en un canvas (carteles, etiquetas de planta, retratos redondos). */
export function canvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  draw(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
