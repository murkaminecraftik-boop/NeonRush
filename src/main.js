import * as THREE from 'three';
import './style.css';

const root = document.querySelector('#game-root');
const $ = (selector) => document.querySelector(selector);
const ui = {
  loading: $('#loading'), error: $('#error-message'), hud: $('#hud'), start: $('#start-screen'), pause: $('#pause-screen'),
  startButton: $('#start-button'), pauseButton: $('#pause-button'), resumeButton: $('#resume-button'),
  speed: $('#speed'), distance: $('#distance'), coordinates: $('#coordinates'), cameraMode: $('#camera-mode'),
  cameraHint: $('#camera-hint'), mobile: $('#mobile-controls'), cameraButton: $('#mobile-camera-button'), cameraToggle: $('#camera-toggle')
};

// A chunked procedural world keeps the active scene small while allowing endless free driving.
const CHUNK_SIZE = 120;
const CHUNK_RADIUS = 2;
const ROAD_SPACING = 220;
const ROAD_WIDTH = 11;
const STORAGE_KEY = 'neon-rush-best-speed-v2';

let scene, camera, renderer, clock;
let car, wheelParts = [], worldChunks = new Map();
let state = 'loading';
let cameraMode = 'chase';
let steeringVisual = 0;
let reverseCameraBlend = 0;
let cameraCut = true;
let speed = 0;
let distanceTravelled = 0;
let topSpeed = readSavedTopSpeed();
let yaw = 0;
let elapsed = 0;
let lastUiUpdate = 0;
let currentChunkX = NaN;
let currentChunkZ = NaN;
const keys = new Set();
const playerPosition = new THREE.Vector3(0, 0, 0);
const cameraPositionTarget = new THREE.Vector3();
const cameraLookTarget = new THREE.Vector3();
const cameraForwardScratch = new THREE.Vector3();
const cameraRightScratch = new THREE.Vector3();
const cameraOffsetScratch = new THREE.Vector3();
const cockpitPositionScratch = new THREE.Vector3();
const cockpitLookScratch = new THREE.Vector3();
const forward = new THREE.Vector3();
const dummy = new THREE.Object3D();

const materials = {};
const geometries = {};

function show(element, visible = true) { element.classList.toggle('hidden', !visible); }
function readSavedTopSpeed() {
  try { const value = Number(localStorage.getItem(STORAGE_KEY) || 0); return Number.isFinite(value) ? value : 0; }
  catch { return 0; }
}
function saveTopSpeed(value) { try { localStorage.setItem(STORAGE_KEY, String(value)); } catch { /* Storage can be disabled; driving still works. */ } }
function formatDistance(metres) { return (metres / 1000).toFixed(2); }
function damp(current, target, lambda, delta) { return THREE.MathUtils.damp(current, target, lambda, delta); }

function initSharedAssets() {
  materials.grass = new THREE.MeshStandardMaterial({ color: 0x4f8b51, roughness: 1 });
  materials.road = new THREE.MeshStandardMaterial({ color: 0x303943, roughness: 0.96 });
  materials.roadEdge = new THREE.MeshBasicMaterial({ color: 0xd4d8d1 });
  materials.roadMark = new THREE.MeshBasicMaterial({ color: 0xf3c64e });
  materials.trunk = new THREE.MeshStandardMaterial({ color: 0x60442e, roughness: 1 });
  materials.leaves = new THREE.MeshStandardMaterial({ color: 0x28613d, roughness: 1, flatShading: true });
  materials.rock = new THREE.MeshStandardMaterial({ color: 0x777d7a, roughness: 1, flatShading: true });
  geometries.unitBox = new THREE.BoxGeometry(1, 1, 1);
  geometries.ground = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, 1, 1);
  geometries.roadZ = new THREE.PlaneGeometry(ROAD_WIDTH, CHUNK_SIZE);
  geometries.roadX = new THREE.PlaneGeometry(CHUNK_SIZE, ROAD_WIDTH);
  geometries.trunk = new THREE.CylinderGeometry(0.13, 0.19, 1.35, 5);
  geometries.treeTop = new THREE.ConeGeometry(1.15, 2.6, 6);
  geometries.rock = new THREE.DodecahedronGeometry(1, 0);
}

