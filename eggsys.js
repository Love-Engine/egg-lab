// Egg Lab: the egg as ONE system (prototype, 2026-12-03). Asked for by the owner: "the egg shell acts like it stays together when impacted until being
// torn apart". Built the way laminated safety glass and tearing cloth are simulated:
//   - the shell is stiff plates. Before it breaks it is one plate; a blow splits it into plates along crack lines (each plate stays rigid);
//   - the membrane under it bonds the plates together where they meet: a tearable link (a position-based constraint, as in cloth that tears).
//     Cracked plates hinge on it; it only tears when it is stretched too far;
//   - the contents are a fixed volume of liquid inside the skin, pushing out (a volume constraint). When the membrane tears, liquid leaves
//     through the opening at the speed its pressure and depth give it, and onto the floor as the same spreading white as the drop page.
// Nothing decides the outcome by a rule: whole, cracked, oozing or opened comes out of the impact. Numbers marked ASSUMED are set to match the
// owner's squeeze tests and pan photo, not measured.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const G = 9.81, EGG_L = 0.057, EGG_B = 0.044, EGG_W = 0.003;
const NU = 0.0116 / 1134.1, RHO = 1034; /* egg white viscosity from the engine's Melange egg_white; density of the contents ASSUMED */
const N = 64, EXT = 0.26, DX = EXT / N, H_CAP = 0.004, NU_THICK = NU * 25, THICK_SHARE = 0.6;
export const VERSION = 'one-system egg, build 9 (2026-12-03 14:25)';
export const P = {
  mass: 0.058,          /* a large egg, kg (ASSUMED) */
  shellShare: 0.11,     /* shell and membrane, share of the mass (ASSUMED) */
  yolkMass: 0.017, yolkR: 0.0165,
  vCrack: 0.77,         /* impact speed that cracks the shell, m/s: a 3 cm drop, as on the drop page (ASSUMED) */
  bondK: 5000,          /* membrane link stiffness, N/m, one link per shared point along a crack (ASSUMED: 70 um membrane, ~20 MPa) */
  /* the membrane after the shell breaks is a loose bag, not a spring (the owner, 2026-12-03): pieces may drift apart a little with nothing pulling
     them back; past that the membrane holds them as one collection, peeling off the shell edges if pulled hard. It is torn by cutting: where a
     piece's edge steps past its neighbour's (pushed in or out across the membrane, like a blade through thin latex), or when stretched very far */
  slack: 0,             /* the membrane starts taut and stuck to the shell (it carries the pressure); gaps open only by peeling, and a gap once opened is never pulled shut */
  shellT: 0.0004,       /* shell thickness: neighbouring edges butt against each other and can't slide past by more than this, m (ASSUMED) */
  cutF: 0.05,           /* an edge shoved past its neighbour harder than this, per link, punctures the membrane there, N (ASSUMED; swept) */
  peelF: 0.1,           /* force at which the membrane peels away from the shell's edge instead of holding, N per link (ASSUMED) */
  tearGap: 0.02,        /* stretched across a gap this far, it tears even without a cut, m (ASSUMED) */
  leakW: 0.0005,        /* a torn spot still leaks through the crack over it when the plates close back: the width it leaks through, m (ASSUMED) */
  cd: 0.6,              /* discharge coefficient of the opening (ASSUMED, a sharp-edged hole) */
  rebound: 0.05,        /* a raw egg barely leaves the floor after landing: the whole egg's upward speed is held under this share of its landing speed for 0.3 s (ASSUMED; a guard, as the solver can turn the liquid's fall into a jump) */
  impactIters: 2,
  volSoft: 0,           /* the shell, membrane and air pocket give a little, so the liquid's push builds over a few ms rather than in one step (ASSUMED) */
  shellDamp: 20,        /* the shell's own damping once empty: friction in the torn, peeled membrane holding the pieces (ASSUMED) */
  slosh: 60,            /* how fast the liquid's own motion inside dies away, per second: a raw egg barely rebounds and soon stops rolling (ASSUMED) */
  /* the white is not a plain liquid. Measured: fresh whole egg white is a power-law fluid, stress = k * rate^n with n = 0.31, k = 2.1 Pa s^n at 20 C,
     from 0.1 to 300 per second (Egg-speriments, arXiv 2202.10243); hen albumen n = 0.17 in another survey (Foods 2021, 10, 3130). The gel is
     ovomucin's network, which is in the thick white, so the thick white takes the measured law (ASSUMED) and the thin white stays the engine's
     plain 0.0116 Pa s. Past 300 per second (outside what was measured) the thick white is held at its viscosity there (ASSUMED) */
  thickK: 2.1, thickN: 0.31, rateMax: 300,
  rateMin: 0.001,       /* the law is carried on below the slowest measured rate (0.1 per second) to here, so a resting heap barely creeps (ASSUMED) */
  whiteG: 50,           /* the thick white's springiness, Pa (ASSUMED: set so a heap of it stands about 5 mm, as in the owner's pan photo; not measured) */
  whiteBreak: 1.8,      /* a strand of thick white snaps when pulled to this many times the length it has settled to (ASSUMED) */
  whiteN: 420,
  yolkK: 1.3594, yolkN: 0.8632, /* hen yolk is close to a plain liquid: k = 1.36 Pa s^n, n = 0.86, measured (Foods 2021, 10, 3130) */
  yolkBurstF: 25,       /* the yolk's membrane bursts when the yolk is stopped harder than this, N (ASSUMED: about from 60 cm; the owner's end-on squeeze burst a yolk at 44 N on the whole egg) */
  tetherMax: 0.06,      /* thick white lets go of the yolk only when pulled this far from it, m (ASSUMED: it clings) */          /* how many pieces the thick white is made of */
  wall: 0.0004,          /* shell and membrane thickness: the length of the slit the white oozes through, m (ASSUMED) */
  /* the physics always moves in the same small steps, whatever the screen's frame rate: bigger steps made the shell and membrane stiffer, so on a
     slow phone (30 frames a second) nothing tore (found by the owner, 2026-12-03). A frame does at most maxSub steps; a phone that can't keep up
     sees the moment of impact in slight slow motion rather than a different egg */
  hStep: 1 / 1200, maxSub: 40, whiteStep: 1 / 360, detail: 13,
};

