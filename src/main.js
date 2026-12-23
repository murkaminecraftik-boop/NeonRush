import * as THREE from 'three';
import './style.css';

const root = document.querySelector('#game-root');
const $ = (selector) => document.querySelector(selector);
const ui = {
  loading: $('#loading'), error: $('#error-message'), hud: $('#hud'), start: $('#start-screen'), pause: $('#pause-screen'), over: $('#gameover-screen'),
  startButton: $('#start-button'), pauseButton: $('#pause-button'), resumeButton: $('#resume-button'), restartButton: $('#restart-button'),
  score: $('#score'), best: $('#best'), speed: $('#speed'), progress: $('#progress-fill'), finalScore: $('#final-score'), finalBest: $('#final-best'),
  mobile: $('#mobile-controls'), left: $('#left-button'), right: $('#right-button')
};

const LANES = [-3.25, 0, 3.25];
const ROAD_LENGTH = 240;
const STORAGE_KEY = 'neon-rush-best-v1';
let scene, camera, renderer, clock;
let car, carWheels = [], roadLines = [], roadside = [], obstacles = [];
let state = 'loading';
let lane = 1;
let score = 0;
let best = Number(localStorage.getItem(STORAGE_KEY) || 0);
let elapsed = 0;
let spawnTimer = 0;
let speed = 25;
let worldTravel = 0;
let animationId = 0;
let lastUiUpdate = 0;
let shake = 0;
const keys = new Set();

ui.best.textContent = formatScore(best);

function formatScore(value) { return Math.floor(value).toString().padStart(6, '0'); }
function show(element, visible = true) { element.classList.toggle('hidden', !visible); }

function makeMaterial(color, roughness = 0.65, metalness = 0.05, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
}

function addBox(parent, size, position, material, options = {}) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  if (options.rotation) mesh.rotation.set(...options.rotation);
  mesh.castShadow = options.castShadow ?? true;
  mesh.receiveShadow = options.receiveShadow ?? true;
  parent.add(mesh);
  return mesh;
}

function makeGlow(color, intensity = 1.8) {
  return new THREE.MeshBasicMaterial({ color, toneMapped: false });
}

function createCar() {
  const group = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: 0x17c9da, metalness: 0.68, roughness: 0.23, clearcoat: 1, clearcoatRoughness: 0.16 });
  const dark = makeMaterial(0x08111f, 0.42, 0.22);
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x102b46, metalness: 0.35, roughness: 0.12, transmission: 0.12, transparent: true, opacity: 0.88 });
  const tire = makeMaterial(0x080b12, 0.92, 0.02);
  const rim = makeMaterial(0xa9c6d8, 0.28, 0.86);
  const headlight = makeGlow(0xb9faff);
  const tailLight = makeGlow(0xff285f);

  addBox(group, [1.72, 0.46, 3.5], [0, 0.68, 0], paint);
  addBox(group, [1.58, 0.25, 1.15], [0, 0.94, 0.95], paint);
  addBox(group, [1.34, 0.64, 1.55], [0, 1.25, -0.38], glass);
  addBox(group, [1.72, 0.18, 1.0], [0, 1.58, -0.42], paint);
  addBox(group, [1.74, 0.14, 0.32], [0, 0.49, 1.78], dark);
  addBox(group, [1.76, 0.12, 0.26], [0, 0.53, -1.78], dark);
  addBox(group, [0.38, 0.12, 0.12], [-0.56, 0.82, 1.78], headlight, { castShadow: false });
  addBox(group, [0.38, 0.12, 0.12], [0.56, 0.82, 1.78], headlight, { castShadow: false });
  addBox(group, [0.42, 0.13, 0.08], [-0.55, 0.81, -1.8], tailLight, { castShadow: false });
  addBox(group, [0.42, 0.13, 0.08], [0.55, 0.81, -1.8], tailLight, { castShadow: false });
  // Sporty side skirts and mirrors.
  addBox(group, [0.12, 0.18, 2.45], [-0.88, 0.48, -0.05], dark);
  addBox(group, [0.12, 0.18, 2.45], [0.88, 0.48, -0.05], dark);
  addBox(group, [0.22, 0.12, 0.26], [-0.91, 1.05, 0.28], paint);
  addBox(group, [0.22, 0.12, 0.26], [0.91, 1.05, 0.28], paint);

  for (const x of [-0.92, 0.92]) {
    for (const z of [-1.12, 1.12]) {
      const wheel = new THREE.Group();
      wheel.position.set(x, 0.48, z);
      const cylinder = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.39, 0.25, 20), tire);
      cylinder.rotation.z = Math.PI / 2;
      cylinder.castShadow = true;
      wheel.add(cylinder);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.265, 16), rim);
      hub.rotation.z = Math.PI / 2;
      wheel.add(hub);
      const hubCore = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.28, 12), dark);
      hubCore.rotation.z = Math.PI / 2;
      wheel.add(hubCore);
      group.add(wheel);
      carWheels.push(wheel);
    }
  }

  // A faint underglow makes the car readable against the road.
  const underGlow = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 3.8), new THREE.MeshBasicMaterial({ color: 0x16d7ec, transparent: true, opacity: 0.18, side: THREE.DoubleSide }));
  underGlow.rotation.x = -Math.PI / 2;
  underGlow.position.y = 0.09;
  group.add(underGlow);

  group.position.set(LANES[lane], 0.08, 4.3);
  scene.add(group);
  return group;
}

