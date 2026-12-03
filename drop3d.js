// Egg Lab: the egg drop in real 3D. The egg is a 3D shape whose shell breaks along cells (as the efficiency engine's "break along cracks" plan has
// it); the spilled white is a thin layer of liquid spreading over the floor (the engine's viscous gravity current, done on a grid instead of as a
// formula). Which way an egg breaks is decided by Egg Lab's own rules (dropNew in index.html); this file shows it.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const G = 9.81, EGG_L = 0.057, EGG_B = 0.044, EGG_W = 0.003; // a large egg: 57 x 44 mm, a little wider toward its blunt end (ASSUMED)
const NU = 0.0116 / 1134.1; // egg white, from the efficiency engine's Melange egg_white
const N = 64, EXT = 0.26, DX = EXT / N; // the liquid's grid: 64 x 64 cells over 26 cm, about 4 mm a cell
const H_CAP = 0.004;
const NU_THICK = NU * 25, THICK_SHARE = 0.6; // an egg has two whites: a thick one that mounds round the yolk and a thin one that runs. ASSUMED: thick is 60% of it and 25 times as viscous; set by the owner's photo of a cracked egg, 2026-12-03 // the thickness used for the flow law is capped: past a few mm the splash is fast and inertial, not slow and viscous (ASSUMED)

function eggRadius(y) { const L = EGG_L, B = EGG_B, w = EGG_W, q = (L * L - 4 * y * y) / (L * L + 8 * w * y + 4 * w * w); return q > 0 ? B / 2 * Math.sqrt(q) : 0; }