function makeCarMaterial(color, metalness, roughness, extra = {}) {
  return new THREE.MeshPhysicalMaterial({ color, metalness, roughness, clearcoat: 1, clearcoatRoughness: 0.16, ...extra });
}

function addBox(parent, size, position, material, rotation = null) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  if (rotation) mesh.rotation.set(...rotation);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  parent.add(mesh);
  return mesh;
}

function createProfileBody(depth, points, material, bevel = 0.05) {
  const shape = new THREE.Shape();
  points.forEach(([x, y], index) => index === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y));
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 4
  });
  geometry.translate(0, 0, -depth / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = false;
  car.add(mesh);
  return mesh;
}

function createCar() {
  const group = new THREE.Group();
  car = group;
  const paint = makeCarMaterial(0xf04427, 0.72, 0.22);
  const paintDark = makeCarMaterial(0x9e1d1c, 0.68, 0.3);
  const carbon = new THREE.MeshStandardMaterial({ color: 0x10151b, metalness: 0.38, roughness: 0.6 });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x142c3d, metalness: 0.28, roughness: 0.16,
    transparent: true, opacity: 0.34, depthWrite: false, side: THREE.DoubleSide
  });
  const interior = new THREE.MeshStandardMaterial({ color: 0x171c23, roughness: 0.88 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x090b0e, roughness: 0.96 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xc7d3dc, metalness: 0.88, roughness: 0.2 });
  const rimDark = new THREE.MeshStandardMaterial({ color: 0x252e38, metalness: 0.75, roughness: 0.34 });
  const led = new THREE.MeshBasicMaterial({ color: 0xbffaff, toneMapped: false });
  const tailLed = new THREE.MeshBasicMaterial({ color: 0xff163d, toneMapped: false });
  const accent = new THREE.MeshBasicMaterial({ color: 0x35e7ff, toneMapped: false });

  // The nose and headlights are at local +Z. Every driving and camera vector uses that same forward axis.
  const bodyShape = [
    [-0.91, 0.43], [-0.96, 0.54], [-0.77, 0.70], [-0.48, 0.77],
    [0.48, 0.77], [0.79, 0.67], [0.96, 0.53], [0.92, 0.39], [-0.86, 0.36]
  ];
  createProfileBody(4.25, bodyShape, paint, 0.055);

  // A low wedge-shaped front splitter and sculpted rear diffuser.
  addBox(group, [2.12, 0.10, 0.44], [0, 0.37, 2.05], carbon);
  addBox(group, [1.72, 0.11, 0.52], [0, 0.38, -2.0], carbon);
  for (const x of [-0.58, -0.2, 0.2, 0.58]) addBox(group, [0.045, 0.16, 0.46], [x, 0.29, -1.9], rimDark);

  // Open cockpit glazing: use individual glass panels rather than a solid extruded canopy.
  // The old solid transparent canopy enclosed the camera and made the cockpit view look external.
  addBox(group, [0.78, 0.065, 0.92], [0, 1.42, -0.24], paintDark);
  // Front windscreen panel, kept lightly transparent so cockpit view remains clear.
  const windscreen = new THREE.Mesh(new THREE.PlaneGeometry(1.19, 0.59), glass);
  windscreen.position.set(0, 1.06, 0.67);
  windscreen.rotation.x = 0.62;
  group.add(windscreen);
  const rearGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 0.5), glass);
  rearGlass.position.set(0, 1.08, -1.02);
  rearGlass.rotation.x = -0.62;
  group.add(rearGlass);
  for (const side of [-1, 1]) {
    addBox(group, [0.055, 0.52, 1.38], [side * 0.66, 1.02, -0.12], paintDark, [0, 0, side * -0.08]);
    addBox(group, [0.12, 0.13, 2.7], [side * 0.88, 0.48, -0.05], carbon);
    addBox(group, [0.18, 0.12, 0.28], [side * 0.91, 1.0, 0.3], paint);
    // Door intake gives the body a sharper hypercar silhouette.
    addBox(group, [0.035, 0.27, 0.78], [side * 0.94, 0.68, -0.55], carbon, [0, 0, side * 0.12]);
    addBox(group, [0.025, 0.06, 0.48], [side * 0.966, 0.72, -0.54], accent);
  }

  // Minimal interior detail is visible from the first-person camera.
  addBox(group, [1.1, 0.12, 0.32], [0, 0.84, 0.68], interior);
  addBox(group, [0.72, 0.08, 0.22], [0, 1.02, -0.16], carbon);
  const steeringWheel = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.025, 6, 16), carbon);
  steeringWheel.position.set(0, 1.06, 0.47);
  steeringWheel.rotation.x = 0.35;
  group.add(steeringWheel);
  for (const x of [-0.3, 0.3]) {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.48, 0.34), interior);
    seat.position.set(x, 0.99, -0.52);
    seat.rotation.x = -0.12;
    group.add(seat);
  }

  // Bright front light blades make the car's direction unmistakable.
  for (const side of [-1, 1]) {
    addBox(group, [0.55, 0.055, 0.055], [side * 0.57, 0.63, 2.13], led, [0, 0, side * -0.12]);
    addBox(group, [0.63, 0.11, 0.06], [side * 0.54, 0.58, -2.12], tailLed);
    addBox(group, [0.07, 0.16, 0.08], [side * 0.82, 0.56, 1.82], accent);
  }
  addBox(group, [0.32, 0.09, 0.06], [0, 0.54, 2.12], carbon);

  // Wide active rear wing with end plates.
  for (const x of [-0.58, 0.58]) addBox(group, [0.075, 0.46, 0.09], [x, 0.91, -1.78], carbon, [0.12, 0, 0]);
  addBox(group, [2.05, 0.11, 0.34], [0, 1.13, -1.86], carbon, [0.04, 0, 0]);
  for (const x of [-1.02, 1.02]) addBox(group, [0.075, 0.25, 0.37], [x, 1.1, -1.86], paintDark);

  // Four detailed wheels; front assemblies pivot for steering.
  for (const x of [-0.98, 0.98]) {
    for (const z of [-1.28, 1.25]) {
      const pivot = new THREE.Group();
      pivot.position.set(x, 0.43, z);
      const wheel = new THREE.Group();
      const tyreMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.405, 0.405, 0.28, 24), tyre);
      tyreMesh.rotation.z = Math.PI / 2;
      wheel.add(tyreMesh);
      const rimMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.265, 0.265, 0.292, 20), rimDark);
      rimMesh.rotation.z = Math.PI / 2;
      wheel.add(rimMesh);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.3, 16), rim);
      hub.rotation.z = Math.PI / 2;
      wheel.add(hub);
      const centre = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.31, 12), carbon);
      centre.rotation.z = Math.PI / 2;
      wheel.add(centre);
      pivot.add(wheel);
      group.add(pivot);
      wheelParts.push({ pivot, wheel, front: z > 0 });
    }
  }

  // Soft contact shadow and subtle underbody highlight; no costly real-time shadow maps.
  const contact = new THREE.Mesh(
    new THREE.CircleGeometry(1.35, 24),
    new THREE.MeshBasicMaterial({ color: 0x17232d, transparent: true, opacity: 0.24, depthWrite: false })
  );
  contact.rotation.x = -Math.PI / 2;
  contact.scale.set(1, 1.55, 1);
  contact.position.y = 0.015;
  group.add(contact);
  const underglow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.55, 3.45),
    new THREE.MeshBasicMaterial({ color: 0x21c5ff, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false })
  );
  underglow.rotation.x = -Math.PI / 2;
  underglow.position.y = 0.045;
  group.add(underglow);

  group.position.copy(playerPosition);
  group.position.y = 0.005;
  scene.add(group);
  return group;
}

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function addRoadSegment(group, orientation, localX, localZ) {
  const roadMesh = new THREE.Mesh(orientation === 'z' ? geometries.roadZ : geometries.roadX, materials.road);
  roadMesh.rotation.x = -Math.PI / 2;
  roadMesh.position.set(localX, orientation === 'z' ? 0.012 : 0.016, localZ);
  group.add(roadMesh);

  // Batch both road-edge strips into one draw call.
  const edgeOffset = ROAD_WIDTH / 2 - 0.55;
  const edges = new THREE.InstancedMesh(geometries.unitBox, materials.roadEdge, 2);
  for (let i = 0; i < 2; i++) {
    const offset = i === 0 ? -edgeOffset : edgeOffset;
    if (orientation === 'z') {
      dummy.position.set(localX + offset, 0.035, localZ);
      dummy.scale.set(0.075, 0.018, CHUNK_SIZE);
    } else {
      dummy.position.set(localX, 0.035, localZ + offset);
      dummy.scale.set(CHUNK_SIZE, 0.018, 0.075);
    }
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    edges.setMatrixAt(i, dummy.matrix);
  }
  edges.instanceMatrix.needsUpdate = true;
  group.add(edges);

  // Dashed double-yellow centre lines are instanced too, avoiding one mesh per dash.
  const dashes = new THREE.InstancedMesh(geometries.unitBox, materials.roadMark, 16);
  let dashCount = 0;
  for (let i = 0; i < 8; i++) {
    const along = 7.5 + i * 15;
    const worldAlong = (orientation === 'z' ? group.position.z : group.position.x) + along;
    const nearCrossing = Math.abs(worldAlong - Math.round(worldAlong / ROAD_SPACING) * ROAD_SPACING) < ROAD_WIDTH;
    if (nearCrossing) continue;
    for (const offset of [-0.13, 0.13]) {
      dummy.position.set(
        orientation === 'z' ? localX + offset : along,
        0.04,
        orientation === 'z' ? along : localZ + offset
      );
      dummy.scale.set(orientation === 'z' ? 0.085 : 4.2, 0.02, orientation === 'z' ? 4.2 : 0.085);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      dashes.setMatrixAt(dashCount, dummy.matrix);
      dashCount++;
    }
  }
  dashes.count = dashCount;
  dashes.instanceMatrix.needsUpdate = true;
  group.add(dashes);
}