function createRoad() {
  const asphalt = makeMaterial(0x151d2b, 0.92, 0.02);
  const shoulder = makeMaterial(0x222d40, 0.94, 0.02);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(12, ROAD_LENGTH), asphalt);
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, -0.03, -ROAD_LENGTH / 2 + 16);
  road.receiveShadow = true;
  scene.add(road);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(300, ROAD_LENGTH + 100), makeMaterial(0x080e1c, 1));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, -0.12, -ROAD_LENGTH / 2 + 12);
  ground.receiveShadow = true;
  scene.add(ground);

  for (const x of [-6.22, 6.22]) {
    const edge = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, ROAD_LENGTH), makeGlow(0x16b9d5));
    edge.position.set(x, 0.07, -ROAD_LENGTH / 2 + 16);
    scene.add(edge);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.32, ROAD_LENGTH), shoulder);
    rail.position.set(x * 1.045, 0.12, -ROAD_LENGTH / 2 + 16);
    rail.receiveShadow = true;
    scene.add(rail);
  }

  // Dashed lane separators are individual reusable meshes, moved toward the player.
  const dashMaterial = makeMaterial(0x9db0c5, 0.7, 0.05, { emissive: 0x273d54, emissiveIntensity: 0.35 });
  for (const x of [-1.625, 1.625]) {
    for (let i = 0; i < 22; i++) {
      const dash = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.025, 4.2), dashMaterial);
      dash.position.set(x, 0.005, 8 - i * 11);
      scene.add(dash);
      roadLines.push(dash);
    }
  }
}

