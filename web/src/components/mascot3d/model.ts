import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Mood } from '@app/shared';

/**
 * Ví 3D: chiếc ví khoá bấm sống, dựng hoàn toàn bằng code (không file model), để mọi khớp đều điều khiển được.
 * - Thân: mặt tiện (lathe) phồng như bánh bao, ép dẹt trước sau; chất liệu vinyl mềm (sheen, nhám vừa).
 * - Khoá: khung kim loại vàng vòng quanh miệng ví, hai bi khoá trên đỉnh; thẻ bạc hà cắm sau khung.
 * - Mặt kiểu Foku: lòng trắng to lồi, con ngươi lớn bóng, hai đốm sáng; mí chớp bằng co mắt.
 * - Tay, chân là khối bo có khớp (pivot) để tạo dáng theo tâm trạng; miệng có dạng cười, mếu, chữ O và miệng nói.
 * Đơn vị: thân cao ~2 (y từ -1 tới 1), mặt hướng +z.
 */

export type Activity = 'listening' | 'thinking' | 'speaking' | null;

export interface ViRig {
  root: THREE.Group;
  body: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  eyes: THREE.Group;
  eyeL: THREE.Group;
  eyeR: THREE.Group;
  pupils: THREE.Object3D[];
  happyEyes: THREE.Group;
  browL: THREE.Mesh;
  browR: THREE.Mesh;
  mouthSmile: THREE.Mesh;
  mouthFrown: THREE.Mesh;
  mouthOpen: THREE.Group;
  sweat: THREE.Mesh;
  coins: THREE.Mesh[];
  sparkles: THREE.Mesh[];
  clasp: THREE.Group;
  balls: THREE.Group[];
  opening: THREE.Mesh;
  cardPivot: THREE.Group;
  shadow: THREE.Mesh;
  dispose: () => void;
}

const COL = {
  body: '#EE5AAA',
  sheen: '#FFB8DC',
  limb: '#D94291',
  gold: '#FFC94F',
  mint: '#8FE0C5',
  white: '#FFFFFF',
  pupil: '#1C0914',
  mouth: '#5A0F33',
  tongue: '#FF7AA8',
  cheek: '#FF4F98',
  drop: '#9AD8FF',
};

const DEPTH = 0.74; // ép dẹt thân theo trục z

/** Bán kính profile thân theo y (-1..1): đáy phẳng bo, phình ở giữa, thu lại ở miệng ví. */
function bodyProfile(): THREE.Vector2[] {
  const curve = new THREE.SplineCurve([
    new THREE.Vector2(0.0, -0.98),
    new THREE.Vector2(0.5, -0.96),
    new THREE.Vector2(0.84, -0.82),
    new THREE.Vector2(1.02, -0.45),
    new THREE.Vector2(1.06, -0.02),
    new THREE.Vector2(0.96, 0.36),
    new THREE.Vector2(0.79, 0.62),
    new THREE.Vector2(0.6, 0.76),
    new THREE.Vector2(0.3, 0.82),
    new THREE.Vector2(0.0, 0.83),
  ]);
  return curve.getPoints(96);
}

const PROFILE = bodyProfile();

/** Bán kính thân (trước khi ép dẹt) ở độ cao y. */
function radiusAt(y: number): number {
  const pts = PROFILE;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if ((y >= a.y && y <= b.y) || (y <= a.y && y >= b.y)) return a.x + (b.x - a.x) * ((y - a.y) / (b.y - a.y || 1));
  }
  return 0;
}

/** Điểm trên da thân ở độ cao y và góc phương vị phi (0 = chính diện), đẩy ra ngoài `out` lần. */
function onSkin(y: number, phi: number, out = 1.012): THREE.Vector3 {
  const r = radiusAt(y) * out;
  return new THREE.Vector3(Math.sin(phi) * r, y, Math.cos(phi) * r * DEPTH);
}

/** Đường chữ U ôm mặt trước ví: hai cạnh gần thẳng đứng, đáy bo. */
function frontU(top: number, bottom: number, phiSide: number, n: number, out = 1.012): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const sv = (i / n) * 2 - 1;
    const phi = phiSide * Math.sign(sv) * Math.pow(Math.abs(sv), 0.35);
    const y = bottom + (top - bottom) * Math.pow(Math.abs(sv), 4);
    pts.push(onSkin(y, phi, out));
  }
  return pts;
}

/** Toạ độ z của mặt trước thân tại (x, y), để gắn mắt, má, miệng nằm đúng trên da. */
function frontZ(x: number, y: number): number {
  const pts = PROFILE;
  let r = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if ((y >= a.y && y <= b.y) || (y <= a.y && y >= b.y)) {
      const t = (y - a.y) / (b.y - a.y || 1);
      r = a.x + (b.x - a.x) * t;
      break;
    }
  }
  return DEPTH * Math.sqrt(Math.max(0, r * r - x * x));
}