function createChunk(chunkX, chunkZ) {
  const group = new THREE.Group();
  const originX = chunkX * CHUNK_SIZE;
  const originZ = chunkZ * CHUNK_SIZE;
  group.position.set(originX, 0, originZ);

  const ground = new THREE.Mesh(geometries.ground, materials.grass);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(CHUNK_SIZE / 2, -0.001, CHUNK_SIZE / 2);
  group.add(ground);

  // Roads continue seamlessly between chunks, creating a simple infinite driveable grid.
  const firstRoadX = Math.ceil(originX / ROAD_SPACING);
  const lastRoadX = Math.floor((originX + CHUNK_SIZE - 0.001) / ROAD_SPACING);
  for (let index = firstRoadX; index <= lastRoadX; index++) {
    const roadX = index * ROAD_SPACING;
    if (roadX >= originX - ROAD_WIDTH && roadX <= originX + CHUNK_SIZE + ROAD_WIDTH) {
      addRoadSegment(group, 'z', roadX - originX, CHUNK_SIZE / 2);
    }
  }
  const firstRoadZ = Math.ceil(originZ / ROAD_SPACING);
  const lastRoadZ = Math.floor((originZ + CHUNK_SIZE - 0.001) / ROAD_SPACING);
  for (let index = firstRoadZ; index <= lastRoadZ; index++) {
    const roadZ = index * ROAD_SPACING;
    if (roadZ >= originZ - ROAD_WIDTH && roadZ <= originZ + CHUNK_SIZE + ROAD_WIDTH) {
      addRoadSegment(group, 'x', CHUNK_SIZE / 2, roadZ - originZ);
    }
  }

  // Sparse instanced trees and rocks keep the countryside detailed without hundreds of draw calls.
  const seed = Math.abs((chunkX * 73856093) ^ (chunkZ * 19349663)) + 1;
  const random = seededRandom(seed);
  const treeCount = 12;
  const trunks = new THREE.InstancedMesh(geometries.trunk, materials.trunk, treeCount);
  const crowns = new THREE.InstancedMesh(geometries.treeTop, materials.leaves, treeCount);
  const rocks = new THREE.InstancedMesh(geometries.rock, materials.rock, 5);
  let placed = 0;
  let attempts = 0;
  while (placed < treeCount && attempts < 80) {
    attempts++;
    const x = 5 + random() * (CHUNK_SIZE - 10);
    const z = 5 + random() * (CHUNK_SIZE - 10);
    const worldX = originX + x;
    const worldZ = originZ + z;
    const nearRoadX = Math.abs(worldX - Math.round(worldX / ROAD_SPACING) * ROAD_SPACING) < 12;
    const nearRoadZ = Math.abs(worldZ - Math.round(worldZ / ROAD_SPACING) * ROAD_SPACING) < 12;
    if (nearRoadX || nearRoadZ) continue;
    const scale = 0.72 + random() * 0.62;
    dummy.position.set(x, 0.66 * scale, z);
    dummy.scale.setScalar(scale);
    dummy.rotation.set(0, random() * Math.PI * 2, 0);
    dummy.updateMatrix();
    trunks.setMatrixAt(placed, dummy.matrix);
    dummy.position.set(x, 2.1 * scale, z);
    dummy.scale.set(0.82 * scale, 0.88 * scale, 0.82 * scale);
    dummy.updateMatrix();
    crowns.setMatrixAt(placed, dummy.matrix);
    placed++;
  }
  trunks.count = placed;
  crowns.count = placed;
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  group.add(trunks, crowns);

  let rockCount = 0;
  for (let i = 0; i < 5; i++) {
    const x = 4 + random() * (CHUNK_SIZE - 8);
    const z = 4 + random() * (CHUNK_SIZE - 8);
    const worldX = originX + x;
    const worldZ = originZ + z;
    const nearRoadX = Math.abs(worldX - Math.round(worldX / ROAD_SPACING) * ROAD_SPACING) < 10;
    const nearRoadZ = Math.abs(worldZ - Math.round(worldZ / ROAD_SPACING) * ROAD_SPACING) < 10;
    if (nearRoadX || nearRoadZ) continue;
    dummy.position.set(x, 0.42, z);
    dummy.scale.set(0.4 + random() * 0.65, 0.3 + random() * 0.55, 0.4 + random() * 0.65);
    dummy.rotation.set(random() * 0.3, random() * Math.PI, random() * 0.3);
    dummy.updateMatrix();
    rocks.setMatrixAt(rockCount, dummy.matrix);
    rockCount++;
  }
  rocks.count = rockCount;
  rocks.instanceMatrix.needsUpdate = true;
  group.add(rocks);

  scene.add(group);
  return group;
}

