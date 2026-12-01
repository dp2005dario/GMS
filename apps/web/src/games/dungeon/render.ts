/** Dibujo de «Cripta Cronos»: sala KayKit iluminada por antorchas, personajes animados y efectos de combate. */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

import { rng } from "../shared/rng";
import { PILLARS, type Dungeon, type Enemy, type EnemyKind } from "./sim";

const BASE = "/assets/dungeon/";
const CYAN = 0x5cc8ff;
const VIOLET = 0x8b7bff;
const LIME = 0xb7f36b;
const CORAL = 0xff7a59;
const TORCH = 0xff9a3c;

const CHARACTER_FILES: Record<EnemyKind | "hero", string> = {
  hero: "Knight",
  minion: "Skeleton_Minion",
  rogue: "Skeleton_Rogue",
  warrior: "Skeleton_Warrior",
  mage: "Skeleton_Mage",
  boss: "Skeleton_Warrior",
};
const WEAPONS: Partial<Record<EnemyKind, string>> = {
  minion: "Skeleton_Blade",
  rogue: "Skeleton_Blade",
  warrior: "Skeleton_Axe",
  mage: "Skeleton_Staff",
  boss: "Skeleton_Axe",
};
const PROPS = [
  "floor_tile_large", "floor_tile_large_rocks", "floor_tile_big_grate", "wall", "wall_arched", "wall_cracked",
  "pillar_decorated", "torch_mounted", "banner_patternA_red", "banner_shield_red", "barrel_large", "barrel_small_stack",
  "box_stacked", "crates_stacked", "chest_gold", "rubble_large", "candle_triple", "sword_shield", "keg_decorated",
  "coin_stack_large", "column", "Skeleton_Blade", "Skeleton_Axe", "Skeleton_Staff",
];

type Actor = {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: Map<string, THREE.AnimationAction>;
  current: string;
  materials: THREE.MeshStandardMaterial[];
  ring?: THREE.Mesh;
};

type Particle = { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; color: THREE.Color };
type FloatingText = { sprite: THREE.Sprite; life: number; vy: number };