/** Dải sáng tối kiểu phim hoạt hình: 4 nấc, chuyển mềm một chút để không bị răng cưa. */
function toonRamp(): THREE.DataTexture {
  const steps = [104, 168, 236, 255];
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((v, i) => data.set([v, v, v, 255], i * 4));
  const tex = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

interface Grad {
  /** màu theo chiều cao (toạ độ y cục bộ của mesh): đáy → giữa → đỉnh */
  bottom: string;
  mid: string;
  top: string;
  y0: number;
  y1: number;
  /** ánh hắt ấm từ dưới lên (bounce) */
  bounce?: string;
}

/**
 * Vật liệu hoạt hình kiểu game: màu chuyển theo chiều cao (gradient nghệ thuật thay cho một màu đặc), dải sáng tối
 * nhiều nấc, viền sáng ở mép (fresnel), ánh hắt ấm dưới bụng và một vệt bóng anime cứng ở phía đèn.
 */
function toon(g: Grad, ramp: THREE.Texture, rim = '#FFE0F0', rimStrength = 0.55, spec = 0.35): THREE.MeshToonMaterial {
  const m = new THREE.MeshToonMaterial({ color: '#ffffff', gradientMap: ramp });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.rimColor = { value: new THREE.Color(rim).multiplyScalar(rimStrength) };
    sh.uniforms.gBottom = { value: new THREE.Color(g.bottom) };
    sh.uniforms.gMid = { value: new THREE.Color(g.mid) };
    sh.uniforms.gTop = { value: new THREE.Color(g.top) };
    sh.uniforms.gRange = { value: new THREE.Vector2(g.y0, g.y1) };
    sh.uniforms.gBounce = { value: new THREE.Color(g.bounce ?? '#000000') };
    sh.uniforms.specAmt = { value: spec };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vGy;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGy = position.y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 rimColor, gBottom, gMid, gTop, gBounce;\nuniform vec2 gRange;\nuniform float specAmt;\nvarying float vGy;')
      .replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        `float gt = clamp((vGy - gRange.x) / (gRange.y - gRange.x), 0.0, 1.0);
         vec3 gcol = gt < 0.5 ? mix(gBottom, gMid, smoothstep(0.0, 0.5, gt)) : mix(gMid, gTop, smoothstep(0.5, 1.0, gt));
         vec4 diffuseColor = vec4( gcol * diffuse, opacity );`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
         vec3 vdir = normalize(vViewPosition);
         float rimF = pow(1.0 - clamp(dot(normal, vdir), 0.0, 1.0), 2.6);
         reflectedLight.directDiffuse += rimColor * smoothstep(0.35, 0.75, rimF);
         float up = clamp(-normal.y, 0.0, 1.0);
         reflectedLight.directDiffuse += gBounce * up * up * 0.55;
         vec3 hv = normalize(normalize(vec3(-0.55, 0.75, 0.45)) + vdir);
         float sp = smoothstep(0.955, 0.975, dot(normal, hv));
         reflectedLight.directSpecular += vec3(1.0) * sp * specAmt;`,
      );
  };
  return m;
}

/** Nét viền kiểu vẽ tay: vỏ mặt trong phình theo pháp tuyến (inverted hull). */
function outlineMat(width: number): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color: '#7A0E48', side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\ntransformed += normal * ${width.toFixed(4)};`);
  };
  return m;
}

/**
 * Tay chân liền một khối: gốc to chìm trong thân, thon dần, đầu tròn như găng (không đốt, không bóng tay riêng).
 * Trục dọc -y từ pivot; `len` là độ dài phần lộ ra.
 */
function noodle(len: number, r0: number, r1: number): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  const tipY = -len;
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * (Math.PI / 2);
    pts.push(new THREE.Vector2(Math.sin(a) * r1, tipY - Math.cos(a) * r1));
  }
  for (let i = 1; i <= 12; i++) {
    const t = i / 12;
    const y = tipY + (0.12 - tipY) * t;
    const ease = t * t * (3 - 2 * t);
    pts.push(new THREE.Vector2(r1 + (r0 - r1) * ease, y));
  }
  pts.push(new THREE.Vector2(0, 0.14));
  const g = new THREE.LatheGeometry(pts, 32);
  g.computeVertexNormals();
  return g;
}