function createCity() {
  const buildingMaterials = [0x101a2d, 0x142039, 0x111b31, 0x1a2438].map(c => makeMaterial(c, 0.82, 0.18));
  const windowMaterials = [makeGlow(0x1d7790), makeGlow(0x74365f), makeGlow(0x244f83)];
  for (let side of [-1, 1]) {
    for (let i = 0; i < 25; i++) {
      const width = 2.8 + Math.random() * 4.2;
      const height = 7 + Math.random() * 24;
      const depth = 4 + Math.random() * 9;
      const x = side * (10 + Math.random() * 22);
      const z = -i * 12 - Math.random() * 9;
      const building = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), buildingMaterials[Math.floor(Math.random() * buildingMaterials.length)]);
      body.position.y = height / 2 - 0.1;
      building.add(body);
      // Sparse vertical strips suggest distant lit windows without expensive textures.
      if (Math.random() > 0.28) {
        for (let row = 0; row < Math.min(8, Math.floor(height / 3)); row++) {
          const strip = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.9, 0.035), windowMaterials[Math.floor(Math.random() * windowMaterials.length)]);
          strip.position.set((Math.random() - .5) * (width - .35), 1.5 + row * 2.6, depth / 2 + .025);
          building.add(strip);
        }
      }
      building.position.set(x, 0, z);
      building.userData.baseZ = z;
      scene.add(building);
      roadside.push(building);
    }
  }

  // Repeating roadside light pylons frame the highway.
  const poleMat = makeMaterial(0x293b55, 0.7, 0.5);
  for (let side of [-1, 1]) {
    for (let i = 0; i < 15; i++) {
      const group = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.07, 4.3, 8), poleMat);
      pole.position.y = 2.15;
      group.add(pole);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.1, 0.42), makeGlow(side < 0 ? 0x35dff0 : 0xff4e91));
      lamp.position.set(0, 4.25, 0);
      group.add(lamp);
      group.position.set(side * 7.1, 0, -i * 17 - 8);
      group.userData.baseZ = group.position.z;
      scene.add(group);
      roadside.push(group);
    }
  }
}

function createObstacle(type, laneIndex, z) {
  const group = new THREE.Group();
  if (type === 'barrier') {
    const orange = makeMaterial(0xff713f, 0.64, 0.1);
    const white = makeMaterial(0xf4f2e9, 0.75, 0.02);
    addBox(group, [2.05, 1.12, 0.85], [0, 0.63, 0], orange);
    for (let s = -1; s <= 1; s += 2) {
      const stripe = addBox(group, [0.48, 0.8, 0.87], [s * 0.45, 0.67, 0.015], white, { castShadow: false });
      stripe.rotation.z = -0.42;
    }
    addBox(group, [2.24, 0.13, 0.98], [0, 1.24, 0], makeMaterial(0x343d4d));
    for (const x of [-0.78, 0.78]) {
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.2, 1.1), makeMaterial(0x2a3547));
      foot.position.set(x, 0.12, 0);
      group.add(foot);
    }
  } else if (type === 'drum') {
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.53, 0.62, 1.28, 12), makeMaterial(0xf06a39, 0.68, 0.08));
    drum.position.y = 0.67;
    group.add(drum);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.58, 0.2, 12), makeMaterial(0xf4f0df));
    band.position.y = 0.66;
    group.add(band);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.08, 12), makeMaterial(0x29384a));
    cap.position.y = 1.34;
    group.add(cap);
  } else {
    const base = addBox(group, [1.7, 0.42, 1.3], [0, 0.3, 0], makeMaterial(0x65758c));
    const top = new THREE.Mesh(new THREE.ConeGeometry(0.72, 1.55, 4), makeMaterial(0xff8d43, 0.6, 0.02));
    top.position.y = 1.2;
    top.rotation.y = Math.PI / 4;
    group.add(top);
    addBox(group, [0.8, 0.12, 0.8], [0, 1.48, 0], makeMaterial(0xffd36a), { castShadow: false });
  }
  group.position.set(LANES[laneIndex], 0, z);
  group.userData.lane = laneIndex;
  group.userData.passed = false;
  group.traverse(obj => { if (obj.isMesh) { obj.castShadow = true; obj.receiveShadow = true; } });
  scene.add(group);
  obstacles.push(group);
}