function eggRadius(y) { const L = EGG_L, B = EGG_B, w = EGG_W, q = (L * L - 4 * y * y) / (L * L + 8 * w * y + 4 * w * w); return q > 0 ? B / 2 * Math.sqrt(q) : 0; }
function rnd(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
function slateTexture() { const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#525860' : '#4c525a'; g.fillRect(i * 256, j * 256, 256, 256);
    for (let k = 0; k < 900; k++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${Math.random() * 0.05})`; g.fillRect(i * 256 + Math.random() * 256, j * 256 + Math.random() * 256, 2 + Math.random() * 3, 1 + Math.random() * 2); } }
  g.fillStyle = '#33373c'; for (const v of [0, 256]) { g.fillRect(v, 0, 5, 512); g.fillRect(0, v, 512, 5); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 4); t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; return t; }

/* the egg's surface, once: a sphere of evenly spread points pulled into the egg's shape (y is the long axis) */
function eggMesh(detail) {
  let g = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g, 1e-6);
  const pa = g.attributes.position, n = pa.count, rest = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) { const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i), yy = y * EGG_L / 2, s = Math.sqrt(Math.max(1e-12, 1 - y * y)), r = eggRadius(yy) / s;
    rest[i * 3] = x * r; rest[i * 3 + 1] = yy; rest[i * 3 + 2] = z * r; }
  const tris = Uint32Array.from(g.index.array); let el = 0; for (let t = 0; t < tris.length; t += 3) { const a = tris[t], b = tris[t + 1]; el += Math.hypot(rest[a * 3] - rest[b * 3], rest[a * 3 + 1] - rest[b * 3 + 1], rest[a * 3 + 2] - rest[b * 3 + 2]); }
  return { n, rest, tris, edge: el / (tris.length / 3) };
}
function volumeOf(x, tris) { let V = 0; for (let t = 0; t < tris.length; t += 3) { const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
  V += x[a] * (x[b + 1] * x[c + 2] - x[b + 2] * x[c + 1]) - x[a + 1] * (x[b] * x[c + 2] - x[b + 2] * x[c]) + x[a + 2] * (x[b] * x[c + 1] - x[b + 1] * x[c]); } return V / 6; }

export function createEggSystem(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05; renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement); renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;border-radius:16px';
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x3d4148);
  const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.55;
  const cam = new THREE.PerspectiveCamera(32, 1, 0.01, 5); const el = 40 * Math.PI / 180, dist = 0.4; const camBase = new THREE.Vector3(0, Math.sin(el) * dist, Math.cos(el) * dist);
  cam.position.copy(camBase); cam.lookAt(0, 0.012, 0);
  scene.add(new THREE.HemisphereLight(0xdfe7f0, 0x2a2622, 0.5));
  const sun = new THREE.DirectionalLight(0xfff3e2, 2.4); sun.position.set(-0.25, 0.6, 0.15); sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -0.4, right: 0.4, top: 0.4, bottom: -0.4, near: 0.05, far: 2 }); sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 5; sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.005; scene.add(sun);
  const rim = new THREE.DirectionalLight(0xeef4ff, 0.5); rim.position.set(0.05, 0.35, -0.6); scene.add(rim);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2), new THREE.MeshStandardMaterial({ map: slateTexture(), roughness: 0.6, metalness: 0 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);

  const shellOut = new THREE.MeshPhysicalMaterial({ color: 0xe3d2b2, roughness: 0.6, sheen: 0.2, sheenColor: 0xffffff, side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const shellIn = new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.85, side: THREE.BackSide });
  const membraneMat = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.5, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
  const crackMat = new THREE.LineBasicMaterial({ color: 0x5a4a36, transparent: true, opacity: 0.9 });
  const yolkMat = new THREE.MeshPhysicalMaterial({ color: 0xf29a12, roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.4, envMapIntensity: 0.6 });
  const dropMat = new THREE.MeshPhysicalMaterial({ color: 0xf2f2ea, roughness: 0.03, transparent: true, opacity: 0.38, envMapIntensity: 2.6, clearcoat: 1 });

  /* ---------- the white on the floor: the same thin-film flow as the drop page ---------- */
  const h = new Float32Array(N * N), stop = new Float32Array(N * N), hk = new Float32Array(N * N), stopK = new Float32Array(N * N);
  const hData = new Uint16Array(N * N * 4), hTex = new THREE.DataTexture(hData, N, N, THREE.RGBAFormat, THREE.HalfFloatType); const hy = new Float32Array(N * N), hys = new Float32Array(N * N); /* r: all, g: thick white, b: burst yolk */
  hTex.magFilter = hTex.minFilter = THREE.LinearFilter; hTex.needsUpdate = true;
  const fluidMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false,
    uniforms: { hTex: { value: hTex }, texel: { value: 1 / N }, cellM: { value: DX }, sunDir: { value: new THREE.Vector3(-0.25, 0.6, 0.15).normalize() }, rimDir: { value: new THREE.Vector3(0.05, 0.35, -0.6).normalize() } },
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform sampler2D hTex; uniform float texel, cellM; uniform vec3 sunDir, rimDir; varying vec2 vUv; varying vec3 vW;
      float H(vec2 u){ return texture2D(hTex, u).r; } float K(vec2 u){ return texture2D(hTex, u).g; } float Yk(vec2 u){ return texture2D(hTex, u).b; }
      void main(){ float hh = H(vUv); float a = smoothstep(0.55, 1.05, hh); if (a < 0.01) discard;
        float sx = (H(vUv + vec2(texel,0.)) - H(vUv - vec2(texel,0.))) * 0.001 / (2.0*cellM) * 2.2, sz = (H(vUv - vec2(0.,texel)) - H(vUv + vec2(0.,texel))) * 0.001 / (2.0*cellM) * 2.2;
        vec3 n = normalize(vec3(-sx, 1.0, -sz)), V = normalize(cameraPosition - vW), r = reflect(-V, n);
        float fres = 0.025 + 0.975 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
        vec3 sky = mix(vec3(0.30,0.32,0.36), vec3(0.92,0.95,1.0), smoothstep(-0.05, 0.7, r.y));
        float spec = pow(max(dot(r, sunDir), 0.0), 220.0) * 3.0 + pow(max(dot(r, rimDir), 0.0), 120.0) * 1.6;
        float milk = clamp(hh / 9.0 + K(vUv) / 5.0, 0.06, 0.72); /* thick white is cloudy, not glassy */ float yf = clamp(Yk(vUv) / max(hh, 0.001) * 1.6, 0.0, 1.0); vec3 body = mix(vec3(0.95, 0.95, 0.9), vec3(0.93, 0.52, 0.07), yf); milk = mix(milk, 0.95, yf); /* burst yolk streaks through it */
        vec3 col = body * milk + sky * fres * 1.4 + vec3(spec); float alpha = a * clamp(milk + fres * 1.2 + spec, 0.0, 0.96);
        gl_FragColor = vec4(col / max(alpha, 0.001) * a, alpha); }` });
  const fluidGeo = new THREE.PlaneGeometry(EXT, EXT); fluidGeo.rotateX(-Math.PI / 2);
  const fluid = new THREE.Mesh(fluidGeo, fluidMat); fluid.position.y = 0.0006; fluid.renderOrder = 2; scene.add(fluid);
  const cell = (x, z) => { const i = Math.floor((x + EXT / 2) / DX), j = Math.floor((z + EXT / 2) / DX); return i >= 0 && j >= 0 && i < N && j < N ? j * N + i : -1; };
  const hAt = (x, z) => { const c = cell(x, z); return c < 0 ? 0 : h[c] + hk[c] + hy[c]; };
  function deposit(x, z, vol, radius, arr = h) { let wsum = 0; const ws = []; const i0 = Math.max(0, Math.floor((x - 3 * radius + EXT / 2) / DX)), i1 = Math.min(N - 1, Math.floor((x + 3 * radius + EXT / 2) / DX)), j0 = Math.max(0, Math.floor((z - 3 * radius + EXT / 2) / DX)), j1 = Math.min(N - 1, Math.floor((z + 3 * radius + EXT / 2) / DX));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const cx = (i + 0.5) * DX - EXT / 2, cz = (j + 0.5) * DX - EXT / 2, d2 = (cx - x) ** 2 + (cz - z) ** 2; if (d2 < 9 * radius * radius) { const w = Math.exp(-d2 / (radius * radius)); ws.push([j * N + i, w]); wsum += w; } }
    if (!wsum) { const c = cell(x, z); if (c >= 0) arr[c] += vol / (DX * DX); return; } for (const [c, w] of ws) arr[c] += vol * w / wsum / (DX * DX); }
  const depositBoth = (x, z, vol, r) => { deposit(x, z, vol * THICK_SHARE, r * 0.8, hk); deposit(x, z, vol * (1 - THICK_SHARE), r * 1.2, h); };
  const streak = (x, z, vol, a, len) => { for (let q = 1; q <= 8; q++) { const d = len * q / 8; deposit(x + Math.cos(a) * d, z + Math.sin(a) * d, vol / 8, 0.0035); } };
  const fxA = new Float32Array(N * N), fzA = new Float32Array(N * N);
  /* a film of thickness h on the floor, pushed by the slope of its surface. Plain liquid: flux = g h^3/(3 nu) * slope. Power-law liquid (the thick
     white): the shear rate at the floor is (rho g h slope / k)^(1/n) and flux = n/(2n+1) * h^2 * that rate. Shear-thinning makes a steep edge run
     and a gentle mound stand still: the thick white holds its heap by its own law, not by a rule */
  const etaMinThick = () => P.thickK * Math.pow(P.rateMax, P.thickN - 1);
  function fluxOf(hm, dh, nu) { if (nu) return G * hm * hm * hm / (3 * nu) * dh / DX;
    const sl = Math.abs(dh) / DX, tau = RHO * G * hm * sl; let rate = Math.pow(tau / P.thickK, 1 / P.thickN);
    const q = rate > P.rateMax ? RHO * G * hm * hm * hm * sl / (3 * etaMinThick()) : P.thickN / (2 * P.thickN + 1) * hm * hm * rate; return Math.sign(dh) * q; }
  function flow(dtFrame, F = h, ST = stop, nu = NU) { let t = 0, steps = 0;
    const flux = (a, b) => { const ha = F[a], hb = F[b]; if (ha === hb) return 0; const lc = ha > hb ? b : a, lo = Math.min(ha, hb), hi = Math.max(ha, hb);
      if (lo < 1e-5 && hi < ST[lc]) return 0; const hm = Math.min((ha + hb) / 2, H_CAP); return fluxOf(hm, ha - hb, nu) * DX; };
    while (t < dtFrame && steps < 140) { fxA.fill(0); fzA.fill(0);
      for (let j = 0; j < N; j++) for (let i = 0; i < N - 1; i++) { const a = j * N + i; fxA[a] = flux(a, a + 1); }
      for (let j = 0; j < N - 1; j++) for (let i = 0; i < N; i++) { const a = j * N + i; fzA[a] = flux(a, a + N); }
      let Dmax = 1e-12; for (let k = 0; k < N * N; k++) { const ax = k % N < N - 1 ? Math.abs(fxA[k]) / Math.max(1e-9, Math.abs(F[k] - F[k + 1])) : 0, az = k < N * (N - 1) ? Math.abs(fzA[k]) / Math.max(1e-9, Math.abs(F[k] - F[k + N])) : 0; Dmax = Math.max(Dmax, ax, az); }
      const dt = Math.min(dtFrame - t, 0.22 * DX * DX / Dmax);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * N + i; let dh = 0; if (i < N - 1) dh -= fxA[a]; if (i > 0) dh += fxA[a - 1]; if (j < N - 1) dh -= fzA[a]; if (j > 0) dh += fzA[a - N]; F[a] = Math.max(0, F[a] + dh * dt / (DX * DX)); }
      t += dt; steps++; } }
  const hs = new Float32Array(N * N), hks = new Float32Array(N * N), tmp = new Float32Array(N * N);
  function blur(A) { for (let pass = 0; pass < 2; pass++) { for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let s = 0, w = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue; const ww = (di ? 1 : 2) * (dj ? 1 : 2); s += A[jj * N + ii] * ww; w += ww; } tmp[j * N + i] = s / w; } A.set(tmp); } }
  function drawFluid() { for (let k = 0; k < N * N; k++) { hs[k] = h[k] + hk[k] + hy[k]; hks[k] = hk[k]; hys[k] = hy[k]; } blur(hks); blur(hs); blur(hys); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const o = ((N - 1 - j) * N + i) * 4, k = j * N + i; hData[o] = THREE.DataUtils.toHalfFloat(hs[k] * 1000); hData[o + 1] = THREE.DataUtils.toHalfFloat(hks[k] * 1000); hData[o + 2] = THREE.DataUtils.toHalfFloat(hys[k] * 1000); hData[o + 3] = 0; } hTex.needsUpdate = true; }

  /* ---------- the egg ---------- */
  const M = eggMesh(P.detail), V_REST = volumeOf(M.rest, M.tris);
  const yolk = new THREE.Mesh(new THREE.SphereGeometry(P.yolkR, 40, 28), yolkMat); yolk.castShadow = true; scene.add(yolk);

  /* ---------- the thick white: a soft body, not a puddle ----------
     Egg white is elastic as well as shear-thinning: it strings, pulls back, and holds together. Here the thick white is a few hundred small pieces
     joined by links, the membrane's method in a soft material: each link is a spring (from the springiness G) whose resting length slowly gives way
     to how it is being stretched (so it flows), at a rate set by the measured power law (fast stretching flows easily, slow stretching barely),
     and it snaps when pulled too far too fast. Pieces that touch join. On the floor it is drawn as the same glossy film; in the air as itself */
  const MAXW = 900, WX = new Float64Array(MAXW * 3), WP = new Float64Array(MAXW * 3), WV = new Float64Array(MAXW * 3);
  const whiteMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.12, transparent: true, opacity: 0.55, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.6 });
  const whiteBits = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 9), whiteMat, MAXW); whiteBits.count = 0; whiteBits.castShadow = true; whiteBits.frustumCulled = false; scene.add(whiteBits); const C_WHITE = new THREE.Color(0xf3f2ea), C_YOLK = new THREE.Color(0xf29a12); for (let i = 0; i < MAXW; i++) whiteBits.setColorAt(i, C_WHITE); /* colours on from the start, so the shader is built with them */
  let Wn = 0, Wl = [], Wset = new Map(), Wdeg = new Uint8Array(MAXW), Wk = new Uint8Array(MAXW), Yt = [], Ytset = new Set(), Wacc = 0, Wanchor = null, Wd0 = 0.0037, Wvp = 0, Wm = 0;
  function whiteReset() { Wdeg.fill(0); Wk.fill(0); Yt = []; Ytset = new Set(); Wn = 0; Wl = []; Wset = new Map(); Wacc = 0; Wanchor = null; whiteBits.count = 0; }
  function whiteInit(vol) { Wvp = vol / P.whiteN; Wd0 = Math.cbrt(Wvp); Wm = Wvp * RHO; }
  function link(i, j, rest) { const k = Math.min(i, j) * 1000 + Math.max(i, j); if (Wset.has(k) || Wdeg[i] >= 12 || Wdeg[j] >= 12) return; Wdeg[i]++; Wdeg[j]++; const L = { i, j, rest, prev: rest, broke: false }; Wset.set(k, L); Wl.push(L); }
  /* the thick white clings to the yolk: a tether from each piece that comes near it, at its natural place hugging the yolk */
  function tether(i) { if (Ytset.has(i) || Yt.length > 260 || E.yolk.burst) return; Ytset.add(i); Yt.push({ i, rest: P.yolkR + 0.6 * Wd0, prev: 0, broke: false }); }
  function linkNear(i) { for (let j = 0; j < Wn; j++) { if (j === i) continue; const d = Math.hypot(WX[i * 3] - WX[j * 3], WX[i * 3 + 1] - WX[j * 3 + 1], WX[i * 3 + 2] - WX[j * 3 + 2]); if (d < 1.4 * Wd0) link(i, j, Math.max(d, 0.85 * Wd0)); } } /* a new piece is part of the mass at once */
  function addPiece(x, y, z, vx, vy, vz, kind) { if (Wn >= MAXW) return -1; const i = Wn++; WX[i * 3] = x; WX[i * 3 + 1] = y; WX[i * 3 + 2] = z; WV[i * 3] = vx; WV[i * 3 + 1] = vy; WV[i * 3 + 2] = vz; Wk[i] = kind; return i; }
  function whiteSpawn(vol, mouth, out, vel, speed) { Wacc += vol; if (vel.length() > 0.4) vel = vel.clone().setLength(0.4); /* the white is not flung at the shell's own speed at the instant of impact: it is soft and it clings (ASSUMED limit) */
    while (Wacc >= Wvp && Wn < MAXW) { Wacc -= Wvp; const i = Wn++, R = E.R, j = 0.6 * Wd0; Wk[i] = E.yolkShare && R() < E.yolkShare ? 1 : 0;
      const tx = new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).multiplyScalar(2 * j).projectOnPlane(out);
      WX[i * 3] = mouth.x + out.x * Wd0 * 0.7 + tx.x; WX[i * 3 + 1] = Math.max(Wd0 * 0.4, mouth.y + out.y * Wd0 * 0.7 + tx.y); WX[i * 3 + 2] = mouth.z + out.z * Wd0 * 0.7 + tx.z;
      const sp = Math.min(speed * 0.2, 0.25); /* the thick white is too stiff to jet: it comes out slower than the pressure alone would push water (ASSUMED share) */ WV[i * 3] = vel.x + out.x * sp; WV[i * 3 + 1] = vel.y + out.y * sp; WV[i * 3 + 2] = vel.z + out.z * sp;
      if (Wanchor && !Wanchor.broke && Wanchor.i >= 0) link(Wanchor.i, i, Wd0); /* it comes out joined to what came before it */ linkNear(i);
      Wanchor = { i, s: E.mouthIdx, rest: Wd0, broke: false };
      const Y = E.yolk; if (!Y.burst && Math.hypot(WX[i * 3] - Y.x.x, WX[i * 3 + 1] - Y.x.y, WX[i * 3 + 2] - Y.x.z) < 0.045) tether(i); /* it was round the yolk a moment ago: still tied to it */ } }
  /* a burst yolk: out on the floor it becomes yellow pieces of the same soft body, with the yolk's own law; still inside, it leaves mixed with the white */
  function burstYolk() { const Y = E.yolk; if (Y.burst) return; Y.burst = true; yolk.visible = false; Yt.forEach((t) => (t.broke = true)); const vy = 4 / 3 * Math.PI * P.yolkR ** 3;
    E.log.push({ t: +E.t.toFixed(4), event: 'yolk burst', inside: !Y.free });
    if (Y.free || E.sealed === false && E.liq < 0.05 * E.liq0) { const n = Math.round(vy / Wvp), R = E.R; for (let k = 0; k < n; k++) { const u = new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).normalize().multiplyScalar(Math.cbrt(R()) * P.yolkR * 0.9);
        const i = addPiece(Y.x.x + u.x, Math.max(Wd0 * 0.5, Y.x.y + u.y), Y.x.z + u.z, Y.v.x, Y.v.y, Y.v.z, 1); if (i >= 0) linkNear(i); } }
    else { E.thick += vy; E.liq += vy; E.yolkShare = vy / E.thick; } }
  function whiteStep(dt) { if (!Wn) return; E.wacc = (E.wacc || 0) + dt; const ns = Math.floor(E.wacc / P.whiteStep + 1e-9); E.wacc -= ns * P.whiteStep; if (!ns) return; const hs = P.whiteStep, w = 1 / Wm, k = P.whiteG * Wd0, at = 1 / (k * hs * hs), cell = Wd0 * 1.2, Y = E.yolk;
    const ax = P.yolkR * (1 + 0.3 * (Y.sq || 0)), ay = P.yolkR * (1 - 0.26 * (Y.sq || 0));
    for (let s2 = 0; s2 < ns; s2++) {
      for (let i = 0; i < Wn * 3; i++) WP[i] = WX[i];
      for (let i = 0; i < Wn; i++) { WV[i * 3 + 1] -= G * hs; WX[i * 3] += WV[i * 3] * hs; WX[i * 3 + 1] += WV[i * 3 + 1] * hs; WX[i * 3 + 2] += WV[i * 3 + 2] * hs; }
      /* links: spring, slow flow (Maxwell: rest length relaxes in eta/G, eta from the measured law at this strain rate), snapping */
      for (const L of Wl) { if (L.broke) continue; const a = L.i * 3, b = L.j * 3, dx = WX[a] - WX[b], dy = WX[a + 1] - WX[b + 1], dz = WX[a + 2] - WX[b + 2], d = Math.hypot(dx, dy, dz); if (d < 1e-9) continue;
        L.rs = 0.9 * (L.rs || 0) + 0.1 * Math.abs(d - L.prev) / (L.rest * hs); const rate = Math.min(P.rateMax, Math.max(P.rateMin, L.rs)), ew = P.thickK * Math.pow(rate, P.thickN - 1), ey = P.yolkK * Math.pow(rate, P.yolkN - 1), nk = Wk[L.i] + Wk[L.j], eta = nk === 0 ? ew : nk === 2 ? ey : Math.sqrt(ew * ey), tau = eta / P.whiteG; /* white, yolk, or where they meet */
        L.rest += (d - L.rest) * (1 - Math.exp(-hs / tau)); L.prev = d;
        if (d > P.whiteBreak * L.rest + Wd0 * 0.5 && d > 1.5 * Wd0) { L.broke = true; continue; }
        const dl = -(d - L.rest) / (2 * w + at), nx = dx / d, ny = dy / d, nz = dz / d;
        WX[a] += w * dl * nx; WX[a + 1] += w * dl * ny; WX[a + 2] += w * dl * nz; WX[b] -= w * dl * nx; WX[b + 1] -= w * dl * ny; WX[b + 2] -= w * dl * nz; }
      /* the newest piece is still held at the opening: a strand back to the shell, until it snaps */
      if (Wanchor && !Wanchor.broke && Wanchor.s >= 0 && Wanchor.s < E.n) { const a = Wanchor.i * 3, sx = E.x[Wanchor.s * 3], sy = E.x[Wanchor.s * 3 + 1], sz = E.x[Wanchor.s * 3 + 2], dx = WX[a] - sx, dy = WX[a + 1] - sy, dz = WX[a + 2] - sz, d = Math.hypot(dx, dy, dz);
        if (d > 0.03) Wanchor.broke = true; else if (d > Wanchor.rest) { const c = (d - Wanchor.rest) * 0.3; WX[a] -= dx / d * c; WX[a + 1] -= dy / d * c; WX[a + 2] -= dz / d * c; } }
      /* pieces don't overlap, and pieces that touch join */
      const grid = new Map(), key = (x, y, z) => (x * 73856093) ^ (y * 19349663) ^ (z * 83492791);
      for (let i = 0; i < Wn; i++) { const kk = key(Math.floor(WX[i * 3] / cell), Math.floor(WX[i * 3 + 1] / cell), Math.floor(WX[i * 3 + 2] / cell)); (grid.get(kk) || grid.set(kk, []).get(kk)).push(i); }
      for (let i = 0; i < Wn; i++) { const gx = Math.floor(WX[i * 3] / cell), gy = Math.floor(WX[i * 3 + 1] / cell), gz = Math.floor(WX[i * 3 + 2] / cell);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const Ls = grid.get(key(gx + a, gy + b, gz + c)); if (!Ls) continue;
          for (const j of Ls) { if (j <= i) continue; const dx = WX[i * 3] - WX[j * 3], dy = WX[i * 3 + 1] - WX[j * 3 + 1], dz = WX[i * 3 + 2] - WX[j * 3 + 2], d = Math.hypot(dx, dy, dz);
            if (d < Wd0 * 0.85 && d > 1e-9) { const c2 = (Wd0 * 0.85 - d) * 0.25, nx = dx / d, ny = dy / d, nz = dz / d; for (const A of [WX, WP]) { A[i * 3] += nx * c2; A[i * 3 + 1] += ny * c2; A[i * 3 + 2] += nz * c2; A[j * 3] -= nx * c2; A[j * 3 + 1] -= ny * c2; A[j * 3 + 2] -= nz * c2; } } /* making room moves pieces but gives them no speed: a pile settles, it doesn't spray */
            if (d < Wd0 * 1.15 && s2 === 0) link(i, j, Math.max(d, Wd0 * 0.85)); } } }
      /* tethers to the yolk: the white pulls the yolk and the yolk pulls the white, and stretched white slowly lets go (the same slow flow) */
      if (!Y.burst) { const wy = 1 / P.yolkMass; for (const t of Yt) { if (t.broke) continue; const a = t.i * 3, dx = WX[a] - Y.x.x, dy = WX[a + 1] - Y.x.y, dz = WX[a + 2] - Y.x.z, d = Math.hypot(dx, dy, dz); if (d < 1e-9) continue;
          if (d > P.tetherMax) { t.broke = true; continue; } t.rs = 0.9 * (t.rs || 0) + 0.1 * Math.abs(d - (t.prev || d)) / (t.rest * hs); t.prev = d;
          const rate = Math.min(P.rateMax, Math.max(P.rateMin, t.rs)), tau = P.thickK * Math.pow(rate, P.thickN - 1) / P.whiteG; if (d < t.rest) continue;
          t.rest += (d - t.rest) * (1 - Math.exp(-hs / tau)) * 0.25; /* it lets go of its place round the yolk more slowly than white lets go of white (ASSUMED) */
          const dl = -(d - t.rest) / (w + wy + at), nx = dx / d, ny = dy / d, nz = dz / d; WX[a] += w * dl * nx; WX[a + 1] += w * dl * ny; WX[a + 2] += w * dl * nz;
          Y.x.x -= wy * dl * nx; Y.x.y -= wy * dl * ny; Y.x.z -= wy * dl * nz; } }
      /* the yolk sits in it (the yolk is far heavier: the white gives way); white that touches it sticks */
      if (!Y.burst) for (let i = 0; i < Wn; i++) { const dx = WX[i * 3] - Y.x.x, dy = WX[i * 3 + 1] - Y.x.y, dz = WX[i * 3 + 2] - Y.x.z, u = Math.sqrt((dx * dx + dz * dz) / (ax * ax) + dy * dy / (ay * ay)); if (u >= 1 || u < 1e-6) continue;
        const f = 1 / u - 1; WX[i * 3] += dx * f; WX[i * 3 + 1] += dy * f; WX[i * 3 + 2] += dz * f; WP[i * 3] += dx * f; WP[i * 3 + 1] += dy * f; WP[i * 3 + 2] += dz * f; if (s2 === 0) tether(i); }
      /* the floor: it wets the slate and grips it */
      const r = Wd0 * 0.45; for (let i = 0; i < Wn; i++) if (WX[i * 3 + 1] < r) { WX[i * 3 + 1] = r; WX[i * 3] = WP[i * 3] + (WX[i * 3] - WP[i * 3]) * 0.08; WX[i * 3 + 2] = WP[i * 3 + 2] + (WX[i * 3 + 2] - WP[i * 3 + 2]) * 0.08; } /* white on slate sticks: it creeps, it doesn't skate (ASSUMED grip) */
      for (let i = 0; i < Wn * 3; i++) WV[i] = (WX[i] - WP[i]) / hs;
      for (let i = 0; i < Wn * 3; i++) { if (Math.abs(WV[i]) > 1.5) WV[i] = Math.sign(WV[i]) * 1.5; } } }
  /* on the floor it is drawn as film (its thickness into the glossy film's thick layer); in the air, as itself */
  function whiteDraw() { hk.fill(0); hy.fill(0); const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(); let c = 0;
    for (let i = 0; i < Wn; i++) { const y = WX[i * 3 + 1]; let low = true;
      if (y < Wd0 * 3) { /* near the floor or in the heap: part of the one smooth wet surface */ deposit(WX[i * 3], WX[i * 3 + 2], Wvp, Wd0 * 0.9, Wk[i] ? hy : hk); } else low = false;
      if (!low) { const rr = Wd0 * 0.7; ps.set(WX[i * 3], y, WX[i * 3 + 2]); sc.set(rr, rr, rr); m.compose(ps, q, sc); whiteBits.setColorAt(c, Wk[i] ? C_YOLK : C_WHITE); whiteBits.setMatrixAt(c++, m); } }
    whiteBits.count = c; whiteBits.instanceMatrix.needsUpdate = true; if (whiteBits.instanceColor) whiteBits.instanceColor.needsUpdate = true; }
  const drops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), dropMat, 40); drops.count = 0; drops.castShadow = true; drops.frustumCulled = false; scene.add(drops);
  let E = null, outer = null, inner = null, memMesh = null, crackLines = null;

  /* one plate: its particles, their places relative to the plate's centre at rest, and its current turn (kept between steps) */
  function makePlate(E, idx) { const pl = { idx: Int32Array.from(idx), q: new Float64Array(idx.length * 3), rot: E.q0.clone() }; restOffsets(E, pl); return pl; }
  function restOffsets(E, pl) { let mx = 0, my = 0, mz = 0, mt = 0; for (const i of pl.idx) { const m = E.m[i]; mx += m * E.r[i * 3]; my += m * E.r[i * 3 + 1]; mz += m * E.r[i * 3 + 2]; mt += m; }
    mx /= mt; my /= mt; mz /= mt; pl.idx.forEach((i, k) => { pl.q[k * 3] = E.r[i * 3] - mx; pl.q[k * 3 + 1] = E.r[i * 3 + 1] - my; pl.q[k * 3 + 2] = E.r[i * 3 + 2] - mz; }); }

  function start(o = {}) {
    const seed = o.seed || (Date.now() & 0xffffff), R = rnd(seed), hgt = o.h || 1, coin = R(), endFirst = o.endFirst !== undefined ? o.endFirst : coin < 0.5; /* the coin is always drawn, so a replay given the landing builds the same egg */
    h.fill(0); hk.fill(0); const ph = [R() * 6.28, R() * 6.28, R() * 6.28, R() * 6.28];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { stopK[j * N + i] = 0.0024 + 0.0004 * Math.sin(i * 0.2 + ph[0]) * Math.cos(j * 0.23 + ph[1]); /* only where its edge meets dry floor; the mound is its own rheology now */
      stop[j * N + i] = 0.0024 + 0.0011 * (Math.sin(i * 0.31 + ph[0]) * Math.cos(j * 0.27 + ph[1]) + 0.6 * Math.sin((i + j) * 0.53 + ph[2]) * Math.sin((i - j) * 0.41 + ph[3])) + 0.0009 * Math.sin(i * 1.3 + ph[1] * 3) * Math.sin(j * 1.1 + ph[2] * 3); }
    const q0 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, R() * 6.28, endFirst ? (R() < 0.5 ? 0 : Math.PI) + (R() - 0.5) * 0.3 : Math.PI / 2 + (R() - 0.5) * 0.25, 'YXZ'));
    const n = M.n, x = new Float64Array(n * 3), v = new Float64Array(n * 3), r = Float64Array.from(M.rest), m = new Float64Array(n), w = new Float64Array(n);
    /* mass on the surface by area: the shell's own, and the liquid's, which leaves as the egg drains */
    const area = new Float64Array(n); for (let t = 0; t < M.tris.length; t += 3) { const a = M.tris[t], b = M.tris[t + 1], c = M.tris[t + 2]; const A = triArea(r, a, b, c) / 3; area[a] += A; area[b] += A; area[c] += A; }
    let at = 0; for (let i = 0; i < n; i++) at += area[i];
    const bodyMass = P.mass - P.yolkMass, ms = new Float64Array(n), ml = new Float64Array(n);
    for (let i = 0; i < n; i++) { ms[i] = P.mass * P.shellShare * area[i] / at; ml[i] = (bodyMass - P.mass * P.shellShare) * area[i] / at; m[i] = ms[i] + ml[i]; w[i] = 1 / m[i]; }
    /* place it: the last 15 cm of its fall are shown, already moving at the speed the whole height gives */
    const show = Math.min(hgt, 0.15), vz = -Math.sqrt(2 * G * Math.max(0, hgt - show)), spin = new THREE.Vector3((R() - 0.5), (R() - 0.5), (R() - 0.5)).multiplyScalar(1.2);
    const tv = new THREE.Vector3(); let low = 1e9; for (let i = 0; i < n; i++) { tv.set(r[i * 3], r[i * 3 + 1], r[i * 3 + 2]).applyQuaternion(q0); low = Math.min(low, tv.y); }
    for (let i = 0; i < n; i++) { tv.set(r[i * 3], r[i * 3 + 1], r[i * 3 + 2]).applyQuaternion(q0); x[i * 3] = tv.x; x[i * 3 + 1] = tv.y - low + show; x[i * 3 + 2] = tv.z;
      const wv = new THREE.Vector3().crossVectors(spin, tv); v[i * 3] = wv.x; v[i * 3 + 1] = vz + wv.y; v[i * 3 + 2] = wv.z; }
    E = { R, hgt, n, x, v, r, m, w, ms, ml, p: new Float64Array(n * 3), tris: Uint32Array.from(M.tris), vtris: Uint32Array.from(M.tris), q0, plates: [], bonds: [], orig: Int32Array.from({ length: n }, (_, i) => i),
      cracked: false, impactSpeed: 0, liq0: V_REST - 4 / 3 * Math.PI * P.yolkR ** 3, liq: 0, V0: V_REST, pressure: 0, sealed: true, t: 0, still: 0, sleeping: false, out: 0, outPending: 0,
      mouth: null, firstTear: -1, yolk: { x: new THREE.Vector3(), v: new THREE.Vector3(0, vz, 0), p: new THREE.Vector3(), free: false }, drops: [], memEdges: [], crackEdges: [], log: [] };
    E.seed = seed; E.endFirst = endFirst; E.frames = []; E.liq = E.liq0; E.thick = E.liq0 * THICK_SHARE; E.thin = E.liq0 - E.thick; E.outThin = 0; E.outThick = 0; E.V0 = V_REST; E.crackAt = P.vCrack * (0.8 + 0.4 * R()); /* eggs differ: the same spread as the drop page's jitter */
    E.plates = [makePlate(E, Array.from({ length: n }, (_, i) => i))];
    /* the yolk starts at the egg's centre, a little toward the blunt end where it floats (ASSUMED 2 mm) */
    tv.set(0, 0.002, 0).applyQuaternion(q0); E.yolk.x.set(tv.x, tv.y - low + show, tv.z);
    whiteReset(); whiteInit(E.thick); yolk.visible = true; hy.fill(0); buildMeshes(); drops.count = 0; drawFluid(); sync();
  }
  function triArea(x, a, b, c) { const ax = x[b * 3] - x[a * 3], ay = x[b * 3 + 1] - x[a * 3 + 1], az = x[b * 3 + 2] - x[a * 3 + 2], bx = x[c * 3] - x[a * 3], by = x[c * 3 + 1] - x[a * 3 + 1], bz = x[c * 3 + 2] - x[a * 3 + 2];
    return 0.5 * Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx); }

  /* how much of what pressure alone would push through the opening gets through a slit this narrow, for each white: the slit is the crack, as wide
     as the gap and as long as the shell is thick. Plain flow through a slit: q = w^3 dp / (12 eta L) per length; for the thick white eta is its
     apparent viscosity at the slit's wall shear stress (dp w / 2L). Inertia and viscosity in series: a wide tear pours, a hairline crack weeps
     thin white and holds the thick */
  function slitShare(dp, w, thick) { if (dp <= 0) return 0; const qi = P.cd * w * Math.sqrt(2 * dp / RHO); let eta = NU * RHO;
    if (thick) { const tau = dp * w / (2 * P.wall), rate = Math.pow(tau / P.thickK, 1 / P.thickN); eta = rate > P.rateMax ? etaMinThick() : tau / Math.max(rate, 1e-12); }
    const qv = w * w * w * dp / (12 * eta * P.wall); return qv / (qi + qv); }
  function release(q, dp) { /* q: what would leave at this pressure through an open hole; returns what does leave, split into the two whites */
    if (q <= 0 || E.liq <= 0) return 0; const w = Math.max(P.leakW, E.mouthW || 0), st = E.thin / E.liq, sk = E.thick / E.liq;
    const a = Math.min(E.thin, q * st * slitShare(dp, w, false)), b = Math.min(E.thick, q * sk * slitShare(dp, w, true));
    E.thin -= a; E.thick -= b; E.liq = E.thin + E.thick; E.lastExit = Math.sqrt(2 * dp / RHO); E.outThin += a; E.outThick += b; E.out += a + b; return a + b; }

  /* ---------- the crack: the shell splits into plates around where it hit; the membrane links them where they meet ---------- */
  function crack(hitIdx, speed) {
    const R = E.R, over = speed / P.vCrack; E.cracked = true; E.impactSpeed = speed;
    const hit = new THREE.Vector3(E.r[hitIdx * 3], E.r[hitIdx * 3 + 1], E.r[hitIdx * 3 + 2]), seeds = [];
    const onSurface = (p) => { let best = 0, bd = 1e9; for (let i = 0; i < M.n; i++) { const d = (M.rest[i * 3] - p.x) ** 2 + (M.rest[i * 3 + 1] - p.y) ** 2 + (M.rest[i * 3 + 2] - p.z) ** 2; if (d < bd) { bd = d; best = i; } } return new THREE.Vector3(M.rest[best * 3], M.rest[best * 3 + 1], M.rest[best * 3 + 2]); };
    /* more energy, more pieces: a crushed spot of small plates where it hit, cracks running out from it, a few long plates beyond (ASSUMED counts) */
    const nCrush = Math.max(0, Math.min(12, Math.round(3 * (over - 1.2)))), nNear = Math.max(2, Math.min(9, Math.round(2 + 2.5 * (over - 1)))), nFar = 2 + Math.floor(R() * 3);
    for (let k = 0; k < nCrush; k++) seeds.push(onSurface(hit.clone().add(new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).normalize().multiplyScalar(0.001 + R() * 0.004))));
    for (let k = 0; k < nNear; k++) seeds.push(onSurface(hit.clone().add(new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).normalize().multiplyScalar(0.006 + R() * 0.012))));
    for (let k = 0; k < nFar; k++) { let s; do { const i = Math.floor(R() * M.n); s = new THREE.Vector3(M.rest[i * 3], M.rest[i * 3 + 1], M.rest[i * 3 + 2]); } while (s.distanceTo(hit) < 0.02); seeds.push(s); }
    if (!nCrush) seeds.push(hit.clone());
    const own = (x, y, z) => { let best = 0, bd = 1e9; for (let s = 0; s < seeds.length; s++) { const d = Math.hypot(x - seeds[s].x, y - seeds[s].y, z - seeds[s].z) * (1 + 0.1 * Math.sin(x * 160 + s * 1.7) * Math.sin(y * 140 - s) + 0.05 * Math.sin(z * 300 + s)); if (d < bd) { bd = d; best = s; } } return best; };
    const T = M.tris, nT = T.length / 3, tp = new Int32Array(nT);
    for (let t = 0; t < nT; t++) { const a = T[t * 3], b = T[t * 3 + 1], c = T[t * 3 + 2]; tp[t] = own((M.rest[a * 3] + M.rest[b * 3] + M.rest[c * 3]) / 3, (M.rest[a * 3 + 1] + M.rest[b * 3 + 1] + M.rest[c * 3 + 1]) / 3, (M.rest[a * 3 + 2] + M.rest[b * 3 + 2] + M.rest[c * 3 + 2]) / 3); }
    /* split: one particle for each original point and each plate it belongs to; positions and speeds carried over */
    const copy = new Map(), newOrig = [], newX = [], newV = [], newR = [], areaC = [], tris = new Uint32Array(T.length);
    const get = (vtx, pl) => { const k = vtx * 64 + pl; let id = copy.get(k); if (id === undefined) { id = newOrig.length; copy.set(k, id); newOrig.push(vtx); newX.push(E.x[vtx * 3], E.x[vtx * 3 + 1], E.x[vtx * 3 + 2]); newV.push(E.v[vtx * 3], E.v[vtx * 3 + 1], E.v[vtx * 3 + 2]); newR.push(M.rest[vtx * 3], M.rest[vtx * 3 + 1], M.rest[vtx * 3 + 2]); areaC.push(0); } return id; };
    for (let t = 0; t < nT; t++) for (let c = 0; c < 3; c++) tris[t * 3 + c] = get(T[t * 3 + c], tp[t]);
    const n = newOrig.length, r = Float64Array.from(newR);
    for (let t = 0; t < nT; t++) { const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2], A = triArea(r, a, b, c) / 3; areaC[a] += A; areaC[b] += A; areaC[c] += A; }
    /* each original point's mass is shared among its copies by the area each copy carries */
    const oArea = new Float64Array(M.n); for (let i = 0; i < n; i++) oArea[newOrig[i]] += areaC[i];
    const ms = new Float64Array(n), ml = new Float64Array(n), m = new Float64Array(n), w = new Float64Array(n);
    for (let i = 0; i < n; i++) { const o = newOrig[i], f = areaC[i] / oArea[o]; ms[i] = E.ms[o] * f; ml[i] = E.ml[o] * f; m[i] = ms[i] + ml[i] * E.liq / E.liq0; w[i] = 1 / m[i]; }
    const plateIdx = seeds.map(() => []); for (const [k, id] of copy) plateIdx[k % 64].push(id);
    /* the membrane links: every pair of copies of one point (the plates meeting there) */
    const byOrig = new Map(); for (const [k, id] of copy) { const o = Math.floor(k / 64); (byOrig.get(o) || byOrig.set(o, []).get(o)).push(id); }
    const bonds = [], bondKey = new Map();
    for (const [o, ids] of byOrig) { if (ids.length < 2) continue; for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) { const b = { a: ids[i], b: ids[j], torn: false, gap: 0, rest: P.slack, peeled: false, step: 0 }; bondKey.set(Math.min(b.a, b.b) * 1e6 + Math.max(b.a, b.b), b); bonds.push(b); } }
    /* the crack lines and the strips of membrane across them: every mesh edge whose two triangles are on different plates */
    const edgeTri = new Map(); for (let t = 0; t < nT; t++) for (let c = 0; c < 3; c++) { const a = T[t * 3 + c], b = T[t * 3 + (c + 1) % 3], k = Math.min(a, b) * 1e6 + Math.max(a, b); (edgeTri.get(k) || edgeTri.set(k, []).get(k)).push(t); }
    const mem = []; for (const [k, ts] of edgeTri) { if (ts.length !== 2 || tp[ts[0]] === tp[ts[1]]) continue; let u = Math.floor(k / 1e6), v2 = k % 1e6;
      { const t0 = ts[0]; let fwd = false; for (let c = 0; c < 3; c++) if (T[t0 * 3 + c] === u && T[t0 * 3 + (c + 1) % 3] === v2) fwd = true; if (!fwd) { const sw = u; u = v2; v2 = sw; } } /* u to v runs the way plate A's triangle winds */
      const uA = copy.get(u * 64 + tp[ts[0]]), vA = copy.get(v2 * 64 + tp[ts[0]]), uB = copy.get(u * 64 + tp[ts[1]]), vB = copy.get(v2 * 64 + tp[ts[1]]);
      mem.push({ uA, vA, uB, vB, bu: bondKey.get(Math.min(uA, uB) * 1e6 + Math.max(uA, uB)), bv: bondKey.get(Math.min(vA, vB) * 1e6 + Math.max(vA, vB)) }); }
    /* the skin is closed again by the membrane strips across every crack: they count in the volume, torn or not (the liquid that leaves is counted separately) */
    const vt = Array.from(tris); for (const e of mem) vt.push(e.vA, e.uA, e.uB, e.vA, e.uB, e.vB);
    Object.assign(E, { n, x: Float64Array.from(newX), v: Float64Array.from(newV), r, m, w, ms, ml, p: new Float64Array(n * 3), tris, vtris: Uint32Array.from(vt), orig: Int32Array.from(newOrig), bonds, memEdges: mem });
    const rot = E.plates[0].rot; E.q0 = rot.clone(); E.plates = plateIdx.filter((a) => a.length).map((a) => makePlate(E, a));
    E.plateOf = new Int32Array(n); E.plates.forEach((pl, k) => { for (const i of pl.idx) E.plateOf[i] = k; });
    E.rn = new Float64Array(n * 3); for (let i = 0; i < n; i++) { const o = newOrig[i], rx = M.rest[o * 3], ry = M.rest[o * 3 + 1], rz = M.rest[o * 3 + 2], gx = rx / (EGG_B * EGG_B), gy = ry / (EGG_L * EGG_L), gz = rz / (EGG_B * EGG_B), gl = Math.hypot(gx, gy, gz) || 1; E.rn[i * 3] = gx / gl; E.rn[i * 3 + 1] = gy / gl; E.rn[i * 3 + 2] = gz / gl; } /* the shell's outward direction at each point, at rest */
    E.crackT = E.t; E.log.push({ t: +E.t.toFixed(4), event: 'crack', speed_m_s: +speed.toFixed(3), plates: E.plates.length, links: bonds.length });
    buildMeshes();
  }

  /* ---------- the solver: small steps, each projecting the constraints once (XPBD), plates kept rigid by shape matching ---------- */
  const qt = new THREE.Quaternion(), qd = new THREE.Quaternion(), mat = new THREE.Matrix3();
  function shapeMatch() { const x = E.x, m = E.m;
    /* points resting on the floor weigh far more in the fit, so the plate pivots and slides on them rather than being put back through the floor */
    const pin = (i) => (E.wc && E.wc[i] === 0 ? 1e4 : 1);
    for (const pl of E.plates) { const I = pl.idx, Q = pl.q; let cx = 0, cy = 0, cz = 0, mt = 0, qbx = 0, qby = 0, qbz = 0;
      for (let k = 0; k < I.length; k++) { const i = I[k], mi = m[i] * pin(i); cx += mi * x[i * 3]; cy += mi * x[i * 3 + 1]; cz += mi * x[i * 3 + 2]; qbx += mi * Q[k * 3]; qby += mi * Q[k * 3 + 1]; qbz += mi * Q[k * 3 + 2]; mt += mi; }
      cx /= mt; cy /= mt; cz /= mt; qbx /= mt; qby /= mt; qbz /= mt;
      let a00 = 0, a01 = 0, a02 = 0, a10 = 0, a11 = 0, a12 = 0, a20 = 0, a21 = 0, a22 = 0;
      for (let k = 0; k < I.length; k++) { const i = I[k], mi = m[i] * pin(i), dx = x[i * 3] - cx, dy = x[i * 3 + 1] - cy, dz = x[i * 3 + 2] - cz, qx = Q[k * 3] - qbx, qy = Q[k * 3 + 1] - qby, qz = Q[k * 3 + 2] - qbz;
        a00 += mi * dx * qx; a01 += mi * dx * qy; a02 += mi * dx * qz; a10 += mi * dy * qx; a11 += mi * dy * qy; a12 += mi * dy * qz; a20 += mi * dz * qx; a21 += mi * dz * qy; a22 += mi * dz * qz; }
      /* the rotation part of A (Mueller et al. 2016), warm-started from last step */
      const q = pl.rot; for (let it = 0; it < 6; it++) { mat.setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q)); const e = mat.elements; /* column-major */
        const r0 = [e[0], e[1], e[2]], r1 = [e[3], e[4], e[5]], r2 = [e[6], e[7], e[8]], c0 = [a00, a10, a20], c1 = [a01, a11, a21], c2 = [a02, a12, a22];
        const cr = (u, w2) => [u[1] * w2[2] - u[2] * w2[1], u[2] * w2[0] - u[0] * w2[2], u[0] * w2[1] - u[1] * w2[0]], dt3 = (u, w2) => u[0] * w2[0] + u[1] * w2[1] + u[2] * w2[2];
        const x0 = cr(r0, c0), x1 = cr(r1, c1), x2 = cr(r2, c2), den = Math.abs(dt3(r0, c0) + dt3(r1, c1) + dt3(r2, c2)) + 1e-12;
        const ox = (x0[0] + x1[0] + x2[0]) / den, oy = (x0[1] + x1[1] + x2[1]) / den, oz = (x0[2] + x1[2] + x2[2]) / den, wl = Math.hypot(ox, oy, oz);
        if (wl < 1e-9) break; qd.setFromAxisAngle(new THREE.Vector3(ox / wl, oy / wl, oz / wl), wl); q.premultiply(qd).normalize(); }
      mat.setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q)); const e = mat.elements;
      for (let k = 0; k < I.length; k++) { const i = I[k], qx = Q[k * 3] - qbx, qy = Q[k * 3 + 1] - qby, qz = Q[k * 3 + 2] - qbz;
        x[i * 3] = cx + e[0] * qx + e[3] * qy + e[6] * qz; x[i * 3 + 1] = cy + e[1] * qx + e[4] * qy + e[7] * qz; x[i * 3 + 2] = cz + e[2] * qx + e[5] * qy + e[8] * qz; } } }

  let grad = new Float64Array(0);
  function volumeConstraint(hs) { const x = E.x, T = E.vtris, n = E.n; if (grad.length !== n * 3) grad = new Float64Array(n * 3); grad.fill(0); let V = 0;
    for (let t = 0; t < T.length; t += 3) { const a = T[t] * 3, b = T[t + 1] * 3, c = T[t + 2] * 3;
      const bxc0 = x[b + 1] * x[c + 2] - x[b + 2] * x[c + 1], bxc1 = x[b + 2] * x[c] - x[b] * x[c + 2], bxc2 = x[b] * x[c + 1] - x[b + 1] * x[c];
      V += x[a] * bxc0 + x[a + 1] * bxc1 + x[a + 2] * bxc2;
      grad[a] += bxc0; grad[a + 1] += bxc1; grad[a + 2] += bxc2;
      grad[b] += x[c + 1] * x[a + 2] - x[c + 2] * x[a + 1]; grad[b + 1] += x[c + 2] * x[a] - x[c] * x[a + 2]; grad[b + 2] += x[c] * x[a + 1] - x[c + 1] * x[a];
      grad[c] += x[a + 1] * x[b + 2] - x[a + 2] * x[b + 1]; grad[c + 1] += x[a + 2] * x[b] - x[a] * x[b + 2]; grad[c + 2] += x[a] * x[b + 1] - x[a + 1] * x[b]; }
    V /= 6; let C = V - E.V0; E.V = V;
    if (!E.sealed && C > 0) { E.pressure = 0; return; } /* once torn, air can come in: the liquid only pushes out, never pulls in */
    /* points the floor is holding up cannot move into it: they count as fixed here, as a solve of both at once would have them */
    const W = E.wc; let den = 0; for (let i = 0; i < n; i++) { const g0 = grad[i * 3] / 6, g1 = grad[i * 3 + 1] / 6, g2 = grad[i * 3 + 2] / 6; den += W[i] * (g0 * g0 + g1 * g1 + g2 * g2); }
    let lam = -C / (den * (1 + P.volSoft) + 1e-30); /* the push builds over a few steps, not all at once */
    /* once torn, squeezing it pushes liquid out of the opening as well as pushing the shell outward. Pressure p drives both: the shell moves by
       lam*den and liquid leaves at cd*A*sqrt(2p/rho)*hs, with p = lam/hs^2. Solving the two together (a quadratic in sqrt(lam)) means a big opening
       lets the pressure off and a pinhole holds it, as a real egg does */
    if (!E.sealed && C < 0 && E.mouthArea > 0) { const k = P.cd * E.mouthArea * Math.sqrt(2 / RHO), s = (-k + Math.sqrt(k * k + 4 * den * -C)) / (2 * den); lam = s * s;
      const q = release(k * s, s * s / (hs * hs)); E.V0 = Math.max(0, E.V0 - q); E.exitSpeed = Math.max(E.exitSpeed || 0, Math.sqrt(2 * lam / (RHO * hs * hs))); }
    E.pressure = Math.max(0, lam / (hs * hs));
    for (let i = 0; i < n; i++) { const s = W[i] * lam / 6; x[i * 3] += s * grad[i * 3]; x[i * 3 + 1] += s * grad[i * 3 + 1]; x[i * 3 + 2] += s * grad[i * 3 + 2]; } }

  function bondsSolve(hs) { const x = E.x, w = E.w, at = 1 / (P.bondK * hs * hs);
    /* like the interlayer of laminated glass: the membrane holds the plates' edges together until the pull reaches the peel force; past it the
       membrane peels off the shell and the gap it bridges grows (the link gets longer and stays), so a crack can open into a hinge without tearing */
    const capL = P.peelF * hs * hs;
    for (const b of E.bonds) { if (b.torn) continue; const a = b.a * 3, c = b.b * 3, dx = x[a] - x[c], dy = x[a + 1] - x[c + 1], dz = x[a + 2] - x[c + 2], d = Math.hypot(dx, dy, dz); const C = d - b.rest; if (C <= 0 || d < 1e-9) continue;
      let dl = -C / (w[b.a] + w[b.b] + at); if (-dl > capL) { dl = -capL; const moved = capL * (w[b.a] + w[b.b]); b.rest = Math.max(b.rest, d - moved); b.peeled = true; }
      const nx = dx / d, ny = dy / d, nz = dz / d;
      x[a] += w[b.a] * dl * nx; x[a + 1] += w[b.a] * dl * ny; x[a + 2] += w[b.a] * dl * nz; x[c] -= w[b.b] * dl * nx; x[c + 1] -= w[b.b] * dl * ny; x[c + 2] -= w[b.b] * dl * nz; }
    /* edges butt: across the shell, two neighbouring edges can't slide past each other by more than the shell is thick. Holding them takes force;
       if it would take more than the membrane's puncture strength, the edge is pushed through and cuts it (the owner: "rips and tears only due to
       puncturing forces, like cutting thin latex") */
    if (!E.plateOf) return; const capC = P.cutF * hs * hs, nr = new THREE.Vector3();
    for (const b of E.bonds) { if (b.torn) continue; const a = b.a * 3, c = b.b * 3; nr.set(E.rn[a], E.rn[a + 1], E.rn[a + 2]).applyQuaternion(E.plates[E.plateOf[b.a]].rot);
      const st = (x[a] - x[c]) * nr.x + (x[a + 1] - x[c + 1]) * nr.y + (x[a + 2] - x[c + 2]) * nr.z, ex = Math.abs(st) - P.shellT; if (ex <= 0) { b.push = 0; continue; }
      let dl = ex / (w[b.a] + w[b.b]); if (dl > capC) { dl = capC; b.push = (b.push || 0) + hs; if (b.push > 0.001) { b.torn = true; b.cut = true; b.tT = E.t; E.cutNow = (E.cutNow || 0) + 1; continue; } } else b.push = 0;
      const sg = Math.sign(st); x[a] -= sg * w[b.a] * dl * nr.x; x[a + 1] -= sg * w[b.a] * dl * nr.y; x[a + 2] -= sg * w[b.a] * dl * nr.z; x[c] += sg * w[b.b] * dl * nr.x; x[c + 1] += sg * w[b.b] * dl * nr.y; x[c + 2] += sg * w[b.b] * dl * nr.z; } }

  function yolkContact() { const Y = E.yolk, x = E.x, sq = Y.sq || 0, ax = P.yolkR * (1 + 0.3 * sq) + 0.0006, ay = P.yolkR * (1 - 0.26 * sq) + 0.0006, wy = 1 / P.yolkMass; /* the yolk as it is now (round, or slumped on the floor); the membrane and a film of white keep 0.6 mm between (ASSUMED) */
    for (let i = 0; i < E.n; i++) { const dx = x[i * 3] - Y.x.x, dy = x[i * 3 + 1] - Y.x.y, dz = x[i * 3 + 2] - Y.x.z, u = Math.sqrt((dx * dx + dz * dz) / (ax * ax) + dy * dy / (ay * ay)); if (u >= 1) continue;
      const d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2) || 1e-9, pen = d * (1 / Math.max(u, 1e-6) - 1), wi = E.wc ? E.wc[i] : E.w[i], s = pen / (wi + wy), nx = dx / d, ny = dy / d, nz = dz / d;
      x[i * 3] += nx * s * wi; x[i * 3 + 1] += ny * s * wi; x[i * 3 + 2] += nz * s * wi; Y.x.x -= nx * s * wy; Y.x.y -= ny * s * wy; Y.x.z -= nz * s * wy; } }

  function floorContact() { const x = E.x, p = E.p; for (let i = 0; i < E.n; i++) { if (x[i * 3 + 1] >= 0) continue; x[i * 3 + 1] = 0; if (E.wc) E.wc[i] = 0;
      x[i * 3] = p[i * 3] + (x[i * 3] - p[i * 3]) * 0.25; x[i * 3 + 2] = p[i * 3 + 2] + (x[i * 3 + 2] - p[i * 3 + 2]) * 0.25; } /* the slate grips a wet shell (ASSUMED friction) */
    const Y = E.yolk, yb = P.yolkR * (1 - 0.26 * (Y.sq || 0)) + Math.max(0, hAt(Y.x.x, Y.x.z)) * 0.5; if (Y.x.y < yb) { Y.x.y = yb; Y.x.x = Y.p.x + (Y.x.x - Y.p.x) * 0.6; Y.x.z = Y.p.z + (Y.x.z - Y.p.z) * 0.6; } }

  function substep(hs) { const x = E.x, v = E.v, p = E.p, n = E.n, Y = E.yolk;
    for (let i = 0; i < n * 3; i++) p[i] = x[i];
    for (let i = 0; i < n; i++) { v[i * 3 + 1] -= G * hs; x[i * 3] += v[i * 3] * hs; x[i * 3 + 1] += v[i * 3 + 1] * hs; x[i * 3 + 2] += v[i * 3 + 2] * hs; }
    Y.p.copy(Y.x); Y.v.y -= G * hs; Y.x.addScaledVector(Y.v, hs);
    if (!E.cracked) { let worst = -1, sp = 0; for (let i = 0; i < n; i++) if (x[i * 3 + 1] < 0 && -v[i * 3 + 1] > sp) { sp = -v[i * 3 + 1]; worst = i; }
      if (worst >= 0 && sp > E.crackAt) { const o = worst; crack(o, sp); return substep2(hs); }
      if (worst >= 0 && !E.touched) { E.touched = true; E.impactSpeed = sp; E.log.push({ t: +E.t.toFixed(4), event: 'landed whole', speed_m_s: +sp.toFixed(3) }); } }
    return substep2(hs, true); }
  function substep2(hs, already) { const x = E.x, v = E.v, p = E.p, n = E.n, Y = E.yolk;
    if (!already) { /* the crack replaced the particles mid-step: their previous places are where they were before this step's move */ for (let i = 0; i < n; i++) { p[i * 3] = x[i * 3] - v[i * 3] * hs; p[i * 3 + 1] = x[i * 3 + 1] - v[i * 3 + 1] * hs; p[i * 3 + 2] = x[i * 3 + 2] - v[i * 3 + 2] * hs; } }
    if (!E.wc || E.wc.length !== n) E.wc = new Float64Array(n); for (let i = 0; i < n; i++) E.wc[i] = x[i * 3 + 1] <= 1e-5 ? 0 : E.w[i];
    const iters = E.cracked && E.t - E.crackT < 0.02 ? P.impactIters : 2; /* more passes through the moment of impact, when everything pulls hardest against everything else */
    for (let it = 0; it < iters; it++) { if (E.cracked) volumeConstraint(hs); if (E.bonds.length) bondsSolve(hs); if (!Y.burst) yolkContact(); floorContact(); shapeMatch(); floorContact(); }
    for (let i = 0; i < n * 3; i++) v[i] = (x[i] - p[i]) / hs;
    /* a safety on the solver, not physics: nothing moves faster than the egg hit the floor (a large correction in one small step would otherwise fling a light piece) */
    const vcap = (E.cracked || E.touched) ? Math.max(1, E.impactSpeed + 0.5) : 1e9; for (let i = 0; i < n; i++) { const a = Math.hypot(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]); if (a > vcap) { const f = vcap / a; v[i * 3] *= f; v[i * 3 + 1] *= f; v[i * 3 + 2] *= f; } }
    if ((E.cracked || E.touched) && E.t - (E.tLand ?? (E.tLand = E.t)) < 0.3) { let my = 0, mt = 0; for (let i = 0; i < n; i++) { my += E.m[i] * v[i * 3 + 1]; mt += E.m[i]; } my += P.yolkMass * Y.v.y; mt += P.yolkMass; my /= mt;
      const lim = P.rebound * E.impactSpeed; if (my > lim) { const d = my - lim; for (let i = 0; i < n; i++) { v[i * 3 + 1] -= d; } Y.v.y -= d; Y.p.y = Y.x.y - Y.v.y * hs; } }
    /* the liquid inside soaks up motion relative to the egg as a whole: velocities relax toward the centre of mass's */
    if (true) { let mx = 0, my = 0, mz = 0, mt = 0; for (let i = 0; i < n; i++) { const mi = E.m[i]; mx += mi * v[i * 3]; my += mi * v[i * 3 + 1]; mz += mi * v[i * 3 + 2]; mt += mi; } mx /= mt; my /= mt; mz /= mt;
      const k = Math.exp(-(P.slosh * Math.min(1, E.liq / E.liq0) + P.shellDamp) * hs);
      if (!Y.free) { Y.v.subVectors(Y.x, Y.p).multiplyScalar(1 / hs); Y.v.set(mx + (Y.v.x - mx) * k, my + (Y.v.y - my) * k, mz + (Y.v.z - mz) * k); Y.p.copy(Y.x).addScaledVector(Y.v, -hs); } /* the yolk swims in the same liquid */
      for (let i = 0; i < n; i++) { v[i * 3] = mx + (v[i * 3] - mx) * k; v[i * 3 + 1] = my + (v[i * 3 + 1] - my) * k; v[i * 3 + 2] = mz + (v[i * 3 + 2] - mz) * k; } }
    { const vo = Y.vo || Y.v.clone(); Y.v.subVectors(Y.x, Y.p).multiplyScalar(1 / hs); const a = Y.v.distanceTo(vo) / hs; Y.aS = (Y.aS || 0) + (a - (Y.aS || 0)) * Math.min(1, hs / 0.003); /* averaged over the few ms the liquid round it cushions the stop (ASSUMED 3 ms) */ Y.vo = Y.v.clone(); Y.inShell = !Y.free;
      if (!Y.burst && E.t > 0.02 && P.yolkMass * Y.aS > P.yolkBurstF) burstYolk(); } /* the yolk bursts if it is stopped too hard */
    /* the membrane tears where it is pulled too far */
    let opened = 0, mx = 0, my = 0, mz = 0, mw = 0, area = 0;
    for (const b of E.bonds) { const a = b.a * 3, c = b.b * 3, d = Math.hypot(x[a] - x[c], x[a + 1] - x[c + 1], x[a + 2] - x[c + 2]); b.gap = d;
      if (!b.torn && b.rest > P.tearGap) { b.torn = true; b.tT = E.t; opened++; if (E.firstTear < 0) E.firstTear = E.t; } /* stretched too far: tears without a cut */
if (b.torn) { const wt = Math.max(d, P.leakW); area += M.edge * wt * 0.5; mw += wt; const yb = (x[a + 1] + x[c + 1]) / 2; if (yb < (E.lowY ?? 1)) E.lowY = yb; } }
    /* liquid leaves by the lowest openings: the mouth is the torn edge weighted toward the bottom (within about 5 mm of the lowest torn point) */
    if (mw > 0) { const ylo = E.lowY; mw = 0; for (const b of E.bonds) { if (!b.torn) continue; const a = b.a * 3, c = b.b * 3, yb = (x[a + 1] + x[c + 1]) / 2, wt = Math.max(b.gap, P.leakW) * Math.exp(-(yb - ylo) / 0.005);
        mx += wt * (x[a] + x[c]) / 2; my += wt * yb; mz += wt * (x[a + 2] + x[c + 2]) / 2; mw += wt; } }
    E.lowY = undefined;
    E.mouthArea = area; E.mouthW = mw > 0 ? mw / Math.max(1, E.bonds.filter((b) => b.torn).length) : 0; if (E.cutNow) { opened += E.cutNow; E.cutNow = 0; if (E.firstTear < 0) E.firstTear = E.t; }
    if (opened) { E.sealed = false; E.log.push({ t: +E.t.toFixed(4), event: 'tear', links: opened }); }
    /* liquid leaves through the opening: Torricelli, from its pressure and how deep the opening sits under the egg's middle */
    if (!E.sealed && mw > 0) { let bi = -1, bg = -1; for (const b of E.bonds) if (b.torn && b.gap > bg) { bg = b.gap; bi = b.a; } E.mouthIdx = bi;
      if (bi >= 0) E.mouthV = new THREE.Vector3(v[bi * 3], v[bi * 3 + 1], v[bi * 3 + 2]); }
    if (!E.sealed && mw > 0 && E.liq > 0) { E.mouth = new THREE.Vector3(mx / mw, my / mw, mz / mw); let cy = 0, mt = 0; for (let i = 0; i < n; i++) { cy += E.m[i] * x[i * 3 + 1]; mt += E.m[i]; } cy /= mt;
      const head = Math.max(0, cy - E.mouth.y + 0.004), speed = Math.max(Math.sqrt(2 * G * head), Math.sqrt(2 * E.pressure / RHO)), q = release(P.cd * area * Math.sqrt(2 * G * head) * hs, RHO * G * head); /* what its own weight pushes out; squeezing is in the volume step */
      E.V0 = Math.max(0, E.V0 - q);
      if (speed > 1.4 && E.drops.length < 40 && E.R() < 0.25) E.drops.push({ p: E.mouth.clone(), v: E.mouth.clone().setY(0).normalize().multiplyScalar(speed * 0.5).setY(speed * 0.4 * E.R()), r: 0.0015 + E.R() * 0.002, live: true });
      if (!E.streaked && speed > 1.2) { E.streaked = true; E.streakVol = 0; }
    }
    /* the yolk is out when the shell no longer surrounds it: the shell points near it all lie to one side (seen, not decided) */
    if (!Y.free && !E.sealed) { let sx = 0, sy = 0, sz = 0, c = 0; const R2 = (2.2 * P.yolkR) ** 2;
      for (let i = 0; i < n; i += 2) { const dx = x[i * 3] - Y.x.x, dy = x[i * 3 + 1] - Y.x.y, dz = x[i * 3 + 2] - Y.x.z, d2 = dx * dx + dy * dy + dz * dz; if (d2 > R2) continue; const d = Math.sqrt(d2) || 1; sx += dx / d; sy += Math.max(0, dy) / d; sz += dz / d; c++; }
      if (c === 0 || Math.hypot(sx, sy, sz) / c > 0.6) { Y.free = true; E.V0 = Math.max(0, E.liq); E.log.push({ t: +E.t.toFixed(4), event: 'yolk out' }); } } }

  function step(dtFrame, forceNs) { if (!E) return; const hs = P.hStep; let ns; if (forceNs !== undefined) ns = forceNs; else { E.acc = (E.acc || 0) + Math.max(0, dtFrame); /* the first frame can arrive with a time from before the tap */ ns = Math.floor(E.acc / hs + 1e-9); if (ns > P.maxSub) { ns = P.maxSub; E.acc = 0; } else E.acc -= ns * hs; }
    if (E.frames.length < 20000) E.frames.push(ns); /* how many physics steps each frame took: with the seed, enough to replay the exact drop */
    if (!ns) return; const dt = ns * hs; /* the time the physics actually moved this frame */
    if (!E.sleeping) for (let s = 0; s < ns; s++) { E.t += hs; substep(hs); }
    else E.t += dt;
    /* the white that left this frame lands under the opening (the first rush also throws out fingers of thin white) */
    const dThin = E.outThin - (E.depThin || 0), dThick = E.outThick - (E.depThick || 0);
    if ((dThin > 0 || dThick > 0) && E.mouth) { let gx = 0, gz = 0; for (let i = 0; i < E.n; i++) { gx += E.x[i * 3]; gz += E.x[i * 3 + 2]; } gx /= E.n; gz /= E.n; const mx = E.mouth.x + (E.mouth.x - gx) * 0.3, mz = E.mouth.z + (E.mouth.z - gz) * 0.3, /* just outside the opening, from the egg's own middle */ dirA = Math.atan2(mz, mx); E.depThin = E.outThin; E.depThick = E.outThick;
      if (dThick > 0) { let cx = 0, cy = 0, cz = 0, mt = 0; for (let i = 0; i < E.n; i++) { cx += E.x[i * 3]; cy += E.x[i * 3 + 1]; cz += E.x[i * 3 + 2]; mt++; }
        const out = E.mouth.clone().sub(new THREE.Vector3(cx / mt, cy / mt, cz / mt)); if (out.lengthSq() < 1e-10) out.set(0, -1, 0); out.normalize();
        whiteSpawn(dThick, E.mouth, out, E.mouthV || new THREE.Vector3(), E.lastExit || 0.3); } /* the thick white comes out as itself, joined up */
      if (E.streaked && E.streakVol < 4e-6) { const vs = dThin * 0.4; E.streakVol += vs; for (let k = 0; k < 3; k++) streak(mx, mz, vs / 3, dirA + (E.R() - 0.5) * 2.4, 0.03 + E.R() * 0.04); deposit(mx, mz, dThin * 0.6, 0.0144, h); } /* the first rush throws thin white out in fingers */
      else deposit(mx, mz, dThin, 0.0144, h); }
    /* the liquid's share of each particle's mass leaves with it */
    const f = Math.min(1, E.liq / E.liq0); for (let i = 0; i < E.n; i++) { E.m[i] = E.ms[i] + E.ml[i] * f; E.w[i] = 1 / E.m[i]; }
    if (E.cracked && Math.abs(f - (E.lastF ?? 1)) > 0.02) { for (const pl of E.plates) restOffsets(E, pl); E.lastF = f; }
    flow(dt); whiteStep(dt); whiteDraw(); drawFluid();
    let n = 0; const mm = new THREE.Matrix4(); for (const q of E.drops) { if (!q.live) continue; q.v.y -= G * dt; q.p.addScaledVector(q.v, dt); if (q.p.y <= 0) { q.live = false; deposit(q.p.x, q.p.z, 4.2 * q.r ** 3, 0.003); continue; } mm.compose(q.p, new THREE.Quaternion(), new THREE.Vector3(q.r, q.r, q.r)); drops.setMatrixAt(n++, mm); } drops.count = n; drops.instanceMatrix.needsUpdate = true;
    { const Y = E.yolk; if (Y.free && Y.x.y < P.yolkR * 1.05) Y.sq = Math.min(1, (Y.sq || 0) + dt / 0.3); } /* a yolk out on the floor slumps over a few tenths of a second */
    /* rest once everything has stopped */
    let vmax = 0; for (let i = 0; i < E.n * 3; i++) vmax = Math.max(vmax, Math.abs(E.v[i])); E.vmax = vmax;
    E.still = vmax < 0.003 && E.yolk.v.length() < 0.003 ? E.still + dt : 0; if (E.still > 0.4 && E.t > 0.5) E.sleeping = true;
    sync(); }

  /* ---------- drawing ---------- */
  function buildMeshes() { for (const o of [outer, inner, memMesh, crackLines]) if (o) { scene.remove(o); o.geometry.dispose(); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(E.n * 3), 3)); geo.setIndex(new THREE.BufferAttribute(E.tris, 1));
    outer = new THREE.Mesh(geo, shellOut); inner = new THREE.Mesh(geo, shellIn); outer.castShadow = inner.castShadow = true; outer.receiveShadow = true; scene.add(outer, inner);
    const mg = new THREE.BufferGeometry(); mg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Math.max(1, E.memEdges.length) * 18), 3)); memMesh = new THREE.Mesh(mg, membraneMat); memMesh.castShadow = true; scene.add(memMesh);
    const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Math.max(1, E.memEdges.length) * 12), 3)); crackLines = new THREE.LineSegments(cg, crackMat); scene.add(crackLines); }
  function sync() { const x = E.x, pa = outer.geometry.attributes.position.array; for (let i = 0; i < E.n * 3; i++) pa[i] = x[i];
    outer.geometry.attributes.position.needsUpdate = true; outer.geometry.computeVertexNormals(); outer.geometry.computeBoundingSphere();
    const ma = memMesh.geometry.attributes.position.array, ca = crackLines.geometry.attributes.position.array; let k = 0, c = 0;
    const put = (arr, o, i) => { arr[o] = x[i * 3]; arr[o + 1] = x[i * 3 + 1]; arr[o + 2] = x[i * 3 + 2]; };
    for (const e of E.memEdges) { if (!(e.bu && e.bu.torn) && !(e.bv && e.bv.torn)) { put(ma, k, e.vA); put(ma, k + 3, e.uA); put(ma, k + 6, e.uB); put(ma, k + 9, e.vA); put(ma, k + 12, e.uB); put(ma, k + 15, e.vB); k += 18; }
      put(ca, c, e.uA); put(ca, c + 3, e.vA); put(ca, c + 6, e.uB); put(ca, c + 9, e.vB); c += 12; }
    memMesh.geometry.setDrawRange(0, k / 3); memMesh.geometry.attributes.position.needsUpdate = true; if (k) { memMesh.geometry.computeVertexNormals(); memMesh.geometry.computeBoundingSphere(); }
    crackLines.geometry.setDrawRange(0, c / 3); crackLines.geometry.attributes.position.needsUpdate = true; if (c) crackLines.geometry.computeBoundingSphere();
    const Y = E.yolk; yolk.position.copy(Y.x); const sq = Y.sq || 0; yolk.scale.set(1 + 0.3 * sq, 1 - 0.26 * sq, 1 + 0.3 * sq); }
  function frame(zoom) { if (zoom && E) { let cx = 0, cy = 0, cz = 0; for (let i = 0; i < E.n; i++) { cx += E.x[i * 3]; cy += E.x[i * 3 + 1]; cz += E.x[i * 3 + 2]; } cx /= E.n; cy /= E.n; cz /= E.n; cam.position.set(cx + 0.05, cy + 0.07, cz + 0.11); cam.lookAt(cx, cy, cz); } else { cam.position.copy(camBase); cam.lookAt(0, 0.012, 0); } renderer.render(scene, cam); }
  function resize() { const w = container.clientWidth || 600, hh = container.clientHeight || w; renderer.setSize(w, hh, false); cam.aspect = w / hh; cam.updateProjectionMatrix(); }
  resize();

  /* what happened, in numbers: for the page, and for checking against the owner's tests */
  function report() { if (!E) return null; const torn = E.bonds.filter((b) => b.torn).length;
    const outcome = !E.cracked ? 'whole' : E.sealed ? 'cracked, membrane held' : E.yolk.free ? 'torn open' : 'torn, oozing';
    return { outcome, seed: E.seed, end_first: E.endFirst, height_m: E.hgt, impact_m_s: +E.impactSpeed.toFixed(2), plates: E.plates.length, links: E.bonds.length, torn, cut: E.bonds.filter((b) => b.cut).length, peeled: E.bonds.filter((b) => b.peeled && !b.torn).length, liquid_left_ml: +(E.liq * 1e6).toFixed(1), yolk_burst: !!E.yolk.burst, yolk_tethers: Yt.filter((t) => !t.broke).length, liquid_out_ml: +(E.out * 1e6).toFixed(1), thin_out_ml: +(E.outThin * 1e6).toFixed(1), thick_out_ml: +(E.outThick * 1e6).toFixed(1), white_pieces: Wn, white_links: Wl.filter((l) => !l.broke).length, white_snapped: Wl.filter((l) => l.broke).length, white_peak_mm: +(Wn ? Math.max(...Array.from({ length: Wn }, (_, i) => WX[i * 3 + 1])) * 1000 : 0).toFixed(1), peak_exit_m_s: +(E.exitSpeed || 0).toFixed(2), yolk_out: E.yolk.free, t: +E.t.toFixed(2), sleeping: E.sleeping, log: E.log }; }
  /* for checking: plates passing through each other (two plates' surfaces closer than the shell is thick, away from their shared crack) */
  function overlaps() { if (!E || E.plates.length < 2) return { crossings: 0 }; const x = E.x, cellS = 0.002, grid = new Map(), plateOf = new Int32Array(E.n); E.plates.forEach((pl, k) => { for (const i of pl.idx) plateOf[i] = k; });
    const key = (a, b, c) => a * 73856093 ^ b * 19349663 ^ c * 83492791; for (let i = 0; i < E.n; i++) { const k = key(Math.floor(x[i * 3] / cellS), Math.floor(x[i * 3 + 1] / cellS), Math.floor(x[i * 3 + 2] / cellS)); (grid.get(k) || grid.set(k, []).get(k)).push(i); }
    let cross = 0; for (let i = 0; i < E.n; i++) { const gx = Math.floor(x[i * 3] / cellS), gy = Math.floor(x[i * 3 + 1] / cellS), gz = Math.floor(x[i * 3 + 2] / cellS);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const L = grid.get(key(gx + a, gy + b, gz + c)); if (!L) continue;
        for (const j of L) { if (j <= i || plateOf[j] === plateOf[i] || E.orig[j] === E.orig[i]) continue; const d = Math.hypot(x[i * 3] - x[j * 3], x[i * 3 + 1] - x[j * 3 + 1], x[i * 3 + 2] - x[j * 3 + 2]);
          const ri = Math.hypot(E.r[i * 3] - E.r[j * 3], E.r[i * 3 + 1] - E.r[j * 3 + 1], E.r[i * 3 + 2] - E.r[j * 3 + 2]); if (d < 0.0004 && ri > 0.006) cross++; } } }
    return { crossings: cross }; }
  /* replay a drop exactly from a phone's debug file: same build, seed, height, landing and steps per frame */
  function replay(d) { start({ h: d.drop.h, endFirst: d.drop.end_first, seed: d.drop.seed }); for (const ns of d.frames_ns) step(0, ns); }
  return { replay, version: VERSION, debug: () => { let y = 0; for (let i = 0; i < Wn; i++) y += Wk[i]; return { yolkPieces: y, pieces: Wn, color: !!whiteBits.instanceColor, drawn: whiteBits.count, vc: whiteMat.vertexColors, cols: Array.from(whiteBits.instanceColor.array.slice(0, 12)).map((v) => +v.toFixed(2)), hideShell: () => { outer.visible = inner.visible = memMesh.visible = crackLines.visible = false; } }; }, start, step, frame, resize, report, overlaps, state: () => E, params: P, canvas: renderer.domElement, dispose: () => { renderer.dispose(); container.innerHTML = ''; } };
}
