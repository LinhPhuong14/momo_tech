import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Mood } from '@app/shared';
import { buildVi, ViAnimator, type Activity, type ViRig } from './model';

/**
 * Một WebGLRenderer dùng chung cho mọi con Ví trên trang (tránh giới hạn số WebGL context của trình duyệt).
 * Mỗi con có scene và camera riêng, vẽ vào vùng góc dưới trái của canvas chung rồi chép sang canvas 2D của nó.
 * Chỉ vẽ con đang hiện trên màn hình; tab ẩn thì dừng vòng lặp.
 */

export interface ViState {
  mood: Mood;
  activity: Activity;
}

interface Instance {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  rig: ViRig;
  anim: ViAnimator;
  state: ViState;
  visible: boolean;
  dirty: boolean;
}

/** Tỉ lệ canvas so với chỗ của Ví; camera lùi xa tương ứng để Ví giữ đúng cỡ. */
export const PAD = 1.6;

let renderer: THREE.WebGLRenderer | null = null;
let envTex: THREE.Texture | null = null;
const instances = new Set<Instance>();
let raf = 0;
let last = 0;
const pointer = { x: 0, y: 0, at: 0 };
let io: IntersectionObserver | null = null;
const byCanvas = new WeakMap<Element, Instance>();
const reduce = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

function ensureRenderer() {
  if (renderer) return renderer;
  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  const pmrem = new THREE.PMREMGenerator(renderer);
  envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  window.addEventListener('pointermove', (e) => {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -((e.clientY / window.innerHeight) * 2 - 1);
    pointer.at = performance.now();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) kick();
  });
  io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const inst = byCanvas.get(e.target);
      if (inst) inst.visible = e.isIntersecting;
    }
    kick();
  });
  return renderer;
}

function makeScene(): { scene: THREE.Scene; camera: THREE.PerspectiveCamera } {
  const scene = new THREE.Scene();
  scene.environment = envTex;
  // tô kiểu hoạt hình: một đèn chính rõ hướng tạo mảng sáng tối, đèn phụ yếu để vùng tối không bị đen
  const key = new THREE.DirectionalLight('#fff6fa', 2.9);
  key.position.set(-4.2, 5.2, 2.4);
  const rim = new THREE.DirectionalLight('#ffd6ea', 0.9);
  rim.position.set(3, 2, -3);
  const fill = new THREE.HemisphereLight('#ffffff', '#f0bcd6', 0.35);
  scene.add(key, rim, fill);
  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
  camera.position.set(0, 0.3, 7.3 * PAD);
  camera.lookAt(0, 0.1, 0);
  return { scene, camera };
}

export function mountVi(canvas: HTMLCanvasElement, state: ViState): { update: (s: ViState) => void; destroy: () => void } {
  ensureRenderer();
  const { scene, camera } = makeScene();
  const rig = buildVi();
  scene.add(rig.root);
  const inst: Instance = {
    canvas,
    ctx: canvas.getContext('2d')!,
    scene,
    camera,
    rig,
    anim: new ViAnimator(rig),
    state,
    visible: true,
    dirty: true,
  };
  instances.add(inst);
  byCanvas.set(canvas, inst);
  io?.observe(canvas);
  kick();
  return {
    update: (s) => {
      inst.state = s;
      inst.dirty = true;
      kick();
    },
    destroy: () => {
      io?.unobserve(canvas);
      instances.delete(inst);
      rig.dispose();
    },
  };
}

function kick() {
  if (!raf && instances.size) {
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
}

function frame(now: number) {
  raf = 0;
  if (!renderer || document.hidden) return;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const still = reduce();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  // con trỏ đứng yên lâu thì Ví nhìn về phía trước
  const idle = now - pointer.at > 2500;
  let any = false;
  for (const inst of instances) {
    if (!inst.visible) continue;
    if (still && !inst.dirty) continue;
    const rect = inst.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (inst.canvas.width !== w || inst.canvas.height !== h) {
      inst.canvas.width = w;
      inst.canvas.height = h;
    }
    const size = renderer.getSize(new THREE.Vector2());
    if (size.x < w || size.y < h) renderer.setSize(Math.max(size.x, w), Math.max(size.y, h), false);
    const cx = (rect.left + rect.width / 2) / window.innerWidth;
    const cy = (rect.top + rect.height / 2) / window.innerHeight;
    const look = idle ? { x: 0, y: 0 } : { x: clamp((pointer.x - (cx * 2 - 1)) * 0.8), y: clamp((pointer.y + (cy * 2 - 1)) * 0.8) };
    const lvl = inst.state.activity === 'speaking' ? Number(getComputedStyle(inst.canvas).getPropertyValue('--lvl')) || 0.5 : 0;
    inst.anim.update(still ? 1 : dt, inst.state.mood, inst.state.activity, look, lvl, still);
    inst.camera.aspect = w / h;
    inst.camera.updateProjectionMatrix();
    const full = renderer.getSize(new THREE.Vector2());
    renderer.setViewport(0, 0, w, h);
    renderer.setScissor(0, 0, w, h);
    renderer.setScissorTest(true);
    renderer.clear();
    renderer.render(inst.scene, inst.camera);
    inst.ctx.clearRect(0, 0, w, h);
    inst.ctx.drawImage(renderer.domElement, 0, full.y - h, w, h, 0, 0, w, h);
    inst.dirty = false;
    any = true;
  }
  // giảm chuyển động: chỉ vẽ lại khi trạng thái đổi; không con nào hiện thì dừng, IntersectionObserver sẽ gọi lại
  if (any && !still) raf = requestAnimationFrame(frame);
}

const clamp = (v: number) => Math.max(-1, Math.min(1, v));
