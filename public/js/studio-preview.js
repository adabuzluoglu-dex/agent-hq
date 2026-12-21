import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadPeople, lookReady, makePerson, prepareLook } from './world3d-people.js';
import { Motion } from './world3d-motion.js';

// One small, on-demand renderer for portraits and the fitting mirror: the same
// people as in the headquarters. There is no second animation loop or copy
// of the office.
let renderer, scene, camera, model, key;
function init() {
  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.6;
  pmrem.dispose();
  camera = new THREE.PerspectiveCamera(16, 1, 0.1, 20);
  // a warm key light from the window, a cool one from behind
  for (const [x, y, z, color, intensity] of [[-1.8, 2.8, 3, 0xffe9d2, 2.1], [2.2, 2.6, -2.4, 0xd5e5ff, 2.2], [2.5, 1.4, 2.2, 0xe4ecff, 0.45]]) {
    const light = new THREE.DirectionalLight(color, intensity);
    light.position.set(x, y, z);
    scene.add(light);
  }
}

// The people pack, and what these looks need, loaded.
export async function preparePreview(looks = []) {
  await loadPeople();
  await Promise.all(looks.map(prepareLook));
}
export const previewReady = lookReady;

// Draws a look on a canvas; false while its clothes and hair are still loading.
export function drawPreview(canvas, look, angle = -0.22, close = true) {
  if (!lookReady(look)) return false;
  if (!renderer) init();
  const next = JSON.stringify(look);
  if (key !== next) {
    if (model) model.person.dispose();
    const person = makePerson(0, null, look);
    const motion = new Motion(person);
    motion.seed = 3;
    model = { person, motion };
    scene.add(person.root);
    person.far.visible = false;
    key = next;
  }
  const { person, motion } = model;
  person.root.rotation.y = angle;
  const eye = person.eyeHeight;
  const { width, height } = canvas;
  const span = close ? 0.43 : 2.06;
  const mid = close ? eye - 0.045 : 0.93;
  camera.aspect = width / height;
  const dist = span / 2 / Math.tan((camera.fov * Math.PI) / 360);
  camera.position.set(0, mid + (close ? 0.02 : 0.2), dist);
  camera.lookAt(0, mid, 0);
  camera.updateProjectionMatrix();
  // (standing still, looking at you, a little smile)
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const turned = Math.abs(((angle + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI);
  const to = turned < 1 ? { x: -dist * s, y: camera.position.y, z: dist * c } : { x: 0, y: eye, z: 3 };
  motion.gaze.set(0, 0, 0);
  motion.gazeAt = Infinity;
  motion.blinkAt = Infinity;
  for (let i = 0; i < 12; i++) motion.update(0.2, 4, { pose: 'stand', act: '', smile: 0.32, brow: 0.05, look: to });
  if (renderer.domElement.width !== width || renderer.domElement.height !== height) renderer.setSize(width, height, false);
  renderer.render(scene, camera);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(renderer.domElement, 0, 0);
  return true;
}