function slateTexture() { const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#525860' : '#4c525a'; g.fillRect(i * 256, j * 256, 256, 256);
    for (let k = 0; k < 900; k++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${Math.random() * 0.05})`; g.fillRect(i * 256 + Math.random() * 256, j * 256 + Math.random() * 256, 2 + Math.random() * 3, 1 + Math.random() * 2); } }
  g.fillStyle = '#33373c'; for (const v of [0, 256]) { g.fillRect(v, 0, 5, 512); g.fillRect(0, v, 512, 5); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 4); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 1; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; return t; }

export function createEggDrop(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05; renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement); renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;border-radius:16px';
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x3d4148);
  const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.55;
  const cam = new THREE.PerspectiveCamera(32, 1, 0.01, 5); const el = 40 * Math.PI / 180, dist = 0.4; const camBase = new THREE.Vector3(0, Math.sin(el) * dist, Math.cos(el) * dist);
  cam.position.copy(camBase); cam.lookAt(0, 0.012, 0);
  scene.add(new THREE.HemisphereLight(0xdfe7f0, 0x2a2622, 0.5));
  const sun = new THREE.DirectionalLight(0xfff3e2, 2.4); sun.position.set(-0.25, 0.6, 0.15); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
  const rim = new THREE.DirectionalLight(0xeef4ff, 0.5); rim.position.set(0.05, 0.35, -0.6); scene.add(rim); // a window behind: wet things glint toward you
  Object.assign(sun.shadow.camera, { left: -0.4, right: 0.4, top: 0.4, bottom: -0.4, near: 0.05, far: 2 }); sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 5; sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.005; scene.add(sun);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2), new THREE.MeshStandardMaterial({ map: slateTexture(), roughness: 0.6, metalness: 0 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);

  // materials
  const shellOut = new THREE.MeshPhysicalMaterial({ color: 0xe3d2b2, roughness: 0.6, sheen: 0.2, sheenColor: 0xffffff, side: THREE.FrontSide });
  const shellIn = new THREE.MeshStandardMaterial({ color: 0xd9d6cc, roughness: 0.9, side: THREE.BackSide });
  const whiteMat = new THREE.MeshPhysicalMaterial({ color: 0xf2f2ea, roughness: 0.03, transparent: true, opacity: 0.38, envMapIntensity: 2.6, specularIntensity: 1, clearcoat: 1, clearcoatRoughness: 0.04, vertexColors: true, depthWrite: true });
  const yolkMat = new THREE.MeshPhysicalMaterial({ color: 0xf29a12, roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.4, envMapIntensity: 0.6 });

  // the liquid: a heightfield h (m) on the grid; drawn on a finer mesh
  const h = new Float32Array(N * N), stop = new Float32Array(N * N), hk = new Float32Array(N * N), stopK = new Float32Array(N * N); // h: thin white, hk: thick white
  // the white is drawn by a small shader that reads its thickness: edges finer than the grid, a rounded rim, reflections that follow the surface
  const hData = new Uint16Array(N * N * 2), hTex = new THREE.DataTexture(hData, N, N, THREE.RGFormat, THREE.HalfFloatType);
  hTex.magFilter = hTex.minFilter = THREE.LinearFilter; hTex.needsUpdate = true;
  const fluidMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false,
    uniforms: { hTex: { value: hTex }, texel: { value: 1 / N }, cellM: { value: DX }, sunDir: { value: new THREE.Vector3(-0.25, 0.6, 0.15).normalize() }, rimDir: { value: new THREE.Vector3(0.05, 0.35, -0.6).normalize() } },
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform sampler2D hTex; uniform float texel, cellM; uniform vec3 sunDir, rimDir; varying vec2 vUv; varying vec3 vW;
      float H(vec2 u){ return texture2D(hTex, u).r; } float K(vec2 u){ return texture2D(hTex, u).g; }
      void main(){ float hh = H(vUv); float a = smoothstep(0.55, 1.05, hh); if (a < 0.01) discard; // hh in mm
        float sx = (H(vUv + vec2(texel,0.)) - H(vUv - vec2(texel,0.))) * 0.001 / (2.0*cellM) * 2.2, sz = (H(vUv - vec2(0.,texel)) - H(vUv + vec2(0.,texel))) * 0.001 / (2.0*cellM) * 2.2;
        vec3 n = normalize(vec3(-sx, 1.0, -sz)), V = normalize(cameraPosition - vW), r = reflect(-V, n);
        float fres = 0.025 + 0.975 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
        vec3 sky = mix(vec3(0.30,0.32,0.36), vec3(0.92,0.95,1.0), smoothstep(-0.05, 0.7, r.y));
        float spec = pow(max(dot(r, sunDir), 0.0), 220.0) * 3.0 + pow(max(dot(r, rimDir), 0.0), 120.0) * 1.6;
        float milk = clamp(hh / 9.0 + K(vUv) / 14.0, 0.06, 0.5); vec3 body = vec3(0.95, 0.95, 0.9);
        vec3 col = body * milk + sky * fres * 1.4 + vec3(spec); float alpha = a * clamp(milk + fres * 1.2 + spec, 0.0, 0.96);
        gl_FragColor = vec4(col / max(alpha, 0.001) * a, alpha); }` });
  const fluidGeo = new THREE.PlaneGeometry(EXT, EXT); fluidGeo.rotateX(-Math.PI / 2);
  const fluid = new THREE.Mesh(fluidGeo, fluidMat); fluid.position.y = 0.0006; fluid.renderOrder = 2; scene.add(fluid);
  const whiteMatDrops = whiteMat;
  const drops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), whiteMat.clone(), 24); drops.material.vertexColors = false; drops.count = 0; drops.castShadow = true; scene.add(drops);
  const yolk = new THREE.Mesh(new THREE.SphereGeometry(0.0165, 40, 28), yolkMat); yolk.castShadow = true; yolk.receiveShadow = false; scene.add(yolk);

  let S = null, egg = null, pieces = [], dropsState = [];
  const cell = (x, z) => { const i = Math.floor((x + EXT / 2) / DX), j = Math.floor((z + EXT / 2) / DX); return i >= 0 && j >= 0 && i < N && j < N ? j * N + i : -1; };
  const hAt = (x, z) => { const fx = (x + EXT / 2) / DX - 0.5, fz = (z + EXT / 2) / DX - 0.5, i = Math.max(0, Math.min(N - 2, Math.floor(fx))), j = Math.max(0, Math.min(N - 2, Math.floor(fz))), u = Math.min(1, Math.max(0, fx - i)), v = Math.min(1, Math.max(0, fz - j));
    const T = (k) => h[k] + hk[k]; return (T(j * N + i) * (1 - u) + T(j * N + i + 1) * u) * (1 - v) + (T((j + 1) * N + i) * (1 - u) + T((j + 1) * N + i + 1) * u) * v; };
  function deposit(x, z, vol, radius, arr = h) { let wsum = 0; const ws = []; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const cx = (i + 0.5) * DX - EXT / 2, cz = (j + 0.5) * DX - EXT / 2, d2 = (cx - x) ** 2 + (cz - z) ** 2;
      if (d2 < 9 * radius * radius) { const w = Math.exp(-d2 / (radius * radius)); ws.push([j * N + i, w]); wsum += w; } }
    if (!wsum) { const c = cell(x, z); if (c >= 0) arr[c] += vol / (DX * DX); return; } for (const [c, w] of ws) arr[c] += vol * w / wsum / (DX * DX); }
  const streaks = (x, z, vol, R) => { const n = 4 + Math.floor(R() * 3); for (let k = 0; k < n; k++) { const a = R() * 6.283, len = 0.035 + R() * 0.045; // the thin white thrown out in fingers at the moment of impact
      for (let q = 1; q <= 8; q++) { const d = len * q / 8; deposit(x + Math.cos(a) * d + (R() - 0.5) * 0.003, z + Math.sin(a) * d + (R() - 0.5) * 0.003, vol / n / 8, 0.0035); } } };
  const depositBoth = (x, z, vol, r) => { deposit(x, z, vol * THICK_SHARE, r * 0.8, hk); deposit(x, z, vol * (1 - THICK_SHARE), r * 1.2, h); };
  // flow: d h / dt = div( g h^3 / (3 nu) grad h ), and a thin film stops where the floor holds it (its edge pins at about 2.5 mm, varying cell to cell)
  const fx = new Float32Array(N * N), fz = new Float32Array(N * N);
  function flow(dtFrame, F = h, ST = stop, nu = NU) { let t = 0, steps = 0;
    const flux = (a, b) => { const ha = F[a], hb = F[b]; if (ha === hb) return 0; const [hi, lo, lc] = ha > hb ? [ha, hb, b] : [hb, ha, a];
      if (lo < 1e-5 && hi < ST[lc]) return 0; /* a thin edge does not creep onto dry floor */ const hm = Math.min((ha + hb) / 2, H_CAP); return G * hm * hm * hm / (3 * nu) * (ha - hb); };
    while (t < dtFrame && steps < 140) { let Dmax = 1e-9; for (let k = 0; k < N * N; k++) { const hc = Math.min(F[k], H_CAP); const D = G * hc * hc * hc / (3 * nu); if (D > Dmax) Dmax = D; }
      const dt = Math.min(dtFrame - t, 0.22 * DX * DX / Dmax); fx.fill(0); fz.fill(0);
      for (let j = 0; j < N; j++) for (let i = 0; i < N - 1; i++) { const a = j * N + i; fx[a] = flux(a, a + 1); }
      for (let j = 0; j < N - 1; j++) for (let i = 0; i < N; i++) { const a = j * N + i; fz[a] = flux(a, a + N); }
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * N + i; let dh = 0; if (i < N - 1) dh -= fx[a]; if (i > 0) dh += fx[a - 1]; if (j < N - 1) dh -= fz[a]; if (j > 0) dh += fz[a - N]; F[a] = Math.max(0, F[a] + dh * dt / (DX * DX)); }
      t += dt; steps++; } }
  const hs = new Float32Array(N * N), tmp = new Float32Array(N * N);
  const hks = new Float32Array(N * N);
  function blur(A) { for (let pass = 0; pass < 2; pass++) { for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let s = 0, w = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue; const ww = (di ? 1 : 2) * (dj ? 1 : 2); s += A[jj * N + ii] * ww; w += ww; } tmp[j * N + i] = s / w; } A.set(tmp); } }
  function smoothed() { for (let k = 0; k < N * N; k++) { hs[k] = h[k] + hk[k]; hks[k] = hk[k]; } blur(hks); return; for (let pass = 0; pass < 2; pass++) { for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let s = 0, w = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue; const ww = (di ? 1 : 2) * (dj ? 1 : 2); s += hs[jj * N + ii] * ww; w += ww; } tmp[j * N + i] = s / w; } hs.set(tmp); } }
  const hsAt = (x, z) => { const fx = (x + EXT / 2) / DX - 0.5, fz = (z + EXT / 2) / DX - 0.5, i = Math.max(0, Math.min(N - 2, Math.floor(fx))), j = Math.max(0, Math.min(N - 2, Math.floor(fz))), u = Math.min(1, Math.max(0, fx - i)), v = Math.min(1, Math.max(0, fz - j));
    return (hs[j * N + i] * (1 - u) + hs[j * N + i + 1] * u) * (1 - v) + (hs[(j + 1) * N + i] * (1 - u) + hs[(j + 1) * N + i + 1] * u) * v; };
  function drawFluid() { smoothed(); blur(hs); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const o = ((N - 1 - j) * N + i) * 2; hData[o] = THREE.DataUtils.toHalfFloat(hs[j * N + i] * 1000); hData[o + 1] = THREE.DataUtils.toHalfFloat(hks[j * N + i] * 1000); } hTex.needsUpdate = true; }

  // the egg: a lathe, cut into cells around where it hits; each cell is a piece of shell with its pale membrane inside
  function buildEgg(R, impactLocal) { const pts = []; for (let k = 0; k <= 90; k++) { const y = -EGG_L / 2 + EGG_L * k / 90; pts.push(new THREE.Vector2(Math.max(1e-5, eggRadius(y)), y)); }
    const geo = new THREE.LatheGeometry(pts, 96).toNonIndexed(), pos = geo.attributes.position, nTri = pos.count / 3;
    const seeds = []; for (let k = 0; k < 5; k++) { const v = new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).normalize().multiplyScalar(0.004 + R() * 0.01); seeds.push(impactLocal.clone().add(v)); }
    for (let k = 0; k < 6; k++) { const t = Math.floor(R() * nTri) * 3; seeds.push(new THREE.Vector3(pos.getX(t), pos.getY(t), pos.getZ(t))); }
    // each corner belongs to its nearest seed; a triangle whose corners disagree is cut through its edge midpoints, so the cracks run as
    // smooth lines across the shell instead of zigzagging along the mesh
    const own = (x, y, z) => { let best = 0, bd = 1e9; for (let s = 0; s < seeds.length; s++) { const d = Math.hypot(x - seeds[s].x, y - seeds[s].y, z - seeds[s].z) * (1 + 0.08 * Math.sin(x * 160 + s * 1.7) * Math.sin(y * 140 - s)); if (d < bd) { bd = d; best = s; } } return best; };
    const buckets = seeds.map(() => []), P3 = (k) => [pos.array[k * 3], pos.array[k * 3 + 1], pos.array[k * 3 + 2]], mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], tri = (s, a, b, c) => buckets[s].push(...a, ...b, ...c);
    for (let t = 0; t < nTri; t++) { const v = [P3(t * 3), P3(t * 3 + 1), P3(t * 3 + 2)], o = v.map((q) => own(...q));
      if (o[0] === o[1] && o[1] === o[2]) { tri(o[0], ...v); continue; }
      const m01 = mid(v[0], v[1]), m12 = mid(v[1], v[2]), m20 = mid(v[2], v[0]);
      if (o[0] !== o[1] && o[1] !== o[2] && o[0] !== o[2]) { const c = mid(mid(v[0], v[1]), v[2]).map((x, k) => (v[0][k] + v[1][k] + v[2][k]) / 3);
        tri(o[0], v[0], m01, c); tri(o[0], v[0], c, m20); tri(o[1], v[1], m12, c); tri(o[1], v[1], c, m01); tri(o[2], v[2], m20, c); tri(o[2], v[2], c, m12); continue; }
      const odd = o[0] === o[1] ? 2 : o[1] === o[2] ? 0 : 1, a = v[odd], b = v[(odd + 1) % 3], c = v[(odd + 2) % 3], mab = mid(a, b), mca = mid(c, a); // corner 'odd' differs from the other two
      tri(o[odd], a, mab, mca); tri(o[(odd + 1) % 3], mab, b, c); tri(o[(odd + 1) % 3], mab, c, mca); }
    const group = new THREE.Group(); const list = [];
    for (let s = 0; s < seeds.length; s++) { const arr = buckets[s]; if (!arr.length) continue;
      const c = new THREE.Vector3(); for (let k = 0; k < arr.length; k += 3) c.add(new THREE.Vector3(arr[k], arr[k + 1], arr[k + 2])); c.multiplyScalar(3 / arr.length);
      for (let k = 0; k < arr.length; k += 3) { arr[k] -= c.x; arr[k + 1] -= c.y; arr[k + 2] -= c.z; }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); g.computeVertexNormals();
      const piece = new THREE.Group(); const o = new THREE.Mesh(g, shellOut), i2 = new THREE.Mesh(g, shellIn); o.castShadow = true; i2.castShadow = true; piece.add(o, i2); piece.position.copy(c); group.add(piece);
      let rad = 0; for (let k = 0; k < arr.length; k += 3) rad = Math.max(rad, Math.hypot(arr[k], arr[k + 1], arr[k + 2]));
      const nS = Math.max(16, Math.min(220, Math.round(arr.length / 9 / 5))), step3 = Math.max(1, Math.floor(arr.length / 3 / nS)), samp = []; // points on the piece's surface, for touching other things
      for (let k = 0; k < arr.length / 3 && samp.length < nS; k += step3) samp.push(new THREE.Vector3(arr[k * 3], arr[k * 3 + 1], arr[k * 3 + 2]));
      list.push({ piece, home: c.clone(), near: c.distanceTo(impactLocal), size: arr.length / 9, rad, verts: arr, samp }); }
    return { group, list }; }

  function start(d) { // d comes from dropNew: out, h, yolkBurst, yolkOut, side, R, endFirst
    if (egg) scene.remove(egg.group); for (const p of pieces) scene.remove(p.piece); pieces = []; h.fill(0); hk.fill(0); dropsState = []; drops.count = 0;
    const R = d.R, ph = [R() * 6.28, R() * 6.28, R() * 6.28, R() * 6.28]; // where the floor holds the edge: smooth from place to place, so the puddle's edge wanders gently
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) stopK[j * N + i] = 0.0072 + 0.0004 * Math.sin(i * 0.2 + ph[0]) * Math.cos(j * 0.23 + ph[1]); // the thick white holds a mound
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) stop[j * N + i] = 0.0024 + 0.0011 * (Math.sin(i * 0.31 + ph[0]) * Math.cos(j * 0.27 + ph[1]) + 0.6 * Math.sin((i + j) * 0.53 + ph[2]) * Math.sin((i - j) * 0.41 + ph[3])) + 0.0009 * Math.sin(i * 1.3 + ph[1] * 3) * Math.sin(j * 1.1 + ph[2] * 3); /* finer roughness lets the thin white run out in fingers */
    const endFirst = d.out === 'splat' ? false : !!d.endFirst;
    const impactLocal = endFirst ? new THREE.Vector3(0, -EGG_L / 2, 0) : new THREE.Vector3(-eggRadius(0.004), 0.004, 0);
    egg = buildEgg(R, impactLocal); scene.add(egg.group);
    egg.landQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, R() * 6.28, endFirst ? (R() - 0.5) * 0.25 : Math.PI / 2 + (R() - 0.5) * 0.2, 'YXZ'));
    egg.spinQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(R() * 0.8, R() * 0.8, R() * 0.8));
    const yolkIn = new THREE.Vector3(0, -0.003, 0); yolk.position.copy(yolkIn); yolk.scale.set(1, 0.95, 1); egg.group.add(yolk); yolk.visible = false;
    S = { d, R, t: Math.max(0, d.ti - Math.sqrt(2 * 0.42 / G)), impacted: false, endFirst, impactLocal, shake: 0, tip: 0, yolkFree: false, yv: new THREE.Vector3(), outlet: null, srcLeft: 0, done: false };
    drawFluid(); place(); }
  function place() { const d = S.d, z = Math.max(0, d.h - 0.5 * G * S.t * S.t); const k = Math.min(1, S.t / Math.max(0.05, d.ti)); // falling: it turns slowly toward how it lands
    const q = egg.spinQ.clone().slerp(egg.landQ, 0.6 + 0.4 * k); egg.group.quaternion.copy(q); egg.group.updateMatrixWorld(true);
    const low = egg.impactLocal = S.impactLocal.clone().applyQuaternion(q); egg.group.position.set(0, z - low.y, 0); }

  function impact() { const d = S.d, R = S.R; S.impacted = true; S.shake = d.out === 'whole' ? 0.3 : 1; egg.group.updateMatrixWorld(true);
    if (d.out === 'splat') { // the membrane tears: the shell comes apart and its pieces fly; most of the white and the yolk land at once
      // Real torn eggs (the owner's pan, 2026-12-03, and her squeeze tests) don't scatter: the membrane tears along the break and stays joined at the
      // far end, so the shell opens as two halves on a hinge. The crushed spot where it hit stays stuck to its half; only one to three small chips come loose.
      egg.group.updateMatrixWorld(true); const axis = new THREE.Vector3(0, 1, 0), il = S.impactLocal.clone(), across = new THREE.Vector3().crossVectors(axis, il.lengthSq() > 1e-8 ? il.clone().normalize() : new THREE.Vector3(1, 0, 0));
      if (across.lengthSq() < 1e-6) across.set(1, 0, 0); across.normalize().applyAxisAngle(il.clone().normalize(), (R() - 0.5) * 0.8); // the break runs through where it hit
      const halves = [new THREE.Group(), new THREE.Group()], members = [[], []], chips = [];
      for (const p of egg.list) { const small = p.size < 60; if (p.near < 0.012 && small && chips.length < 1 + Math.floor(R() * 3) && R() < 0.5) { chips.push(p); continue; } members[p.home.dot(across) >= 0 ? 0 : 1].push(p); }
      const hingeLocal = il.clone().multiplyScalar(-1).normalize().multiplyScalar(EGG_L * 0.42); // the hinge: the far end from the blow, where the membrane held
      for (let k = 0; k < 2; k++) { if (!members[k].length) continue; const H = halves[k], c = new THREE.Vector3(); members[k].forEach((p) => c.add(p.home)); c.multiplyScalar(1 / members[k].length);
        H.position.copy(egg.group.localToWorld(c.clone())); H.quaternion.copy(egg.group.getWorldQuaternion(new THREE.Quaternion())); scene.add(H);
        const verts = [], samp = []; let rad = 0;
        for (const p of members[k]) { const off = p.piece.position.clone().sub(c); egg.group.remove(p.piece); H.add(p.piece); p.piece.position.copy(off);
          p.piece.updateMatrix(); for (let q = 0; q < p.verts.length; q += 3) { const v = new THREE.Vector3(p.verts[q], p.verts[q + 1], p.verts[q + 2]).applyMatrix4(p.piece.matrix); verts.push(v.x, v.y, v.z); rad = Math.max(rad, v.length()); }
          for (const q of p.samp) samp.push(q.clone().applyMatrix4(p.piece.matrix)); }
        const out = c.clone().sub(il).normalize(), wOut = egg.group.localToWorld(c.clone().add(out.multiplyScalar(0.01))).sub(H.position).setY(0).normalize(), sp = (0.04 + R() * 0.06) * Math.sqrt(Math.min(2, d.h));
        const spine = il.clone().normalize().cross(across).normalize(), qW = egg.group.getWorldQuaternion(new THREE.Quaternion()), spineW = spine.clone().applyQuaternion(qW), arm = c.clone().sub(hingeLocal).applyQuaternion(qW), side = across.clone().applyQuaternion(qW).multiplyScalar(k ? -1 : 1);
        const open = spineW.clone().cross(arm).dot(side) > 0 ? 1 : -1, w0 = spineW.multiplyScalar(open * (5 + R() * 4)); /* each half swings open about the hinge, like a clamshell */
        pieces.push({ piece: H, verts, samp, rad, near: 1, size: verts.length / 9, half: k, hinge: hingeLocal.clone().sub(c), v: wOut.multiplyScalar(sp).add(new THREE.Vector3(0, 0.05 + R() * 0.08, 0)), w: w0 }); }
      for (const p of chips) { const wp = p.piece.getWorldPosition(new THREE.Vector3()), wq = p.piece.getWorldQuaternion(new THREE.Quaternion()); egg.group.remove(p.piece); scene.add(p.piece); p.piece.position.copy(wp); p.piece.quaternion.copy(wq);
        const dir = new THREE.Vector3(wp.x, 0, wp.z); if (dir.length() < 1e-4) dir.set(R() - 0.5, 0, R() - 0.5); dir.normalize(); const sp = (0.12 + R() * 0.25) * Math.sqrt(Math.min(2, d.h));
        p.v = dir.multiplyScalar(sp).add(new THREE.Vector3(0, 0.08 + R() * 0.2, 0)); p.w = new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).multiplyScalar(25); pieces.push(p); }
      S.hinge = pieces.filter((p) => p.half !== undefined).length === 2;
      scene.remove(egg.group); depositBoth(0, 0, 33e-6 * 0.62, 0.018); streaks(0, 0, 33e-6 * 0.13, R); S.srcLeft = 33e-6 * 0.25; S.outlet = new THREE.Vector3(0, 0, 0); S.srcT = 0.25;
      yolk.visible = true; scene.add(yolk); yolk.position.set(0.004, 0.012, -0.004); S.yolkFree = true; S.yv.set((R() - 0.5) * 0.15, 0, (R() - 0.5) * 0.15);
      for (let k = 0; k < 16; k++) { const a = R() * 6.28, sp = 0.4 + R() * 1.0; dropsState.push({ p: new THREE.Vector3(0, 0.006, 0), v: new THREE.Vector3(Math.cos(a) * sp, 0.4 + R() * 0.9, Math.sin(a) * sp), r: 0.0015 + R() * 0.0025, live: true }); } }
    else { // smash, crack or dent: the shell stays one thing; the cells by the impact are pushed in (the membrane holds them, a crumpled net)
      const crush = d.out === 'smash' ? 0.013 : d.out === 'whole' ? 0 : 0.0006;
      for (const p of egg.list) { if (p.near > (d.out === 'smash' ? 0.026 : 0.014)) continue; const inward = p.home.clone().multiplyScalar(-1).normalize(), k = crush * (0.4 + 0.6 * R()) * Math.max(0, 1 - p.near / 0.024);
        p.piece.position.copy(p.home).add(inward.multiplyScalar(k)); p.piece.rotation.set((R() - 0.5) * k * 70, (R() - 0.5) * k * 70, (R() - 0.5) * k * 70); }
      if (d.out === 'smash') { yolk.visible = true; { const il = S.impactLocal.clone().applyQuaternion(egg.group.quaternion).add(egg.group.position); streaks(il.x, il.z, 2.5e-6, R); } S.srcLeft = (d.yolkOut ? 30.5e-6 : 17.5e-6); S.srcT = 1.3; const b = (S.R() - 0.5) * 0.9, sg = S.R() < 0.5 ? -1 : 1; S.tipAxis = new THREE.Vector3(Math.sin(b), 0, Math.cos(b)).multiplyScalar(sg); } // it falls to one side, so you see its crushed end side-on
      if (d.out === 'cracked') { S.srcLeft = 2.5e-6; S.srcT = 3; }
      S.bounce = d.out === 'whole' || d.out === 'dented' ? 0.25 * Math.sqrt(2 * G * d.h) : 0; S.by = 0; } }

  function step(dt) { if (!S) return; const d = S.d; S.t += dt; const tau = S.t - d.ti;
    if (!S.impacted) { place(); if (tau >= 0) impact(); return; }
    // the egg after impact: smashed ones tip onto their side; whole ones bounce once
    if (d.out !== 'splat') { const g = egg.group;
      if (d.out === 'smash' && S.endFirst) { S.tip = Math.min(1, S.tip + dt / 0.35); const th = (1 - Math.cos(Math.PI * S.tip)) / 2 * (Math.PI / 2 - 0.05);
        const tq = new THREE.Quaternion().setFromAxisAngle(S.tipAxis, -th); /* the top falls away from you, the crushed end swings toward you */ g.quaternion.copy(tq.multiply(egg.landQ)); }
      if (d.out === 'smash' && !S.endFirst) { S.roll = Math.min(1, (S.roll || 0) + dt / 0.5); const ax = new THREE.Vector3(0, 1, 0).applyQuaternion(egg.landQ);
        if (S.rollSign === undefined) { const tq = new THREE.Quaternion().setFromAxisAngle(ax, 1).multiply(egg.landQ); S.rollSign = S.impactLocal.clone().applyQuaternion(tq).z > 0 ? 1 : -1; } // roll the crack toward you
        const r = S.rollSign * (1 - Math.cos(Math.PI * S.roll)) / 2 * 1.1; // a side-landed egg rocks over a little, showing its crack
        g.quaternion.copy(new THREE.Quaternion().setFromAxisAngle(ax, r).multiply(egg.landQ)); }
      if (S.bounce) { S.by += S.bounce * dt; S.bounce -= G * dt; if (S.by < 0) { S.by = 0; S.bounce = Math.abs(S.bounce) > 0.2 ? -S.bounce * 0.3 : 0; } }
      g.updateMatrixWorld(true); let low = 1e9; const v = new THREE.Vector3(); for (const p of egg.list) { const a = p.verts; for (let k = 0; k < a.length; k += 27) { v.set(a[k], a[k + 1], a[k + 2]).applyMatrix4(p.piece.matrixWorld); low = Math.min(low, v.y); } }
      g.position.y += -low + (S.by || 0); g.updateMatrixWorld(true);
      if (S.srcLeft > 0) { const end = S.impactLocal.clone().multiplyScalar(1.05); S.outlet = g.localToWorld(end); } }
    // the white still coming out: in gulps, as a smashed egg does
    if (S.srcLeft > 0 && S.outlet) { const rate = S.srcLeft / S.srcT * (1 + 0.8 * Math.sin(tau * 2 * Math.PI * 2.5)), vol = Math.min(S.srcLeft, Math.max(0, rate) * dt); S.srcLeft -= vol; S.srcT = Math.max(0.05, S.srcT - dt * 0.5);
      const o = S.outlet, dir = new THREE.Vector3(o.x, 0, o.z).normalize(); depositBoth(o.x + dir.x * 0.012, o.z + dir.z * 0.012, vol, 0.017); }
    flow(dt); flow(dt, hk, stopK, NU_THICK); drawFluid();
    // the yolk: inside, sliding out, or slumping if its sac burst
    if (d.out === 'smash' && d.yolkOut && !S.yolkFree && tau > 0.3) { const wp = yolk.getWorldPosition(new THREE.Vector3()); egg.group.remove(yolk); scene.add(yolk); yolk.position.copy(wp); S.yolkFree = true; const o = S.outlet || wp; S.yv.set(o.x - wp.x, 0, o.z - wp.z).normalize().multiplyScalar(0.12); }
    if (S.yolkFree) { yolk.position.x += S.yv.x * dt; yolk.position.z += S.yv.z * dt; S.yv.multiplyScalar(Math.exp(-dt * 4)); const base = hAt(yolk.position.x, yolk.position.z);
      const burst = d.yolkBurst ? Math.min(1, Math.max(0, tau - 0.05) / 0.9) : 0, jig = d.yolkBurst ? 0 : 0.12 * Math.exp(-tau / 0.35) * Math.sin(26 * tau);
      yolk.scale.set(1 + 0.45 * burst + jig, Math.max(0.3, 0.74 - 0.42 * burst - jig), 1 + 0.38 * burst + jig); /* a burst yolk slumps; it is too thick to run far */ yolk.position.y = Math.max(0, base * 0.5) + 0.0165 * yolk.scale.y * 0.95; }
    // shell pieces flying and settling
    const v = new THREE.Vector3(); for (const p of pieces) { if (p.rest) continue; p.v.y -= G * dt; p.piece.position.addScaledVector(p.v, dt); const ang = p.w.length(); if (ang > 1e-4) p.piece.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(p.w.clone().normalize(), ang * dt));
      p.piece.updateMatrixWorld(true); let low = 1e9; for (let k = 0; k < p.verts.length; k += 18) { v.set(p.verts[k], p.verts[k + 1], p.verts[k + 2]).applyMatrix4(p.piece.matrixWorld); low = Math.min(low, v.y); }
      if (low < 0) { p.piece.position.y -= low; if (p.v.y < 0) p.v.y = -p.v.y * 0.25; p.v.x *= 0.6; p.v.z *= 0.6; p.w.multiplyScalar(0.55); if (Math.abs(p.v.y) < 0.03 && Math.hypot(p.v.x, p.v.z) < 0.02) p.rest = true; } }
    for (let it = 0; it < 5; it++) contacts(); /* quarter steps were tried too: no fewer crossings, and slower */

    // droplets: thrown out, and where they land they become a little more puddle
    let n = 0; const m = new THREE.Matrix4(); for (const q of dropsState) { if (!q.live) continue; q.v.y -= G * dt; q.p.addScaledVector(q.v, dt); if (q.p.y <= 0) { q.live = false; deposit(q.p.x, q.p.z, 4.2 * q.r ** 3, 0.003); continue; }
      m.compose(q.p, new THREE.Quaternion(), new THREE.Vector3(q.r, q.r, q.r)); drops.setMatrixAt(n++, m); } drops.count = n; drops.instanceMatrix.needsUpdate = true;
    S.shake = Math.max(0, S.shake - dt * 12); if (tau > 3.2) S.done = true; }

  // pieces touch each other and the yolk: nothing passes through anything. Each piece is a cloud of points on its own surface, each a little ball as
  // thick as a shell is likely to look (2 mm); where two clouds overlap, the pieces are pushed apart and stop moving into each other.
  const RS = 0.0018, CELL = 2 * RS;
  function contacts() { if (!pieces.length) return; const n = pieces.length, P = [], grid = new Map(), key = (x, y, z) => x * 73856093 ^ y * 19349663 ^ z * 83492791;
    for (let i = 0; i < n; i++) { const p = pieces[i]; p.piece.updateMatrixWorld(true); for (const q of p.samp) { const w = q.clone().applyMatrix4(p.piece.matrixWorld); const gx = Math.floor(w.x / CELL), gy = Math.floor(w.y / CELL), gz = Math.floor(w.z / CELL);
        const e = { w, i, gx, gy, gz }; P.push(e); const k = key(gx, gy, gz); (grid.get(k) || grid.set(k, []).get(k)).push(e); } }
    const deepest = new Map(); // for each pair of pieces, their deepest overlap
    for (const e of P) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) { const cell = grid.get(key(e.gx + dx, e.gy + dy, e.gz + dz)); if (!cell) continue;
      for (const f of cell) { if (f.i <= e.i) continue; const d = e.w.distanceTo(f.w); if (d >= 2 * RS) continue; const pk = e.i * 1000 + f.i, cur = deepest.get(pk); if (!cur || d < cur.d) deepest.set(pk, { d, a: e.w, b: f.w, i: e.i, j: f.i }); } }
    for (const c of deepest.values()) { const A = pieces[c.i], B = pieces[c.j]; /* the deepest overlap of each pair (several at once made the big halves jitter: tested, 16 of 90 drops against 4) */ const nrm = c.a.clone().sub(c.b); if (nrm.lengthSq() < 1e-12) nrm.copy(A.piece.position).sub(B.piece.position); if (nrm.lengthSq() < 1e-12) nrm.set(0, 1, 0); nrm.normalize(); const pen = 2 * RS - c.d;
      const ma = A.rest ? 0.2 : 1, mb = B.rest ? 0.2 : 1, tot = ma + mb; A.piece.position.addScaledVector(nrm, pen * ma / tot); B.piece.position.addScaledVector(nrm, -pen * mb / tot);
      const vn = A.v.clone().sub(B.v).dot(nrm); if (vn < 0) { const jn = -1.15 * vn / tot; A.v.addScaledVector(nrm, jn * ma); B.v.addScaledVector(nrm, -jn * mb); A.w.multiplyScalar(0.85); B.w.multiplyScalar(0.85); }
      if (pen > 0.0004) { if (A.rest) A.rest = false; if (B.rest) B.rest = false; } }
    if (S && S.hinge) { const H = pieces.filter((p) => p.half !== undefined); const a = H[0].hinge.clone().applyMatrix4(H[0].piece.matrixWorld), b = H[1].hinge.clone().applyMatrix4(H[1].piece.matrixWorld), d = a.distanceTo(b);
      if (d > 0.003) { const nrm = b.clone().sub(a).normalize(), pull = (d - 0.003) / 2; H[0].piece.position.addScaledVector(nrm, pull); H[1].piece.position.addScaledVector(nrm, -pull); // the membrane at the hinge holds the halves together
        const rel = H[1].v.clone().sub(H[0].v).dot(nrm); if (rel > 0) { H[0].v.addScaledVector(nrm, rel / 2); H[1].v.addScaledVector(nrm, -rel / 2); } H[0].rest = H[1].rest = false; } }
    if (yolk.visible && yolk.parent === scene) { const c = yolk.position, R = 0.0165, sc = yolk.scale; // the yolk is far heavier than a piece of shell: the piece gives way
      const worst = new Map(); for (const e of P) { const q = e.w, u = new THREE.Vector3((q.x - c.x) / (R * sc.x), (q.y - c.y) / (R * sc.y), (q.z - c.z) / (R * sc.z)), L = u.length(), lim = 1 + RS / (R * Math.min(sc.x, sc.y, sc.z));
        if (L < lim && (!worst.has(e.i) || L < worst.get(e.i).L)) worst.set(e.i, { L, u, lim }); }
      for (const [i, wv] of worst) { const Pc = pieces[i], nrm = new THREE.Vector3(wv.u.x / sc.x, wv.u.y / sc.y, wv.u.z / sc.z).normalize(), pen = (wv.lim - wv.L) * R * Math.min(sc.x, sc.y, sc.z);
        Pc.piece.position.addScaledVector(nrm, pen); const vn = Pc.v.dot(nrm); if (vn < 0) Pc.v.addScaledVector(nrm, -1.1 * vn); Pc.w.multiplyScalar(0.8); Pc.rest = false; } } }
  function frame() { const k = S ? S.shake : 0; cam.position.copy(camBase).add(new THREE.Vector3((Math.random() - 0.5) * 0.002 * k, (Math.random() - 0.5) * 0.002 * k, 0)); cam.lookAt(0, 0.012, 0); renderer.render(scene, cam); }
  function resize() { const w = container.clientWidth || 600, hh = container.clientHeight || w; renderer.setSize(w, hh, false); cam.aspect = w / hh; cam.updateProjectionMatrix(); }
  resize();
  function overlaps() { // for checking: shell surfaces that pass through each other, and points of shell inside the yolk
    const pts = pieces.map((p) => { p.piece.updateMatrixWorld(true); const o = []; for (let k = 0; k < p.verts.length; k += 9) o.push(new THREE.Vector3(p.verts[k], p.verts[k + 1], p.verts[k + 2]).applyMatrix4(p.piece.matrixWorld)); return o; });
    let pairs = 0, inYolk = 0; const detail = []; for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) { if (pieces[i].half !== undefined && pieces[j].half !== undefined) continue; /* the two halves meet along their crack by design */ let hit = false; for (const a of pts[i]) { for (const b of pts[j]) if (a.distanceTo(b) < 0.0008) { hit = true; break; } if (hit) break; } if (hit) { pairs++;
      // a real crossing has surface on both sides of the other piece; a touch has the pieces' bodies apart: compare how far apart their centres are with their sizes
      detail.push({ centres_mm: +(pieces[i].piece.position.distanceTo(pieces[j].piece.position) * 1000).toFixed(1), sizes_mm: [+(pieces[i].rad * 1000).toFixed(1), +(pieces[j].rad * 1000).toFixed(1)], resting: [!!pieces[i].rest, !!pieces[j].rest] }); } }
    if (yolk.visible && yolk.parent === scene) { const c = yolk.position, R = 0.0165, sc = yolk.scale; for (const P of pts) for (const q of P) if (((q.x - c.x) / (R * sc.x)) ** 2 + ((q.y - c.y) / (R * sc.y)) ** 2 + ((q.z - c.z) / (R * sc.z)) ** 2 < 0.9) inYolk++; }
    return { pieces: pieces.length, crossingPairs: pairs, shellPointsInsideYolk: inYolk, detail }; }
  return { overlaps, start, step, frame, resize, state: () => S, canvas: renderer.domElement, dispose: () => { renderer.dispose(); container.innerHTML = ''; } };
}