function syncWorldChunks(force = false) {
  const chunkX = Math.floor(playerPosition.x / CHUNK_SIZE);
  const chunkZ = Math.floor(playerPosition.z / CHUNK_SIZE);
  if (!force && chunkX === currentChunkX && chunkZ === currentChunkZ) return;
  currentChunkX = chunkX;
  currentChunkZ = chunkZ;

  const required = new Set();
  for (let x = chunkX - CHUNK_RADIUS; x <= chunkX + CHUNK_RADIUS; x++) {
    for (let z = chunkZ - CHUNK_RADIUS; z <= chunkZ + CHUNK_RADIUS; z++) {
      const key = `${x},${z}`;
      required.add(key);
      if (!worldChunks.has(key)) worldChunks.set(key, createChunk(x, z));
    }
  }
  for (const [key, group] of worldChunks) {
    if (!required.has(key)) {
      scene.remove(group);
      worldChunks.delete(key);
    }
  }
}

function initThree() {
  try {
    renderer = new THREE.WebGLRenderer({ antialias: window.innerWidth > 700, alpha: false, powerPreference: 'high-performance' });
  } catch (error) {
    console.error(error);
    show(ui.loading, false);
    show(ui.error, true);
    return false;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.shadowMap.enabled = false;
  root.insertBefore(renderer.domElement, root.firstChild);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9bc9e6);
  scene.fog = new THREE.Fog(0x9bc9e6, 90, 235);
  camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.1, 650);
  camera.position.set(0, 5, -9);

  const hemi = new THREE.HemisphereLight(0xe5f5ff, 0x52633c, 2.15);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.25);
  sun.position.set(-90, 140, 80);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xc5e5ff, 0.8);
  fill.position.set(70, 45, -100);
  scene.add(fill);

  initSharedAssets();
  car = createCar();
  syncWorldChunks(true);
  clock = new THREE.Clock();
  onResize();
  window.addEventListener('resize', onResize);
  return true;
}

