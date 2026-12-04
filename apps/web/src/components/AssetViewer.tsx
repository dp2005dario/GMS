// Visor 3D del museo (Three.js). Se carga aparte (lazy): quien no abre un asset no descarga el motor.
// Lee los GLB tal como los deja el motor de assets: geometría comprimida con meshopt y texturas KTX2 (Basis),
// así que necesita sus decodificadores; el de Basis se sirve en /basis/ (ver vite.config.ts).

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";

import type { Anchor } from "../assets";
import { fetchModel } from "../assetsApi";
import type { Platform } from "../platforms";

export type ViewerHandle = {
  /** Ángulo de cámara (y fotograma de la animación) para anclar un comentario. */
  anchor: () => Anchor | null;
  /** Vuelve a un ángulo guardado. */
  lookFrom: (anchor: Anchor) => void;
};
export type ViewerInfo = { triangles: number; animations: string[] };

type Props = {
  studioId: string;
  slug: string;
  version: number;
  platform: Platform | null;
  lod: number;
  wireframe: boolean;
  animation: string | null;
  /** Si hay animación, congelarla en este instante (al mirar un comentario anclado a un fotograma). */
  frozenAt?: number | null;
  onInfo?: (info: ViewerInfo) => void;
  ref?: Ref<ViewerHandle>;
};

const BACKGROUND = new THREE.Color("#0f121a");

type Stage = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  loader: GLTFLoader;
  ktx2: KTX2Loader;
  model: THREE.Object3D | null;
  clips: THREE.AnimationClip[];
  mixer: THREE.AnimationMixer | null;
  action: THREE.AnimationAction | null;
  grid: THREE.GridHelper;
  shadow: THREE.Mesh;
};

export default function AssetViewer({ studioId, slug, version, platform, lod, wireframe, animation, frozenAt, onInfo, ref }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const [state, setState] = useState<{ loading: boolean; error: string | null }>({ loading: true, error: null });
  const settings = useRef({ wireframe, animation, frozenAt });
  settings.current = { wireframe, animation, frozenAt };

  // Escena, una vez por visor
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = BACKGROUND;
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    const sun = new THREE.DirectionalLight("#ffffff", 1.6);
    sun.position.set(3, 6, 4);
    scene.add(sun, new THREE.HemisphereLight("#cfd8ff", "#1a1d28", 0.6));

    const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    const grid = new THREE.GridHelper(10, 20, "#2a3042", "#1b2030");
    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(1, 48),
      new THREE.MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.35, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    scene.add(grid, shadow);

    const ktx2 = new KTX2Loader().setTranscoderPath("/basis/").detectSupport(renderer);
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2);
    stage.current = { renderer, scene, camera, controls, loader, ktx2, model: null, clips: [], mixer: null, action: null, grid, shadow };

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();

    const clock = new THREE.Clock();
    let frame = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      const dt = clock.getDelta();
      const s = stage.current!;
      if (s.mixer && settings.current.frozenAt == null) s.mixer.update(dt);
      controls.update();
      renderer.render(scene, camera);
    };
    loop();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      ktx2.dispose();
      disposeModel(stage.current?.model ?? null);
      renderer.dispose();
      el.removeChild(renderer.domElement);
      stage.current = null;
    };
  }, []);

  // Modelo: se vuelve a cargar al cambiar de versión, plataforma o LOD
  useEffect(() => {
    const s = stage.current;
    if (!s) return;
    const abort = new AbortController();
    setState({ loading: true, error: null });
    fetchModel(studioId, slug, { version, platform, lod }, abort.signal)
      .then((buffer) => s.loader.parseAsync(buffer, ""))
      .then((gltf) => {
        if (abort.signal.aborted) return;
        const keepCamera = s.model !== null; // al cambiar de LOD o de plataforma, la cámara no se mueve
        disposeModel(s.model);
        s.scene.remove(...(s.model ? [s.model] : []));
        s.model = gltf.scene;
        s.clips = gltf.animations;
        s.mixer = gltf.animations.length ? new THREE.AnimationMixer(gltf.scene) : null;
        s.action = null;
        s.scene.add(gltf.scene);
        applyWireframe(gltf.scene, settings.current.wireframe);
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const radius = Math.max(size.x, size.y, size.z, 0.01);
        s.grid.position.y = box.min.y;
        s.grid.scale.setScalar(Math.max(0.2, radius / 4));
        s.shadow.position.set(center.x, box.min.y + 0.001, center.z);
        s.shadow.scale.setScalar(Math.max(size.x, size.z) * 0.65);
        if (!keepCamera) {
          s.camera.near = radius / 200;
          s.camera.far = radius * 200;
          s.camera.position.copy(center).add(new THREE.Vector3(0.9, 0.55, 1.4).multiplyScalar(radius * 1.25));
          s.controls.target.copy(center);
          s.camera.updateProjectionMatrix();
        }
        playAnimation(s, settings.current.animation, settings.current.frozenAt);
        onInfo?.({ triangles: countTriangles(gltf.scene), animations: gltf.animations.map((a) => a.name) });
        setState({ loading: false, error: null });
      })
      .catch((e: Error) => {
        if (!abort.signal.aborted) setState({ loading: false, error: e.message });
      });
    return () => abort.abort();
  }, [studioId, slug, version, platform, lod]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (stage.current?.model) applyWireframe(stage.current.model, wireframe);
  }, [wireframe]);

  useEffect(() => {
    if (stage.current) playAnimation(stage.current, animation, frozenAt);
  }, [animation, frozenAt]);

  useImperativeHandle(ref, () => ({
    anchor: () => {
      const s = stage.current;
      if (!s) return null;
      const round = (v: THREE.Vector3) => v.toArray().map((n) => Math.round(n * 1000) / 1000);
      const result: Anchor = { camera: { position: round(s.camera.position), target: round(s.controls.target) }, platform, lod };
      if (s.action && settings.current.animation) {
        result.animation = settings.current.animation;
        result.time = Math.round(s.action.time * 100) / 100;
      }
      return result;
    },
    lookFrom: (anchor) => {
      const s = stage.current;
      if (!s) return;
      s.camera.position.fromArray(anchor.camera.position);
      s.controls.target.fromArray(anchor.camera.target);
      s.controls.update();
    },
  }));

  return (
    <div className="viewer" ref={host}>
      {state.loading && (
        <div className="viewer-overlay">
          <span className="spinner" /> Cargando modelo…
        </div>
      )}
      {state.error && <div className="viewer-overlay problem">{state.error}</div>}
    </div>
  );
}

function playAnimation(s: Stage, name: string | null, frozenAt?: number | null) {
  s.action?.stop();
  s.action = null;
  if (!s.mixer || !name) return;
  const clip = s.clips.find((c) => c.name === name);
  if (!clip) return;
  s.action = s.mixer.clipAction(clip).play();
  if (frozenAt != null) {
    s.action.time = Math.min(frozenAt, clip.duration);
    s.mixer.update(0);
  }
}

function applyWireframe(root: THREE.Object3D, on: boolean) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      (m as THREE.MeshStandardMaterial).wireframe = on;
    }
  });
}

function countTriangles(root: THREE.Object3D): number {
  let total = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = mesh.geometry;
    const n = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    total += (mesh as THREE.InstancedMesh).isInstancedMesh ? n * (mesh as THREE.InstancedMesh).count : n;
  });
  return Math.round(total);
}

function disposeModel(root: THREE.Object3D | null) {
  root?.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose();
      m.dispose();
    }
  });
}