export function buildVi(): ViRig {
  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(x: T) => (disposables.push(x), x);

  const ramp = track(toonRamp());
  // Gradient: hồng phấn ở đỉnh → magenta MoMo → mận ở đáy, ánh hắt cam đào dưới bụng
  const skin = track(toon({ top: '#FF9CD2', mid: '#EE4AA2', bottom: '#B0136E', y0: -0.95, y1: 0.85, bounce: '#FF9A7A' }, ramp));
  // tay chân tông mận đậm hơn thân để tách khỏi thân khi đưa ra trước
  const limbMat = track(toon({ top: '#D93590', mid: '#BE1D7B', bottom: '#93105E', y0: -0.65, y1: 0.12, bounce: '#FF8F7A' }, ramp, '#FFD0EA', 0.75));
  const gold = track(toon({ top: '#FFF0A8', mid: '#FFC94F', bottom: '#E08A12', y0: 0.6, y1: 1.0 }, ramp, '#FFF6D6', 0.6, 0.9));
  const goldBall = track(toon({ top: '#FFF3B8', mid: '#FFCB55', bottom: '#E89A1E', y0: -0.11, y1: 0.11 }, ramp, '#FFF6D6', 0.6, 0.9));
  const goldCoin = track(toon({ top: '#FFF0A8', mid: '#FFC94F', bottom: '#E08A12', y0: -0.13, y1: 0.13 }, ramp, '#FFF6D6', 0.6, 0.9));
  const mint = track(toon({ top: '#D6FAEC', mid: '#8FE0C5', bottom: '#4DB894', y0: -0.2, y1: 0.2 }, ramp, '#F0FFF9', 0.5, 0.5));
  const line = track(outlineMat(0.022));
  const lineThin = track(outlineMat(0.014));
  const lineLimb = track(outlineMat(0.032));
  /** Thêm nét viền cho một mesh (dùng chung geometry). */
  const inked = (mesh: THREE.Mesh, thin: boolean | 'limb' = false) => {
    const o = new THREE.Mesh(mesh.geometry, thin === 'limb' ? lineLimb : thin ? lineThin : line);
    o.position.copy(mesh.position);
    o.rotation.copy(mesh.rotation);
    o.scale.copy(mesh.scale);
    mesh.parent?.add(o);
    return mesh;
  };
  const sclera = track(new THREE.MeshPhysicalMaterial({ color: COL.white, roughness: 0.25, clearcoat: 0.6, clearcoatRoughness: 0.2 }));
  // mống mắt vẽ tay: tâm đen, vòng mận, ánh magenta sáng dần ở nửa dưới như mắt nhân vật game
  const irisTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const x = c.getContext('2d')!;
    const g = x.createRadialGradient(128, 150, 10, 128, 128, 128);
    g.addColorStop(0, '#12040C');
    g.addColorStop(0.42, '#1C0914');
    g.addColorStop(0.7, '#4A0F33');
    g.addColorStop(0.92, '#B0246E');
    g.addColorStop(1, '#2A0A1E');
    x.fillStyle = g;
    x.fillRect(0, 0, 256, 256);
    const lo = x.createLinearGradient(0, 120, 0, 256);
    lo.addColorStop(0, 'rgba(255,110,180,0)');
    lo.addColorStop(1, 'rgba(255,110,180,0.45)');
    x.fillStyle = lo;
    x.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return track(t);
  })();
  const pupilMat = track(new THREE.MeshPhysicalMaterial({ map: irisTex, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.04 }));
  const glint = track(new THREE.MeshBasicMaterial({ color: COL.white }));
  const ink = track(new THREE.MeshStandardMaterial({ color: COL.pupil, roughness: 0.5 }));
  const mouthMat = track(new THREE.MeshStandardMaterial({ color: COL.mouth, roughness: 0.7 }));
  const tongueMat = track(new THREE.MeshStandardMaterial({ color: COL.tongue, roughness: 0.6 }));
  const blushTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d')!;
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,90,150,0.85)');
    g.addColorStop(0.55, 'rgba(255,110,160,0.4)');
    g.addColorStop(1, 'rgba(255,120,170,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
    // ba nét gạch má kiểu chibi
    x.strokeStyle = 'rgba(255,255,255,0.75)';
    x.lineWidth = 6;
    x.lineCap = 'round';
    for (const dx of [-22, 0, 22]) {
      x.beginPath();
      x.moveTo(64 + dx + 6, 52);
      x.lineTo(64 + dx - 6, 76);
      x.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return track(t);
  })();
  const cheekMat = track(new THREE.MeshBasicMaterial({ map: blushTex, transparent: true, depthWrite: false }));
  const dropMat = track(new THREE.MeshPhysicalMaterial({ color: COL.drop, roughness: 0.05, transmission: 0.2, clearcoat: 1, transparent: true, opacity: 0.9 }));

  const sphere = (r: number, w = 48, h = 32) => track(new THREE.SphereGeometry(r, w, h));
  const capsule = (r: number, len: number) => track(new THREE.CapsuleGeometry(r, len, 10, 24));

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  // ── Thân ──
  const torsoGeo = track(new THREE.LatheGeometry(bodyProfile(), 128));
  // nếp vải nhún dưới khung khoá: gợn theo góc, mạnh ở mép miệng ví và tắt dần xuống thân
  {
    const pos = torsoGeo.attributes.position as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const fall = THREE.MathUtils.smoothstep(v.y, 0.32, 0.72) * (1 - THREE.MathUtils.smoothstep(v.y, 0.78, 0.83));
      if (fall <= 0) continue;
      const ang = Math.atan2(v.z, v.x);
      const k = 1 + Math.pow(Math.abs(Math.sin(ang * 8)), 2.2) * 0.07 * fall;
      pos.setXYZ(i, v.x * k, v.y, v.z * k);
    }
  }
  torsoGeo.scale(1, 1, DEPTH);
  torsoGeo.computeVertexNormals();
  const torso = new THREE.Mesh(torsoGeo, skin);
  body.add(torso);
  inked(torso);

  // viền ống (piping) chữ U ôm mặt trước như đường may ráp hông ví, và đường chỉ khâu chạy bên trong viền;
  // chỉ nằm ở mặt trước nên không tràn ra mép thân
  const piping = track(
    toon({ top: '#D42D8B', mid: '#C01F7C', bottom: '#8E0B57', y0: -0.9, y1: 0.6 }, ramp, '#FFC8E4', 0.5, 0.6),
  );
  const pipeGeo = track(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(frontU(0.6, -0.84, 1.08, 80, 1.006)), 160, 0.026, 10, false));
  body.add(new THREE.Mesh(pipeGeo, piping));
  {
    const pts = frontU(0.5, -0.72, 0.9, 400, 1.004);
    const curve = new THREE.CatmullRomCurve3(pts);
    const n = 52;
    const stitchGeo = capsule(0.0105, 0.04);
    const stitchMat = track(new THREE.MeshBasicMaterial({ color: '#FFC4E2' }));
    const inst = new THREE.InstancedMesh(stitchGeo, stitchMat, n);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      const pos = curve.getPointAt(u);
      const tan = curve.getTangentAt(u);
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan);
      m4.compose(pos, q, new THREE.Vector3(1, 1, 1));
      inst.setMatrixAt(i, m4);
    }
    body.add(inst);
  }

  // ── Khung khoá vàng quanh miệng ví (vòm cao ở giữa mặt trước và sau) ──
  const clasp = new THREE.Group();
  const ring: THREE.Vector3[] = [];
  for (let i = 0; i <= 64; i++) {
    const t = (i / 64) * Math.PI * 2;
    const x = Math.cos(t) * 0.7;
    const z = Math.sin(t) * 0.7 * DEPTH * 0.92;
    const arch = 1 - Math.abs(Math.cos(t));
    ring.push(new THREE.Vector3(x, 0.66 + arch * 0.13, z));
  }
  const frameGeo = track(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ring, true), 128, 0.055, 14, true));
  const frame = new THREE.Mesh(frameGeo, gold);
  clasp.add(frame);
  inked(frame, true);
  const ballGeo = sphere(0.1);
  const balls: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    // bi khoá trên một cuống mềm: nhún theo quán tính khi Ví chuyển động
    const bob = new THREE.Group();
    bob.position.set(sx * 0.1, 0.8, 0.02);
    const stem = new THREE.Mesh(track(new THREE.CylinderGeometry(0.03, 0.035, 0.16, 12)), goldBall);
    stem.position.y = 0.07;
    const ball = new THREE.Mesh(ballGeo, goldBall);
    ball.position.y = 0.19;
    const shine = new THREE.Mesh(sphere(0.028, 12, 8), glint);
    shine.position.set(-0.035, 0.035, 0.07);
    ball.add(shine);
    bob.add(stem, ball);
    bob.rotation.z = sx * -0.22;
    clasp.add(bob);
    inked(ball, true);
    balls.push(bob);
  }
  // đinh bản lề ở hai đầu khung khoá
  for (const sx of [-1, 1]) {
    const hinge = new THREE.Mesh(sphere(0.065), goldBall);
    hinge.position.set(sx * 0.71, 0.66, 0.06);
    hinge.scale.set(0.8, 1, 1);
    clasp.add(hinge);
  }

  // miệng ví lộ ra khi khoá bật mở (lúc vui, xu phun ra từ đây)
  const opening = new THREE.Mesh(sphere(0.6), track(new THREE.MeshBasicMaterial({ color: '#5A0A35' })));
  opening.scale.set(1.05, 0.08, 0.62);
  opening.position.y = 0.8;
  opening.visible = false;
  clasp.add(opening);
  body.add(clasp);

  // thẻ bạc hà cắm sau khung
  const cardPivot = new THREE.Group();
  cardPivot.position.set(0.3, 0.68, -0.12);
  const card = new THREE.Mesh(track(new RoundedBoxGeometry(0.58, 0.4, 0.05, 4, 0.06)), mint);
  card.position.set(0.04, 0.18, 0);
  card.rotation.set(-0.12, 0.15, -0.38);
  cardPivot.add(card);
  body.add(cardPivot);
  inked(card, true);
  const stripe = new THREE.Mesh(track(new RoundedBoxGeometry(0.26, 0.05, 0.02, 2, 0.02)), glint);
  stripe.position.set(-0.08, -0.08, 0.028);
  card.add(stripe);
  const chip = new THREE.Mesh(track(new RoundedBoxGeometry(0.11, 0.085, 0.02, 2, 0.015)), goldBall);
  chip.position.set(-0.15, 0.06, 0.03);
  card.add(chip);

  // ── Mắt kiểu Foku ──
  const eyes = new THREE.Group();
  const pupils: THREE.Object3D[] = [];
  const eyeY = 0.2;
  const mkEye = (sx: number) => {
    const g = new THREE.Group();
    const x = sx * 0.27;
    g.position.set(x, eyeY, frontZ(x, eyeY) - 0.07);
    const white = new THREE.Mesh(sphere(0.215), sclera);
    white.scale.set(1, 1.12, 0.62);
    g.add(white);
    const pupil = new THREE.Group();
    const iris = new THREE.Mesh(sphere(0.135), pupilMat);
    iris.scale.set(1, 1.14, 0.5);
    pupil.add(iris);
    const g1 = new THREE.Mesh(sphere(0.045, 16, 12), glint);
    g1.position.set(0.045, 0.06, 0.07);
    const g2 = new THREE.Mesh(sphere(0.02, 12, 8), glint);
    g2.position.set(-0.04, -0.05, 0.07);
    pupil.add(g1, g2);
    pupil.position.set(-sx * 0.02, -0.01, 0.085);
    g.add(pupil);
    pupils.push(pupil);
    eyes.add(g);
    return g;
  };
  const eyeL = mkEye(-1);
  const eyeR = mkEye(1);
  body.add(eyes);

  // mắt cười ^ ^
  const happyEyes = new THREE.Group();
  const arcGeo = track(new THREE.TorusGeometry(0.12, 0.032, 10, 28, Math.PI));
  for (const sx of [-1, 1]) {
    const a = new THREE.Mesh(arcGeo, ink);
    const x = sx * 0.27;
    a.position.set(x, eyeY - 0.04, frontZ(x, eyeY) + 0.01);
    happyEyes.add(a);
  }
  happyEyes.visible = false;
  body.add(happyEyes);

  // lông mày
  const browGeo = capsule(0.026, 0.14);
  const mkBrow = (sx: number) => {
    const b = new THREE.Mesh(browGeo, ink);
    const x = sx * 0.28;
    b.position.set(x, eyeY + 0.3, frontZ(x, eyeY + 0.3) + 0.015);
    b.rotation.z = Math.PI / 2;
    b.visible = false;
    body.add(b);
    return b;
  };
  const browL = mkBrow(-1);
  const browR = mkBrow(1);

  // má hồng
  const cheekGeo = track(new THREE.PlaneGeometry(0.3, 0.3));
  for (const sx of [-1, 1]) {
    const c = new THREE.Mesh(cheekGeo, cheekMat);
    const x = sx * 0.52;
    const y = -0.04;
    c.position.set(x, y, frontZ(x, y) + 0.012);
    c.rotation.y = sx * 0.55;
    c.scale.set(1, 0.62, 1);
    body.add(c);
  }

  // ── Miệng ──
  const mouthY = -0.12;
  const mz = frontZ(0, mouthY) + 0.01;
  const smileGeo = track(new THREE.TorusGeometry(0.075, 0.022, 10, 24, Math.PI));
  const mouthSmile = new THREE.Mesh(smileGeo, ink);
  mouthSmile.position.set(0, mouthY + 0.05, mz);
  mouthSmile.rotation.z = Math.PI;
  body.add(mouthSmile);
  const mouthFrown = new THREE.Mesh(smileGeo, ink);
  mouthFrown.position.set(0, mouthY - 0.04, mz);
  mouthFrown.scale.set(0.8, 0.6, 1);
  mouthFrown.visible = false;
  body.add(mouthFrown);
  const mouthOpen = new THREE.Group();
  const cavity = new THREE.Mesh(sphere(0.1), mouthMat);
  cavity.scale.set(1.1, 0.9, 0.35);
  const tongue = new THREE.Mesh(sphere(0.06), tongueMat);
  tongue.position.set(0, -0.045, 0.02);
  tongue.scale.set(1.2, 0.6, 0.4);
  mouthOpen.add(cavity, tongue);
  mouthOpen.position.set(0, mouthY - 0.02, mz - 0.01);
  mouthOpen.visible = false;
  body.add(mouthOpen);

  // giọt mồ hôi
  const dropPts: THREE.Vector2[] = [];
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI;
    const r = Math.sin(a) * (1 - Math.cos(a) * 0.0) * 0.07 * Math.pow(Math.sin(a / 2), 0.9);
    dropPts.push(new THREE.Vector2(r, -Math.cos(a) * 0.1));
  }
  const sweatGeo = track(new THREE.LatheGeometry(dropPts.reverse(), 24));
  const sweat = new THREE.Mesh(sweatGeo, dropMat);
  sweat.scale.set(1, 1, 0.7);
  sweat.position.set(0.78, 0.5, frontZ(0.78, 0.5) + 0.05);
  sweat.visible = false;
  body.add(sweat);

  // ── Tay (pivot ở vai, tay buông xuống theo -y) ──
  const armGeo = track(noodle(0.5, 0.17, 0.125));
  const mkArm = (sx: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.9, -0.02, 0.22);
    const arm = new THREE.Mesh(armGeo, limbMat);
    pivot.add(arm);
    body.add(pivot);
    inked(arm, 'limb');
    return pivot;
  };
  const armL = mkArm(-1);
  const armR = mkArm(1);

  // ── Chân ──
  const legGeo = track(noodle(0.2, 0.2, 0.17));
  const mkLeg = (sx: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.4, -0.82, 0.04);
    const leg = new THREE.Mesh(legGeo, limbMat);
    leg.scale.set(1, 1, 1.15);
    pivot.add(leg);
    root.add(pivot);
    inked(leg, 'limb');
    return pivot;
  };
  const legL = mkLeg(-1);
  const legR = mkLeg(1);

  // ── Xu bật ra khi vui ──
  const coinGeo = track(new THREE.CylinderGeometry(0.13, 0.13, 0.04, 36));
  const coinRim = track(new THREE.TorusGeometry(0.095, 0.012, 8, 36));
  const coins = Array.from({ length: 9 }, () => {
    const c = new THREE.Mesh(coinGeo, goldCoin);
    for (const sy of [1, -1]) {
      const r = new THREE.Mesh(coinRim, goldCoin);
      r.rotation.x = Math.PI / 2;
      r.position.y = sy * 0.021;
      c.add(r);
    }
    c.visible = false;
    root.add(c);
    c.add(new THREE.Mesh(coinGeo, lineThin));
    return c;
  });
  // lấp lánh khi vui: ngôi sao bốn cánh dẹt
  const starShape = new THREE.Shape();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 2;
    const r = i % 2 === 0 ? 0.12 : 0.035;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) starShape.moveTo(px, py);
    else starShape.lineTo(px, py);
  }
  const starGeo = track(new THREE.ShapeGeometry(starShape));
  const starMat = track(new THREE.MeshBasicMaterial({ color: '#FFE27A', transparent: true, depthWrite: false }));
  const sparkles = [
    [-1.25, 0.9],
    [1.3, 0.6],
    [-1.05, -0.2],
    [1.15, 1.25],
  ].map(([x, y], i) => {
    const st = new THREE.Mesh(starGeo, i % 2 ? starMat : track(new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, depthWrite: false })));
    st.position.set(x!, y!, 0.5);
    st.visible = false;
    root.add(st);
    return st;
  });

  // ── Bóng tiếp đất (texture gradient vẽ bằng canvas) ──
  const sc = document.createElement('canvas');
  sc.width = sc.height = 128;
  const ctx = sc.getContext('2d')!;
  const grd = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(107,0,64,0.42)');
  grd.addColorStop(1, 'rgba(107,0,64,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 128, 128);
  const shadowTex = track(new THREE.CanvasTexture(sc));
  const shadowMat = track(new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
  const shadow = new THREE.Mesh(track(new THREE.PlaneGeometry(2.4, 0.9)), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -1.27;
  root.add(shadow);

  return {
    root,
    body,
    armL,
    armR,
    legL,
    legR,
    eyes,
    eyeL,
    eyeR,
    pupils,
    happyEyes,
    browL,
    browR,
    mouthSmile,
    mouthFrown,
    mouthOpen,
    sweat,
    coins,
    sparkles,
    clasp,
    balls,
    opening,
    cardPivot,
    shadow,
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}

/** Tư thế tay: `raise` giơ ra ngoài (rad), `fwd` đưa ra trước (rad, âm là ra trước). */
interface ArmPose {
  raise: number;
  fwd: number;
}
interface Pose {
  armL: ArmPose;
  armR: ArmPose;
}

const POSES: Record<Mood, Pose> = {
  calm: { armL: { raise: 0.72, fwd: -0.15 }, armR: { raise: 0.72, fwd: -0.15 } },
  worried: { armL: { raise: -0.62, fwd: -1.35 }, armR: { raise: -0.62, fwd: -1.35 } },
  stressed: { armL: { raise: -0.38, fwd: -1.85 }, armR: { raise: -0.38, fwd: -1.85 } },
  celebrate: { armL: { raise: 2.45, fwd: 0 }, armR: { raise: 2.45, fwd: 0 } },
};

const damp = (cur: number, target: number, k: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-k * dt));

/** Trạng thái hoạt hình của một con Ví (mỗi instance một bản). */
export class ViAnimator {
  private t = 0;
  private blinkAt = 1.5 + Math.random() * 2;
  private waveAt = 2.5;
  private cur = { aLr: 0.28, aLf: 0, aRr: 0.28, aRf: 0 };
  private vel = { aLr: 0, aLf: 0, aRr: 0, aRf: 0 };
  /** Quán tính phụ: bi khoá và thẻ trễ nhịp theo chuyển động thân (follow-through). */
  private sec = { x: 0, v: 0, prevY: 0, prevTilt: 0 };
  private hop = 0;
  private glance = { x: 0, y: 0, at: 0 };
  private coinT = 0;
  constructor(private rig: ViRig) {}

  /** `look`: hướng nhìn -1..1 (x, y). `lvl`: âm lượng khi nói 0..1. `still`: giảm chuyển động. */
  update(dt: number, mood: Mood, activity: Activity, look: { x: number; y: number }, lvl: number, still: boolean) {
    const r = this.rig;
    this.t += still ? 0 : dt;
    const t = this.t;
    const pose = POSES[mood];
    let aLr = pose.armL.raise;
    let aLf = pose.armL.fwd;
    let aRr = pose.armR.raise;
    let aRf = pose.armR.fwd;

    // vẫy tay chào định kỳ khi bình thường
    if (!still && mood === 'calm' && !activity) {
      if (t > this.waveAt + 2) this.waveAt = t + 5 + Math.random() * 4;
      const w = t - this.waveAt;
      if (w > 0 && w < 1.8) {
        const env = Math.sin((w / 1.8) * Math.PI);
        aRr = 0.72 + env * 1.9 + Math.sin(w * 14) * 0.22 * env;
      }
    }
    if (mood === 'celebrate' && !still) {
      aLr += Math.sin(t * 9) * 0.2;
      aRr += Math.sin(t * 9 + 1.4) * 0.2;
    }
    if (activity === 'speaking' && mood !== 'celebrate') {
      aRr = 0.9 + Math.sin(t * 3.1) * 0.25;
      aRf = -0.7 + Math.sin(t * 2.3) * 0.2;
    }
    if (activity === 'thinking') {
      aRr = 0.15;
      aRf = -1.45;
    }
    // lò xo hơi thiếu tắt dần: tay tới đích rồi nảy nhẹ, như hoạt hình
    const target = { aLr, aLf, aRr, aRf };
    for (const key of ['aLr', 'aLf', 'aRr', 'aRf'] as const) {
      if (still) {
        this.cur[key] = target[key];
        this.vel[key] = 0;
        continue;
      }
      this.vel[key] += ((target[key] - this.cur[key]) * 120 - this.vel[key] * 13) * dt;
      this.cur[key] += this.vel[key] * dt;
    }
    r.armL.rotation.set(this.cur.aLf, 0, -this.cur.aLr);
    r.armR.rotation.set(this.cur.aRf, 0, this.cur.aRr);

    // thân: thở, lắc, run, nhảy
    let sy = 1 + Math.sin(t * 2.2) * 0.012;
    let tilt = 0;
    let shiftX = 0;
    let lift = 0;
    let legKick = 0;
    if (mood === 'worried') tilt = Math.sin(t * 2.4) * 0.06;
    if (mood === 'stressed' && !still) shiftX = Math.sin(t * 38) * 0.012;
    if (activity === 'listening') tilt = 0.12 + Math.sin(t * 1.6) * 0.03;
    if (mood === 'celebrate' && !still) {
      const ph = (t * 1.25) % 1;
      const h = ph < 0.62 ? Math.sin((ph / 0.62) * Math.PI) : 0;
      lift = h * 0.42;
      sy = ph < 0.62 ? 1 + h * 0.05 : 1 - Math.sin(((ph - 0.62) / 0.38) * Math.PI) * 0.09;
      legKick = h * 0.55;
      this.hop = h;
    } else this.hop = damp(this.hop, 0, 8, dt);
    r.body.scale.set(1 + (1 - sy) * 0.6, sy, 1 + (1 - sy) * 0.6);
    r.body.position.set(shiftX, lift + (sy - 1) * 0.9, 0);
    r.body.rotation.z = tilt;
    r.legL.position.y = -0.82 + lift;
    r.legR.position.y = -0.82 + lift;
    r.legL.rotation.x = -legKick;
    r.legR.rotation.x = legKick * 0.6;
    r.legL.rotation.z = mood === 'stressed' ? -0.12 : 0;
    r.legR.rotation.z = mood === 'stressed' ? 0.12 : 0;
    r.shadow.scale.setScalar(1 - lift * 0.6);
    (r.shadow.material as THREE.MeshBasicMaterial).opacity = 1 - lift * 1.2;

    // bi khoá và thẻ lắc theo quán tính của thân
    if (!still && dt > 0) {
      const vy = (r.body.position.y - this.sec.prevY) / dt;
      const vt = (tilt - this.sec.prevTilt) / dt;
      this.sec.prevY = r.body.position.y;
      this.sec.prevTilt = tilt;
      this.sec.v += (-this.sec.x * 160 - this.sec.v * 9 - vy * 6 - vt * 8) * dt;
      this.sec.x += this.sec.v * dt;
    }
    const wob = still ? 0 : this.sec.x;
    r.balls.forEach((b, i) => (b.rotation.z = (i === 0 ? 0.22 : -0.22) + wob * (i === 0 ? 0.9 : -0.9)));
    r.cardPivot.rotation.z = wob * 0.6;

    // quay người nhẹ theo hướng nhìn
    r.root.rotation.y = damp(r.root.rotation.y, look.x * 0.28 + (still ? 0 : Math.sin(t * 0.7) * 0.06), 4, dt);

    // mắt: con ngươi theo hướng nhìn; không ai rê chuột thì thỉnh thoảng liếc quanh (saccade), như nhân vật game
    if (!still && look.x === 0 && look.y === 0 && t > this.glance.at) {
      const r2 = Math.random();
      this.glance = r2 < 0.45 ? { x: 0, y: 0, at: t + 1.6 + Math.random() * 2 } : { x: (Math.random() - 0.5) * 1.4, y: (Math.random() - 0.4) * 0.8, at: t + 0.7 + Math.random() * 1.2 };
    }
    const gx = look.x === 0 && look.y === 0 ? this.glance.x : look.x;
    const gy = look.x === 0 && look.y === 0 ? this.glance.y : look.y;
    const lookY = activity === 'thinking' ? 0.8 : gy;
    const lookX = activity === 'thinking' ? -0.5 : gx;
    const pupilScale = mood === 'stressed' ? 0.62 : 1;
    r.pupils.forEach((p, i) => {
      const base = i === 0 ? 0.02 : -0.02;
      p.position.x = damp(p.position.x, base + lookX * 0.06, 18, dt);
      p.position.y = damp(p.position.y, -0.01 + lookY * 0.06, 18, dt);
      const ps = damp(p.scale.x, pupilScale, 10, dt);
      p.scale.set(ps, ps, 1);
    });
    let blink = 1;
    if (!still) {
      if (t > this.blinkAt + 0.16) this.blinkAt = t + 2.2 + Math.random() * 3;
      const b = t - this.blinkAt;
      if (b > 0 && b < 0.16) blink = Math.max(0.08, Math.abs(Math.cos((b / 0.16) * Math.PI)));
    }
    const happy = mood === 'celebrate';
    r.eyes.visible = !happy;
    r.happyEyes.visible = happy;
    r.eyeL.scale.y = blink;
    r.eyeR.scale.y = blink;

    // lông mày
    const brows = mood === 'worried' || mood === 'stressed';
    r.browL.visible = r.browR.visible = brows;
    const browAng = mood === 'worried' ? -0.38 : 0.22;
    r.browL.rotation.z = Math.PI / 2 - browAng;
    r.browR.rotation.z = Math.PI / 2 + browAng;

    // miệng
    const talking = activity === 'speaking';
    let open = 0;
    if (talking) {
      const flap = still ? 0.5 : 0.35 + 0.65 * Math.abs(Math.sin(t * 13) * Math.sin(t * 7.3 + 1));
      open = Math.min(1, flap * (0.45 + lvl * 1.1));
    } else if (mood === 'celebrate') open = 0.95;
    else if (mood === 'stressed') open = 0.6;
    r.mouthOpen.visible = open > 0.05;
    const wide = mood === 'stressed' && !talking ? 0.6 : mood === 'celebrate' && !talking ? 1.45 : 1;
    r.mouthOpen.scale.set(wide, 0.25 + open * (mood === 'celebrate' ? 1.15 : 0.95), 1);
    r.mouthSmile.visible = !r.mouthOpen.visible && mood !== 'worried';
    r.mouthFrown.visible = !r.mouthOpen.visible && mood === 'worried';

    r.sweat.visible = mood === 'worried';
    if (r.sweat.visible && !still) r.sweat.position.y = 0.5 - ((t * 0.5) % 1) * 0.25;

    // vui: khoá bật mở, xu phun lên thành chùm, lật xoay rồi rơi (lẻng xẻng)
    const show = mood === 'celebrate';
    if (show && !still) this.coinT += dt;
    const PERIOD = 1.5;
    r.opening.visible = show;
    r.coins.forEach((c, i) => {
      if (!show) {
        c.visible = false;
        return;
      }
      if (still) {
        // tư thế đứng yên: vài đồng lơ lửng trên miệng ví
        const a = (i / 4) * Math.PI;
        c.visible = i < 5;
        c.position.set(Math.cos(a) * 0.55, 1.08 + Math.sin(a) * 0.22, 0.25);
        c.rotation.set(1.2, i, 0.4);
        c.scale.setScalar(1);
        return;
      }
      const local = this.coinT + (i / r.coins.length) * PERIOD;
      const cycle = Math.floor(local / PERIOD);
      const tau = local - cycle * PERIOD;
      const rnd = (k: number) => {
        const x = Math.sin((cycle * 9.17 + i * 3.71 + k * 1.93) * 12.9898) * 43758.5453;
        return x - Math.floor(x);
      };
      const vx = (rnd(1) - 0.5) * 3.4;
      const vy = 3.0 + rnd(2) * 1.1;
      const vz = (rnd(3) - 0.2) * 0.8;
      const g = -5.6;
      const y = 0.85 + lift + vy * tau + 0.5 * g * tau * tau;
      c.visible = tau < 1.25 && y > -1.1;
      c.position.set(vx * tau * 0.55, y, 0.05 + vz * tau);
      c.rotation.set(1.1 + tau * (6 + rnd(4) * 8), tau * (4 + rnd(5) * 6), 0.3 + rnd(6));
      c.scale.setScalar(Math.min(1, tau * 7) * (0.95 + rnd(7) * 0.4));
    });
    r.balls.forEach((b, i) => {
      if (show) b.rotation.z = (i === 0 ? 1 : -1) * (still ? 0.85 : 0.75 + Math.sin(t * 9) * 0.12);
    });
    r.clasp.rotation.x = show && !still ? -this.hop * 0.08 : 0;
    r.sparkles.forEach((st, i) => {
      st.visible = show;
      if (!show) return;
      const tw = still ? 1 : Math.max(0, Math.sin(t * 3.2 + i * 1.7));
      st.scale.setScalar(0.4 + tw * 0.9);
      st.rotation.z = t * 0.8 + i;
      (st.material as THREE.MeshBasicMaterial).opacity = 0.25 + tw * 0.75;
    });
  }
}