function onResize() {
  if (!camera || !renderer) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
}

function setState(next) {
  state = next;
  show(ui.start, next === 'ready');
  show(ui.pause, next === 'paused');
  show(ui.hud, next === 'running' || next === 'paused');
  show(ui.mobile, next === 'running');
  if (next === 'running') clock.getDelta();
}

function startGame() {
  speed = 0;
  distanceTravelled = 0;
  elapsed = 0;
  yaw = 0;
  steeringVisual = 0;
  reverseCameraBlend = 0;
  cameraCut = true;
  playerPosition.set(0, 0, 0);
  car.position.set(0, 0.005, 0);
  car.rotation.set(0, 0, 0);
  cameraMode = 'chase';
  updateCameraLabel();
  wheelParts.forEach(({ pivot, wheel }) => { pivot.rotation.set(0, 0, 0); wheel.rotation.set(0, 0, 0); });
  keys.clear();
  currentChunkX = NaN;
  currentChunkZ = NaN;
  syncWorldChunks(true);
  ui.speed.textContent = '0';
  ui.distance.textContent = '0.00';
  ui.coordinates.textContent = 'X 0  /  Z 0';
  setState('running');
}

function pauseGame() {
  if (state === 'running') {
    keys.clear();
    setState('paused');
  } else if (state === 'paused') {
    setState('running');
  }
}

