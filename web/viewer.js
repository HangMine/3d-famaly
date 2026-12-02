import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

export async function loadObject(url, span) {
  const { scene } = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .loadAsync(url);
  const bounds = new T.Box3().setFromObject(scene),
    size = bounds.getSize(new T.Vector3()),
    center = bounds.getCenter(new T.Vector3());
  const group = new T.Group();
  group.add(scene);
  scene.position.sub(center);
  group.scale.setScalar(span / Math.max(size.x, size.y, size.z, 0.001));
  return group;
}
export function disposeObject(root) {
  if (!root) return;
  root.removeFromParent();
  const textures = new Set(),
    geometries = new Set(),
    materials = new Set();
  root.traverse((n) => {
    if (!n.isMesh) return;
    geometries.add(n.geometry);
    for (const m of [].concat(n.material || [])) {
      materials.add(m);
      for (const v of Object.values(m)) if (v?.isTexture) textures.add(v);
    }
  });
  for (const resource of [...textures, ...geometries, ...materials])
    resource.dispose();
}
export async function modelViewer(canvas, url) {
  const object = await loadObject(url, 2.5);
  if (!canvas.isConnected) {
    disposeObject(object);
    return () => {};
  }
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(1.5, devicePixelRatio));
  const scene = new T.Scene();
  scene.background = new T.Color("#e9eddf");
  scene.add(object, new T.HemisphereLight(0xffffff, 0xb7b9a1, 2.4));
  const light = new T.DirectionalLight(0xffefce, 2);
  light.position.set(3, 5, 4);
  scene.add(light);
  const camera = new T.PerspectiveCamera(38, 1, 0.04, 45);
  camera.position.set(2.9, 1.7, 3.6);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enablePan = false;
  orbit.minDistance = 2;
  orbit.maxDistance = 9;
  function draw() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }
  orbit.addEventListener("change", draw);
  orbit.update();
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  draw();
  return () => {
    observer.disconnect();
    orbit.dispose();
    disposeObject(object);
    renderer.dispose();
    renderer.forceContextLoss();
  };
}
