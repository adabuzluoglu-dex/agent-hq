import * as THREE from 'three';
import { makePerson } from './world3d-people.js';

// One small, on-demand renderer for portraits and the fitting mirror.
// There is no second animation loop or copy of the office.
let renderer, scene, camera, model, key;
function init() {
  renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  scene = new THREE.Scene();
  camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 8);
  scene.add(new THREE.HemisphereLight(0xfffaff, 0xb7c9ea, 1.65));
  for (const [x,y,z,color,intensity] of [[-2,3,4,0xffe6d6,2.1],[2,2,-2,0xfff2d9,3.8],[3,.5,2,0xc0ddff,.72]]) {
    const light = new THREE.DirectionalLight(color, intensity);
    light.position.set(x,y,z);
    scene.add(light);
  }
}
export function drawPreview(canvas, look, angle = -.22, close = true) {
  if (!renderer) init();
  const next = JSON.stringify(look);
  if (key !== next) {
    if (model) {
      scene.remove(model.root);
      model.mesh.geometry.dispose();
      model.mesh.material.dispose();
      model.mesh.skeleton.dispose();
    }
    model = makePerson(0, null, look);
    scene.add(model.root);
    for (const a of model.arms) {
      a.shoulder.rotation.z = .085 * a.side;
      a.elbow.rotation.x = -.12;
    }
    for (const leg of model.legs) leg.hip.rotation.z = .045 * leg.side;
    key = next;
  }
  model.root.rotation.y = angle;
  const { width, height } = canvas;
  const span = close ? .58 : 2.13;
  const mid = (close ? 1.63 : .95) * model.mesh.scale.y;
  camera.left = -span * width / height / 2;
  camera.right = -camera.left;
  camera.top = span / 2;
  camera.bottom = -camera.top;
  camera.position.set(0, mid + .075, 3);
  camera.lookAt(0, mid, 0);
  camera.updateProjectionMatrix();
  if (renderer.domElement.width !== width || renderer.domElement.height !== height) renderer.setSize(width, height, false);
  renderer.render(scene, camera);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(renderer.domElement, 0, 0);
}