function updateCameraLabel() {
  const label = cameraMode === 'chase' ? 'CHASE CAM' : 'FIRST PERSON';
  ui.cameraMode.textContent = label;
  ui.cameraHint.textContent = label;
}

function toggleCamera() {
  cameraMode = cameraMode === 'chase' ? 'cockpit' : 'chase';
  // Cut directly to the new camera position so it never interpolates through the car body.
  cameraCut = true;
  updateCameraLabel();
}

function updateDriving(delta) {
  elapsed += delta;
  const throttle = keys.has('w') || keys.has('arrowup');
  const reverse = keys.has('s') || keys.has('arrowdown');
  const steerLeft = keys.has('a') || keys.has('arrowleft');
  const steerRight = keys.has('d') || keys.has('arrowright');
  const handbrake = keys.has(' ');

  if (throttle && !reverse) speed = Math.min(speed + 25 * delta, 72); // 259 km/h
  else if (reverse && !throttle) speed = Math.max(speed - 20 * delta, -12); // gentle reverse
  else {
    const drag = handbrake ? 42 : 5.2;
    if (speed > 0) speed = Math.max(0, speed - drag * delta);
    else if (speed < 0) speed = Math.min(0, speed + drag * delta);
  }
  if (handbrake && (throttle || reverse)) speed *= Math.max(0, 1 - 2.4 * delta);

  // The car's nose points along local +Z. From behind that direction, the driver's
  // right-hand side is world -X, so a right input must decrease yaw (not increase it).
  const steeringInput = (steerLeft ? 1 : 0) - (steerRight ? 1 : 0);
  steeringVisual = damp(steeringVisual, steeringInput, 10, delta);
  const steeringAuthority = Math.min(Math.abs(speed) / 5, 1);
  // Steering naturally reverses its yaw effect while backing up.
  const turnRate = 1.55 * steeringAuthority * (speed < -0.2 ? -1 : 1);
  yaw += steeringInput * turnRate * delta;

  forward.set(Math.sin(yaw), 0, Math.cos(yaw));
  const step = speed * delta;
  playerPosition.addScaledVector(forward, step);
  distanceTravelled += Math.abs(step);

  car.position.set(playerPosition.x, 0.005 + Math.sin(elapsed * 10) * Math.min(Math.abs(speed) / 300, 0.012), playerPosition.z);
  car.rotation.y = yaw;
  car.rotation.z = -steeringVisual * Math.min(Math.abs(speed) / 90, 0.045);

  for (const part of wheelParts) {
    part.pivot.rotation.y = part.front ? steeringVisual * 0.34 : 0;
    part.wheel.rotation.x -= step / 0.405;
  }

  syncWorldChunks();
  updateCamera(delta);
  updateHud();
}