export class DungeonRenderer {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(42, 1, 0.5, 200);
  private gltf = new Map<string, { scene: THREE.Object3D; animations: THREE.AnimationClip[] }>();
  private hero!: Actor;
  private enemies = new Map<number, Actor>();
  private torches: { light: THREE.PointLight; flame: THREE.Mesh; seed: number }[] = [];
  private slashes: { mesh: THREE.Mesh; life: number }[] = [];
  private shockwaves = new Map<number, THREE.Mesh>();
  private orbs = new Map<number, THREE.Mesh>();
  private telegraphs = new Map<number, THREE.Mesh>();
  private particles: Particle[] = [];
  private particlePoints!: THREE.Points;
  private texts: FloatingText[] = [];
  private shake = 0;
  private camTarget = new THREE.Vector3(0, 0, 6);
  private glow = radialTexture();
  ready: Promise<void>;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene.background = new THREE.Color(0x06070b);
    this.scene.fog = new THREE.Fog(0x06070b, 28, 60);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.7, 0.6, 0.72));
    this.composer.addPass(new OutputPass());
    this.resize();
    this.ready = this.load();
  }

  private async load() {
    const loader = new GLTFLoader();
    const files = [...new Set([...Object.values(CHARACTER_FILES), ...PROPS])];
    await Promise.all(
      files.map(async (name) => {
        const gltf = await loader.loadAsync(`${BASE}${name}.glb`);
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.castShadow = true;
            mesh.receiveShadow = true;
          }
        });
        this.gltf.set(name, { scene: gltf.scene, animations: gltf.animations });
      }),
    );
    this.buildLights();
    this.buildRoom();
    this.buildParticles();
    this.hero = this.makeActor("hero");
    // El caballero lleva espada y escudo con emblema; el resto de su arsenal se oculta
    this.hero.root.traverse((o) => {
      if (["1H_Sword_Offhand", "Rectangle_Shield", "Round_Shield", "Spike_Shield", "2H_Sword"].includes(o.name)) o.visible = false;
    });
    const heroLight = new THREE.PointLight(CYAN, 2.2, 6, 2);
    heroLight.position.set(0, 3.4, 1.2);
    this.hero.root.add(heroLight);
  }

  private prop(name: string, x: number, z: number, rotation = 0, scale = 1, y = 0) {
    const source = this.gltf.get(name);
    if (!source) return null;
    const obj = source.scene.clone(true);
    obj.position.set(x, y, z);
    obj.rotation.y = rotation;
    obj.scale.setScalar(scale);
    this.scene.add(obj);
    return obj;
  }

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight(0x4a5590, 0x140c06, 0.55));
    const moon = new THREE.DirectionalLight(0x9fb2ff, 1.1);
    moon.position.set(-12, 26, 10);
    moon.castShadow = true;
    moon.shadow.mapSize.set(2048, 2048);
    Object.assign(moon.shadow.camera, { left: -19, right: 19, top: 19, bottom: -19, near: 1, far: 70 });
    moon.shadow.bias = -0.0005;
    moon.shadow.normalBias = 0.03;
    this.scene.add(moon);
  }

  private buildRoom() {
    const random = rng(1301);
    // Suelo: baldosas de 4 m con variantes
    for (let x = -14; x <= 14; x += 4)
      for (let z = -14; z <= 14; z += 4) {
        const roll = random();
        const tile = roll < 0.14 ? "floor_tile_large_rocks" : roll < 0.18 ? "floor_tile_big_grate" : "floor_tile_large";
        this.prop(tile, x, z, Math.floor(random() * 4) * (Math.PI / 2));
      }
    // Muros norte, este y oeste (el sur queda abierto hacia la cámara)
    const wallKinds = (i: number) => (i === 3 ? "wall_arched" : random() < 0.25 ? "wall_cracked" : "wall");
    for (let i = 0; i < 8; i++) {
      const c = -14 + i * 4;
      this.prop(wallKinds(i), c, -16.5, 0);
      this.prop(random() < 0.25 ? "wall_cracked" : "wall", -16.5, c, Math.PI / 2);
      this.prop(random() < 0.25 ? "wall_cracked" : "wall", 16.5, c, -Math.PI / 2);
    }
    this.prop("pillar_decorated", -16.5, -16.5);
    this.prop("pillar_decorated", 16.5, -16.5);
    // Columnas del centro (obstáculos reales del motor)
    for (const [x, z] of PILLARS) this.prop("pillar_decorated", x, z, 0, 1.25);

    // Antorchas con luz que parpadea
    const torchSpots: [number, number, number][] = [
      [-8, -16, 0], [8, -16, 0], [0, -16, 0],
      [-16, -6, Math.PI / 2], [-16, 6, Math.PI / 2], [16, -6, -Math.PI / 2], [16, 6, -Math.PI / 2],
    ];
    torchSpots.forEach(([x, z, rot], i) => {
      const torch = this.prop("torch_mounted", x, z, rot, 1.2, 2.6);
      if (!torch) return;
      const out = new THREE.Vector3(Math.sin(rot), 0, Math.cos(rot));
      const flamePos = new THREE.Vector3(x, 3.6, z).addScaledVector(out, 0.7);
      const flame = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 12, 8),
        new THREE.MeshBasicMaterial({ color: 0xffc46b }),
      );
      flame.position.copy(flamePos);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: TORCH, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      halo.scale.setScalar(2.6);
      flame.add(halo);
      this.scene.add(flame);
      const light = new THREE.PointLight(TORCH, 38, 18, 1.7);
      light.position.copy(flamePos).addScaledVector(out, 0.4);
      this.scene.add(light);
      this.torches.push({ light, flame, seed: i * 13.37 });
    });

    // Estandartes, botín y decorado junto a los muros
    for (const x of [-12, -4, 4, 12]) this.prop(x === -4 || x === 4 ? "banner_shield_red" : "banner_patternA_red", x, -16, 0);
    this.prop("banner_patternA_red", -16, 0, Math.PI / 2);
    this.prop("banner_patternA_red", 16, 0, -Math.PI / 2);
    this.prop("sword_shield", 0, -15.9, 0, 1.1, 2.2);
    this.prop("chest_gold", 10.5, -13, -0.5, 1.2);
    this.prop("coin_stack_large", 12.6, -12, 0.4);
    this.prop("coin_stack_large", 8.6, -13.6, 1.1, 0.8);
    this.prop("barrel_large", -13.6, -13.4, 0.3);
    this.prop("barrel_small_stack", -11, -14, 0);
    this.prop("box_stacked", 13.8, 10, 0.2, 0.9);
    this.prop("crates_stacked", -13.8, 10.5, -0.4);
    this.prop("keg_decorated", -14, 2.5, Math.PI / 2, 0.9);
    this.prop("rubble_large", 13.5, 1, -Math.PI / 2, 0.7);
    for (const [x, z] of PILLARS) this.prop("candle_triple", x + 1.4, z + 1.4, random() * 6);
    this.prop("column", -9, 14, 0, 1.4);
    this.prop("column", 9, 14, 0, 1.4);
  }

  private buildParticles() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(600 * 3), 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(600 * 3), 3));
    this.particlePoints = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({ size: 0.28, map: this.glow, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.particlePoints.frustumCulled = false;
    this.scene.add(this.particlePoints);
  }

  private makeActor(kind: EnemyKind | "hero"): Actor {
    const source = this.gltf.get(CHARACTER_FILES[kind])!;
    const root = cloneSkinned(source.scene);
    const materials: THREE.MeshStandardMaterial[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        // Material propio por personaje para poder hacerle destellar al recibir golpes
        const material = (mesh.material as THREE.MeshStandardMaterial).clone();
        if (o.name.includes("Eyes")) {
          material.emissive = new THREE.Color(kind === "boss" ? CORAL : VIOLET);
          material.emissiveIntensity = 4;
        }
        mesh.material = material;
        materials.push(material);
        mesh.castShadow = true;
      }
    });
    const weapon = kind !== "hero" ? WEAPONS[kind] : undefined;
    if (weapon) {
      const slot = root.getObjectByName("handslot.r");
      const item = this.gltf.get(weapon)?.scene.clone(true);
      if (slot && item) slot.add(item);
    }
    if (kind === "boss") root.scale.setScalar(2.3);
    const mixer = new THREE.AnimationMixer(root);
    const actions = new Map<string, THREE.AnimationAction>();
    for (const clip of source.animations) actions.set(clip.name, mixer.clipAction(clip));
    this.scene.add(root);
    return { root, mixer, actions, current: "", materials };
  }

  private play(actor: Actor, name: string, options: { once?: boolean; duration?: number; fade?: number } = {}) {
    if (actor.current === name) return;
    const next = actor.actions.get(name);
    if (!next) return;
    const prev = actor.actions.get(actor.current);
    next.reset();
    next.setLoop(options.once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = Boolean(options.once);
    next.timeScale = options.duration ? next.getClip().duration / options.duration : 1;
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.play();
    if (prev) prev.crossFadeTo(next, options.fade ?? 0.12, false);
    actor.current = name;
  }

  draw(game: Dungeon, dt: number, time: number) {
    if (!this.hero) return;
    // ---------- Héroe ----------
    const h = game.hero;
    this.hero.root.position.set(h.x, 0, h.z);
    this.hero.root.rotation.y = h.facing;
    const combo = ["1H_Melee_Attack_Chop", "1H_Melee_Attack_Slice_Diagonal", "1H_Melee_Attack_Slice_Horizontal"];
    if (h.state === "attack") this.play(this.hero, combo[h.combo], { once: true, duration: h.combo === 2 ? 0.6 : 0.42, fade: 0.05 });
    else if (h.state === "dodge") this.play(this.hero, "Dodge_Forward", { once: true, duration: 0.45, fade: 0.05 });
    else if (h.state === "hit") this.play(this.hero, "Hit_A", { once: true, duration: 0.3 });
    else if (h.state === "dead") this.play(this.hero, "Death_A", { once: true });
    else if (h.state === "run") this.play(this.hero, "Running_A");
    else this.play(this.hero, game.wave > 0 && game.enemies.length === 0 && game.waveBreak < 2.5 ? "Cheer" : "Idle");
    const blink = h.invuln > 0 && h.state !== "dodge" && Math.floor(time * 20) % 2 === 0;
    this.hero.root.visible = !blink;
    this.hero.mixer.update(game.hitStop > 0 ? 0 : dt);

    // ---------- Enemigos ----------
    const alive = new Set<number>();
    for (const e of game.enemies) {
      alive.add(e.id);
      let actor = this.enemies.get(e.id);
      if (!actor) {
        actor = this.makeActor(e.kind);
        actor.ring = this.spawnRing(e);
        this.enemies.set(e.id, actor);
      }
      this.updateEnemy(actor, e, dt, game.hitStop > 0);
    }
    for (const [id, actor] of this.enemies)
      if (!alive.has(id)) {
        this.scene.remove(actor.root);
        if (actor.ring) this.scene.remove(actor.ring);
        this.enemies.delete(id);
      }

    // ---------- Efectos ----------
    for (const ev of game.events) {
      if (ev.startsWith("swing")) this.slash(h.x, h.z, h.facing, ev === "swing2");
      if (ev === "heavy-hit") this.shake = Math.max(this.shake, 0.45);
      if (ev === "hit") this.shake = Math.max(this.shake, 0.18);
      if (ev === "slam") this.shake = 0.8;
      if (ev === "hurt") this.shake = Math.max(this.shake, 0.3);
    }
    for (const hit of game.hits) {
      this.burst(hit.x, 1.2, hit.z, hit.onHero ? CORAL : hit.crit ? LIME : 0xfff2d6, hit.crit ? 26 : 14);
      this.floatingText(hit.x, hit.z, String(hit.amount), hit.onHero ? "#FF7A59" : hit.crit ? "#B7F36B" : "#ECEEF3", hit.crit ? 1.4 : 1);
    }
    this.updateSlashes(dt);
    this.updateShockwaves(game);
    this.updateOrbs(game, time);
    this.updateTelegraphs(game);
    this.updateParticles(dt);
    this.updateTexts(dt);

    // Antorchas: parpadeo con dos ondas desfasadas
    for (const t of this.torches) {
      const flicker = 0.82 + Math.sin(time * 11 + t.seed) * 0.08 + Math.sin(time * 23.7 + t.seed * 2) * 0.06;
      t.light.intensity = 38 * flicker;
      t.flame.scale.setScalar(0.9 + flicker * 0.25);
    }

    // ---------- Cámara: picado tipo ARPG que sigue al héroe ----------
    this.camTarget.lerp(new THREE.Vector3(h.x * 0.85, 0, h.z * 0.85 + 0.5), 1 - Math.exp(-dt * 5));
    const boss = game.boss;
    const zoom = boss ? 1.12 : 1;
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const jitter = () => (Math.random() - 0.5) * this.shake * 0.6;
    this.camera.position.set(this.camTarget.x + jitter(), 17 * zoom + jitter(), this.camTarget.z + 12.5 * zoom);
    this.camera.lookAt(this.camTarget.x, 0.6, this.camTarget.z - 0.8);
    this.composer.render();
  }

  private updateEnemy(actor: Actor, e: Enemy, dt: number, frozen: boolean) {
    actor.root.position.set(e.x, 0, e.z);
    actor.root.rotation.y = e.facing;
    const attackAnim = { slash: "1H_Melee_Attack_Chop", slam: "2H_Melee_Attack_Chop", spin: "2H_Melee_Attack_Spin", cast: "Spellcast_Shoot" }[e.attack];
    switch (e.state) {
      case "spawn":
        this.play(actor, e.kind === "boss" ? "Taunt" : "Spawn_Ground_Skeletons", { once: true, duration: e.kind === "boss" ? 2.2 : 1.2, fade: 0 });
        break;
      case "chase":
        this.play(actor, e.kind === "rogue" ? "Running_C" : "Walking_D_Skeletons");
        break;
      case "windup":
        this.play(actor, attackAnim, { once: true, duration: e.attack === "spin" ? 2.2 : e.kind === "boss" ? 1.25 : 0.85, fade: 0.08 });
        break;
      case "recover":
        if (e.attack !== "spin" || actor.current !== attackAnim) this.play(actor, "Idle_Combat");
        break;
      case "hit":
        this.play(actor, "Hit_A", { once: true, duration: 0.32, fade: 0.04 });
        break;
      case "dead":
        this.play(actor, "Death_C_Skeletons", { once: true, fade: 0.05 });
        if (e.t > 1.6) actor.root.position.y = -(e.t - 1.6) * 1.2; // se hunde en el suelo
        if (e.t < 0.05) this.burst(e.x, 1, e.z, 0xd9d4c7, e.kind === "boss" ? 80 : 24);
        break;
    }
    const flash = e.flash > 0 ? 2.5 : 0;
    for (const m of actor.materials) {
      if (m.name.includes("Eyes") || m.emissiveIntensity === 4) continue;
      m.emissive.setRGB(flash, flash, flash);
    }
    if (actor.ring) {
      actor.ring.visible = e.state === "spawn";
      actor.ring.position.set(e.x, 0.06, e.z);
      actor.ring.rotation.z += dt * 2;
    }
    actor.mixer.update(frozen ? 0 : dt);
  }

  private spawnRing(e: Enemy) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.7, 1.15 * (e.kind === "boss" ? 2.4 : 1), 48),
      new THREE.MeshBasicMaterial({ color: e.kind === "boss" ? CORAL : VIOLET, transparent: true, opacity: 0.8, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    this.scene.add(ring);
    return ring;
  }

  private slash(x: number, z: number, facing: number, heavy: boolean) {
    const arc = heavy ? 2.6 : 1.9;
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(1.1, heavy ? 3.1 : 2.6, 40, 1, -arc / 2, arc),
      new THREE.MeshBasicMaterial({ color: heavy ? LIME : CYAN, transparent: true, opacity: 0.9, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = facing - Math.PI / 2;
    mesh.position.set(x, 1.1, z);
    this.scene.add(mesh);
    this.slashes.push({ mesh, life: 0.2 });
  }

  private updateSlashes(dt: number) {
    for (const s of this.slashes) {
      s.life -= dt;
      (s.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, s.life / 0.2) * 0.9;
      s.mesh.scale.setScalar(1 + (0.2 - s.life) * 0.8);
      if (s.life <= 0) this.scene.remove(s.mesh);
    }
    this.slashes = this.slashes.filter((s) => s.life > 0);
  }

  private updateShockwaves(game: Dungeon) {
    const live = new Set(game.waves.map((w) => w.id));
    for (const w of game.waves) {
      let mesh = this.shockwaves.get(w.id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          new THREE.RingGeometry(0.85, 1, 64),
          new THREE.MeshBasicMaterial({ color: CORAL, transparent: true, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
        );
        mesh.rotation.x = -Math.PI / 2;
        this.scene.add(mesh);
        this.shockwaves.set(w.id, mesh);
        this.burst(w.x, 0.3, w.z, CORAL, 40);
      }
      mesh.position.set(w.x, 0.1, w.z);
      mesh.scale.setScalar(w.r);
      (mesh.material as THREE.MeshBasicMaterial).opacity = 1 - w.r / 9;
    }
    for (const [id, mesh] of this.shockwaves)
      if (!live.has(id)) {
        this.scene.remove(mesh);
        this.shockwaves.delete(id);
      }
  }

  private updateOrbs(game: Dungeon, time: number) {
    const live = new Set(game.orbs.map((o) => o.id));
    for (const o of game.orbs) {
      let mesh = this.orbs.get(o.id);
      if (!mesh) {
        mesh = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 12), new THREE.MeshBasicMaterial({ color: 0xd8d0ff }));
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: VIOLET, blending: THREE.AdditiveBlending, depthWrite: false }));
        halo.scale.setScalar(2.2);
        mesh.add(halo);
        this.scene.add(mesh);
        this.orbs.set(o.id, mesh);
      }
      mesh.position.set(o.x, 1.4 + Math.sin(time * 12) * 0.08, o.z);
      if (Math.random() < 0.5) this.particles.push(particle(o.x, 1.4, o.z, 0.6, VIOLET));
    }
    for (const [id, mesh] of this.orbs)
      if (!live.has(id)) {
        this.burst(mesh.position.x, mesh.position.y, mesh.position.z, VIOLET, 16);
        this.scene.remove(mesh);
        this.orbs.delete(id);
      }
  }

  /** Aviso en el suelo antes del golpe del jefe: legible y justo para el jugador. */
  private updateTelegraphs(game: Dungeon) {
    const warning = game.enemies.filter((e) => e.kind === "boss" && e.state === "windup");
    const live = new Set(warning.map((e) => e.id));
    for (const e of warning) {
      let mesh = this.telegraphs.get(e.id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          new THREE.CircleGeometry(1, 48),
          new THREE.MeshBasicMaterial({ color: CORAL, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }),
        );
        mesh.rotation.x = -Math.PI / 2;
        this.scene.add(mesh);
        this.telegraphs.set(e.id, mesh);
      }
      const radius = e.attack === "spin" ? 3.6 : 4.2;
      const grow = Math.min(e.t / 0.95, 1);
      const cx = e.attack === "spin" ? e.x : e.x + Math.sin(e.facing) * 2;
      const cz = e.attack === "spin" ? e.z : e.z + Math.cos(e.facing) * 2;
      mesh.position.set(cx, 0.08, cz);
      mesh.scale.setScalar(radius * grow);
      (mesh.material as THREE.MeshBasicMaterial).opacity = 0.15 + grow * 0.2;
    }
    for (const [id, mesh] of this.telegraphs)
      if (!live.has(id)) {
        this.scene.remove(mesh);
        this.telegraphs.delete(id);
      }
  }

  private burst(x: number, y: number, z: number, color: number, count: number) {
    for (let i = 0; i < count; i++) this.particles.push(particle(x, y, z, 6, color));
  }

  private updateParticles(dt: number) {
    const pos = this.particlePoints.geometry.getAttribute("position") as THREE.BufferAttribute;
    const col = this.particlePoints.geometry.getAttribute("color") as THREE.BufferAttribute;
    this.particles = this.particles.filter((p) => (p.life -= dt) > 0).slice(-600);
    for (let i = 0; i < 600; i++) {
      const p = this.particles[i];
      if (!p) {
        pos.setXYZ(i, 0, -50, 0);
        continue;
      }
      p.vy -= 9 * dt;
      p.x += p.vx * dt;
      p.y = Math.max(0.05, p.y + p.vy * dt);
      p.z += p.vz * dt;
      pos.setXYZ(i, p.x, p.y, p.z);
      const fade = Math.min(1, p.life * 2);
      col.setXYZ(i, p.color.r * fade, p.color.g * fade, p.color.b * fade);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  private floatingText(x: number, z: number, text: string, color: string, scale: number) {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 64;
    const g = canvas.getContext("2d")!;
    g.font = "800 44px Inter, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineWidth = 7;
    g.strokeStyle = "rgba(6,7,11,0.85)";
    g.strokeText(text, 64, 34);
    g.fillStyle = color;
    g.fillText(text, 64, 34);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
    sprite.scale.set(1.6 * scale, 0.8 * scale, 1);
    sprite.position.set(x + (Math.random() - 0.5) * 0.6, 2.6, z);
    sprite.renderOrder = 10;
    this.scene.add(sprite);
    this.texts.push({ sprite, life: 0.9, vy: 2.4 });
  }

  private updateTexts(dt: number) {
    for (const t of this.texts) {
      t.life -= dt;
      t.sprite.position.y += t.vy * dt;
      t.vy *= 0.92;
      (t.sprite.material as THREE.SpriteMaterial).opacity = Math.min(1, t.life * 2.5);
      if (t.life <= 0) {
        this.scene.remove(t.sprite);
        (t.sprite.material as THREE.SpriteMaterial).map?.dispose();
      }
    }
    this.texts = this.texts.filter((t) => t.life > 0);
  }

  /** Posición en pantalla de un punto del mundo (para la barra de vida del jefe, etc.). */
  project(x: number, y: number, z: number) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (v.x + 1) / 2, y: (1 - v.y) / 2 };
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
    this.renderer.dispose();
  }
}

function particle(x: number, y: number, z: number, speed: number, color: number): Particle {
  const a = Math.random() * Math.PI * 2;
  const s = Math.random() * speed;
  return { x, y, z, vx: Math.cos(a) * s, vy: 1 + Math.random() * speed * 0.8, vz: Math.sin(a) * s, life: 0.4 + Math.random() * 0.5, color: new THREE.Color(color) };
}

function radialTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.35, "rgba(255,255,255,0.45)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