function initThree() {
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (error) {
    show(ui.loading, false);
    show(ui.error, true);
    console.error(error);
    return false;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  root.insertBefore(renderer.domElement, root.firstChild);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x080e1d);
  scene.fog = new THREE.FogExp2(0x080e1d, 0.0125);
  camera = new THREE.PerspectiveCamera(66, window.innerWidth / window.innerHeight, 0.1, 260);
  camera.position.set(0, 6.2, 12.5);
  camera.lookAt(0, 1.1, -8);

  const hemi = new THREE.HemisphereLight(0x9bc9f7, 0x101321, 1.9);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0x84b6ed, 2.1);
  moon.position.set(-12, 22, 10);
  moon.castShadow = true;
  moon.shadow.mapSize.set(1024, 1024);
  moon.shadow.camera.left = -18; moon.shadow.camera.right = 18; moon.shadow.camera.top = 20; moon.shadow.camera.bottom = -20;
  scene.add(moon);
  const pinkFill = new THREE.PointLight(0xff397c, 30, 52, 2);
  pinkFill.position.set(15, 7, -20);
  scene.add(pinkFill);
  const blueFill = new THREE.PointLight(0x21d8ed, 34, 58, 2);
  blueFill.position.set(-15, 8, -38);
  scene.add(blueFill);
  const carLight = new THREE.PointLight(0x4be7f5, 9, 16, 2);
  carLight.position.set(0, 2.4, 4.5);
  scene.add(carLight);

  createRoad();
  createCity();
  car = createCar();
  clock = new THREE.Clock();
  window.addEventListener('resize', onResize);
  return true;
}

function onResize() {
  if (!camera || !renderer) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.fov = window.innerWidth < 650 ? 70 : 66;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.setSize(window.innerWidth, window.innerHeight);
}

function changeLane(direction) {
  if (state !== 'running') return;
  lane = THREE.MathUtils.clamp(lane + direction, 0, 2);
}

function setState(next) {
  state = next;
  show(ui.start, next === 'ready');
  show(ui.pause, next === 'paused');
  show(ui.over, next === 'gameover');
  show(ui.hud, next === 'running' || next === 'paused');
  show(ui.mobile, next === 'running');
  if (next === 'running') clock.getDelta();
}

function resetGame() {
  for (const obstacle of obstacles) scene.remove(obstacle);
  obstacles = [];
  lane = 1;
  car.position.set(LANES[lane], 0.08, 4.3);
  car.rotation.set(0, 0, 0);
  score = 0;
  elapsed = 0;
  spawnTimer = 0.7;
  speed = 25;
  worldTravel = 0;
  shake = 0;
  camera.position.set(0, 6.2, 12.5);
  camera.lookAt(0, 1.1, -8);
  ui.score.textContent = formatScore(score);
  ui.speed.textContent = '120';
  ui.progress.style.width = '0%';
  setState('running');
}

function startGame() { resetGame(); }
function pauseGame() {
  if (state === 'running') setState('paused');
  else if (state === 'paused') setState('running');
}

function endGame() {
  if (state !== 'running') return;
  setState('gameover');
  best = Math.max(best, Math.floor(score));
  localStorage.setItem(STORAGE_KEY, String(best));
  ui.best.textContent = formatScore(best);
  ui.finalScore.textContent = formatScore(score);
  ui.finalBest.textContent = formatScore(best);
  shake = 0.42;
}

function spawnWave() {
  // Keep a lane open in every wave; later waves can occupy two lanes.
  const count = elapsed > 24 && Math.random() > 0.52 ? 2 : 1;
  const lanes = [0, 1, 2].sort(() => Math.random() - 0.5).slice(0, count);
  for (const laneIndex of lanes) {
    const typeRoll = Math.random();
    const type = typeRoll > 0.68 ? 'barrier' : typeRoll > 0.34 ? 'drum' : 'cone';
    createObstacle(type, laneIndex, -105 - Math.random() * 10);
  }
}