function updateCamera(delta) {
  const cameraForward = cameraForwardScratch.set(Math.sin(yaw), 0, Math.cos(yaw));
  // With the car facing local +Z, driver's right is forward × up = (-X, 0, 0).
  const right = cameraRightScratch.set(-cameraForward.z, 0, cameraForward.x);
  const previousFov = camera.fov;

  if (cameraMode === 'chase') {
    // Only swing around once the car is actually moving backwards, not while braking.
    reverseCameraBlend = damp(reverseCameraBlend, speed < -1.0 ? 1 : 0, 3.2, delta);
    // Orbit around the car in a smooth half-circle instead of cutting through its body.
    // Normal driving: behind the car. Reversing: smoothly moves to its front.
    const orbit = reverseCameraBlend * Math.PI;
    cameraOffsetScratch.copy(cameraForward).multiplyScalar(-Math.cos(orbit))
      .addScaledVector(right, Math.sin(orbit)).multiplyScalar(6.65);
    cameraPositionTarget.copy(playerPosition).add(cameraOffsetScratch);
    cameraPositionTarget.y += 2.45;

    cameraLookTarget.copy(playerPosition);
    cameraLookTarget.y += 0.92;
    // Keep a little road context in the forward chase view; during reverse look at the car.
    if (reverseCameraBlend < 0.15) cameraLookTarget.addScaledVector(cameraForward, 2.5);
    camera.fov = damp(camera.fov, reverseCameraBlend > 0.5 ? 72 : 70, 5, delta);
  } else {
    reverseCameraBlend = 0;
    // Driver eye point: inside the roofline, behind the windshield and above the dash.
    // localToWorld keeps the camera locked to the exact cockpit position as the car turns.
    cameraPositionTarget.copy(car.localToWorld(cockpitPositionScratch.set(0, 1.13, -0.34)));
    cameraLookTarget.copy(car.localToWorld(cockpitLookScratch.set(0, 1.02, 28)));
    camera.fov = damp(camera.fov, 82, 5, delta);
  }

  if (cameraCut) {
    camera.position.copy(cameraPositionTarget);
    cameraCut = false;
  } else {
    camera.position.lerp(cameraPositionTarget, 1 - Math.exp(-8.5 * delta));
  }
  camera.lookAt(cameraLookTarget);
  if (Math.abs(camera.fov - previousFov) > 0.001) camera.updateProjectionMatrix();
}

function updateHud() {
  const now = performance.now();
  if (now - lastUiUpdate < 90) return;
  const kmh = Math.round(speed * 3.6);
  ui.speed.textContent = `${speed < -0.1 ? '-' : ''}${Math.abs(kmh)}`;
  ui.distance.textContent = formatDistance(distanceTravelled);
  ui.coordinates.textContent = `X ${Math.round(playerPosition.x)}  /  Z ${Math.round(playerPosition.z)}`;
  if (Math.abs(kmh) > topSpeed) {
    topSpeed = Math.abs(kmh);
    saveTopSpeed(topSpeed);
  }
  lastUiUpdate = now;
}

function renderLoop() {
  requestAnimationFrame(renderLoop);
  const delta = Math.min(clock.getDelta(), 0.04);
  if (state === 'running') updateDriving(delta);
  else if (state === 'ready') updateCamera(delta);
  renderer.render(scene, camera);
}

function onKeyDown(event) {
  const key = event.key.toLowerCase();
  if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' '].includes(key)) event.preventDefault();
  if (keys.has(key)) return;
  keys.add(key);

  if (key === 'c' && state === 'running') toggleCamera();
  if (key === 'p' || key === 'escape') pauseGame();
  if ((key === 'enter' || key === ' ') && state === 'ready') startGame();
}

function onKeyUp(event) { keys.delete(event.key.toLowerCase()); }

function bindMobileControls() {
  document.querySelectorAll('[data-drive-key]').forEach((button) => {
    const key = button.dataset.driveKey;
    const release = (event) => { event.preventDefault(); keys.delete(key); button.classList.remove('pressed'); };
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      keys.add(key);
      button.classList.add('pressed');
      button.setPointerCapture?.(event.pointerId);
    });
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
  });
}

ui.startButton.addEventListener('click', startGame);
ui.resumeButton.addEventListener('click', pauseGame);
ui.pauseButton.addEventListener('click', pauseGame);
ui.cameraButton.addEventListener('click', toggleCamera);
ui.cameraToggle.addEventListener('click', toggleCamera);
window.addEventListener('keydown', onKeyDown, { passive: false });
window.addEventListener('keyup', onKeyUp);
window.addEventListener('blur', () => { keys.clear(); if (state === 'running') pauseGame(); });
bindMobileControls();

if (initThree()) {
  show(ui.loading, false);
  updateCameraLabel();
  setState('ready');
  renderLoop();
} else {
  setState('error');
}