function updateWorld(delta) {
  elapsed += delta;
  speed = Math.min(25 + elapsed * 0.42, 52);
  const movement = speed * delta;
  worldTravel += movement;
  score += movement * 1.25;
  spawnTimer -= delta;
  const spawnInterval = Math.max(0.78, 1.45 - elapsed * 0.006);
  if (spawnTimer <= 0) {
    spawnWave();
    spawnTimer = spawnInterval + Math.random() * 0.34;
  }

  for (const dash of roadLines) {
    dash.position.z += movement;
    if (dash.position.z > 18) dash.position.z -= 22 * 11;
  }
  for (const object of roadside) {
    object.position.z += movement;
    if (object.position.z > 30) object.position.z -= 430;
  }

  // Smooth lane changes and subtle suspension movement.
  const targetX = LANES[lane];
  car.position.x = THREE.MathUtils.damp(car.position.x, targetX, 11, delta);
  car.rotation.z = THREE.MathUtils.damp(car.rotation.z, (targetX - car.position.x) * -0.11, 8, delta);
  car.position.y = 0.08 + Math.sin(elapsed * 12) * 0.018;
  for (const wheel of carWheels) wheel.rotation.x -= movement * 0.8;

  for (let i = obstacles.length - 1; i >= 0; i--) {
    const obstacle = obstacles[i];
    obstacle.position.z += movement;
    obstacle.rotation.y = Math.sin(elapsed * 1.7 + i) * 0.018;
    const dx = Math.abs(obstacle.position.x - car.position.x);
    const dz = Math.abs(obstacle.position.z - car.position.z);
    if (dx < 1.42 && dz < 1.72) {
      endGame();
      return;
    }
    if (!obstacle.userData.passed && obstacle.position.z > car.position.z + 2.2) {
      obstacle.userData.passed = true;
      score += 25;
    }
    if (obstacle.position.z > 23) {
      scene.remove(obstacle);
      obstacles.splice(i, 1);
    }
  }

  camera.position.x = THREE.MathUtils.damp(camera.position.x, car.position.x * 0.17, 2.8, delta);
  camera.position.y = 6.2 + Math.sin(elapsed * 5) * 0.035;
  camera.lookAt(car.position.x * 0.12, 1.05, -8);

  const now = performance.now();
  if (now - lastUiUpdate > 80) {
    ui.score.textContent = formatScore(score);
    ui.speed.textContent = String(Math.round(120 + (speed - 25) * 7.5));
    ui.progress.style.width = `${(score % 1500) / 1500 * 100}%`;
    lastUiUpdate = now;
  }
}

function renderLoop() {
  animationId = requestAnimationFrame(renderLoop);
  const delta = Math.min(clock.getDelta(), 0.04);
  if (state === 'running') updateWorld(delta);
  else if (state === 'gameover' && shake > 0) {
    shake = Math.max(0, shake - delta);
    camera.position.x += (Math.random() - .5) * shake * .22;
  }
  renderer.render(scene, camera);
}

function onKeyDown(event) {
  if (['ArrowLeft', 'ArrowRight', ' ', 'ArrowUp', 'ArrowDown'].includes(event.key)) event.preventDefault();
  const key = event.key.toLowerCase();
  if (keys.has(key)) return;
  keys.add(key);
  if (key === 'arrowleft' || key === 'a') changeLane(-1);
  if (key === 'arrowright' || key === 'd') changeLane(1);
  if (key === 'p' || key === 'escape') pauseGame();
  if (key === 'enter' && (state === 'ready' || state === 'gameover')) startGame();
  if (key === ' ' && state === 'ready') startGame();
}
function onKeyUp(event) { keys.delete(event.key.toLowerCase()); }

ui.startButton.addEventListener('click', startGame);
ui.restartButton.addEventListener('click', startGame);
ui.resumeButton.addEventListener('click', pauseGame);
ui.pauseButton.addEventListener('click', pauseGame);
ui.left.addEventListener('pointerdown', (event) => { event.preventDefault(); changeLane(-1); });
ui.right.addEventListener('pointerdown', (event) => { event.preventDefault(); changeLane(1); });
window.addEventListener('keydown', onKeyDown, { passive: false });
window.addEventListener('keyup', onKeyUp);
window.addEventListener('blur', () => { keys.clear(); if (state === 'running') pauseGame(); });

if (initThree()) {
  show(ui.loading, false);
  setState('ready');
  renderLoop();
} else {
  setState('error');
}
