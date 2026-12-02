import * as T from "three";
import { Flight, ground } from "./valley/flight.ts";
import { makeScenery } from "./valley/scenery.mjs";
import { loadObject, disposeObject } from "./viewer.js";
import { $, mediaURL } from "./ui.js";

const sites = {
  cottage: { name: "趣忆小屋", x: -15, z: 14, h: 7.6 },
  workshop: { name: "造物工坊", x: 14, z: 17, h: 7.6 },
  meadow: { name: "草地照片架", x: -20, z: 33, h: 3.8 },
};
const park = { x: 13, z: 24 };
function mesh(parent, geometry, color, x, y, z) {
  const m = new T.Mesh(
    geometry,
    new T.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true }),
  );
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}
function box(parent, color, x, y, z, w, h, d) {
  return mesh(parent, new T.BoxGeometry(w, h, d), color, x, y, z);
}
function house(scene, site, workshop) {
  const group = new T.Group(),
    wall = workshop ? "#e7c996" : "#f7e8c7",
    roof = workshop ? "#4e847b" : "#ae654f",
    wood = "#725746";
  group.position.set(site.x, ground(site.x, site.z), site.z);
  box(group, "#a59a83", 0, 0.25, 0, 7.8, 0.6, 5.8);
  box(group, wall, 0, 2.1, 0, 7.2, 3.7, 5.2);
  const cross = new T.Shape();
  cross.moveTo(-4, 0);
  cross.lineTo(0, 2.8);
  cross.lineTo(4, 0);
  cross.closePath();
  mesh(
    group,
    new T.ExtrudeGeometry(cross, { depth: 5.9, bevelEnabled: false }),
    roof,
    0,
    3.9,
    -2.95,
  );
  for (const x of [-3.4, 3.4]) box(group, wood, x, 2.05, 2.66, 0.22, 3.7, 0.16);
  box(group, wood, 0, 1.5, 2.68, 1.35, 2.55, 0.16);
  mesh(group, new T.SphereGeometry(0.08, 8, 8), "#edc477", 0.4, 1.45, 2.82);
  for (const x of [-2.2, 2.2]) {
    box(group, wood, x, 2.15, 2.67, 1.28, 1.4, 0.18);
    box(group, "#b8d0c4", x, 2.16, 2.79, 1.05, 1.15, 0.1);
    box(group, wood, x, 2.16, 2.86, 0.08, 1.15, 0.05);
    box(group, wood, x, 2.16, 2.87, 1.05, 0.08, 0.05);
    box(group, roof, x, 1.42, 2.86, 1.62, 0.24, 0.55);
  }
  box(group, "#a29478", 0, 0.18, 3.05, 2.8, 0.34, 0.92);
  box(group, "#9e826b", 2.5, 5.35, -1, 0.82, 2, 0.82);
  if (workshop) {
    box(group, wood, 4.3, 1, -0.3, 1.8, 0.23, 3);
    for (const z of [-1.5, 0.9]) box(group, wood, 4.3, 0.5, z, 0.55, 1, 0.4);
  }
  scene.add(group);
}
function glider() {
  const group = new T.Group(),
    cream = "#fae4a7",
    leaf = "#6b9477";
  const hull = mesh(group, new T.SphereGeometry(1, 14, 9), cream, 0, 0, 0);
  hull.scale.set(0.57, 0.31, 1.3);
  for (const x of [-1, 1]) {
    const wing = mesh(
      group,
      new T.SphereGeometry(1, 10, 7),
      leaf,
      x * 0.67,
      0.03,
      0.1,
    );
    wing.scale.set(0.85, 0.075, 0.34);
    wing.rotation.z = x * 0.16;
  }
  return group;
}

function foxRider() {
  const rider = new T.Group(),
    fur = "#c97b49";
  mesh(
    rider,
    new T.SphereGeometry(0.32, 12, 9),
    "#466e60",
    0,
    0.25,
    0,
  ).scale.set(0.87, 1.2, 0.9);
  mesh(
    rider,
    new T.SphereGeometry(0.37, 14, 10),
    fur,
    0,
    0.75,
    -0.04,
  ).scale.set(1, 0.95, 1);
  for (const x of [-0.22, 0.22]) {
    mesh(rider, new T.ConeGeometry(0.145, 0.33, 5), fur, x, 1.1, -0.05);
    mesh(rider, new T.SphereGeometry(0.055, 9, 8), "#3b3831", x, 0.79, -0.33);
    mesh(rider, new T.SphereGeometry(0.13, 10, 8), fur, x * 1.35, 0.06, -0.22);
  }
  mesh(rider, new T.SphereGeometry(0.13, 9, 8), "#f1daaf", 0, 0.66, -0.34);
  mesh(rider, new T.SphereGeometry(0.06, 8, 6), "#3b3831", 0, 0.68, -0.45);
  return rider;
}

export async function createWorld(events) {
  const canvas = $("#valley");
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  const scene = new T.Scene();
  scene.background = new T.Color("#b8d4d7");
  scene.fog = new T.FogExp2("#d5dcd1", 0.00325);
  scene.add(new T.HemisphereLight("#f9f2e2", "#81968b", 1.5));
  const sun = new T.DirectionalLight("#fff0d2", 2.2);
  sun.position.set(-58, 81, 45);
  scene.add(sun);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, {
    left: -86,
    right: 86,
    top: 80,
    bottom: -80,
    near: 1,
    far: 220,
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = 0.1;
  sun.shadow.bias = -0.00045;
  const camera = new T.PerspectiveCamera(53, 1, 0.15, 800);
  const land = makeScenery(scene, () => {});
  await land.loadLandmarks();
  house(scene, sites.cottage, false);
  house(scene, sites.workshop, true);
  const board = new T.Group(),
    m = sites.meadow;
  board.position.set(m.x, ground(m.x, m.z), m.z);
  for (const x of [-2.5, 2.5])
    box(board, "#80644e", x, 1.4, 0, 0.22, 2.9, 0.24);
  box(board, "#987956", 0, 2.6, 0, 5.6, 0.19, 0.2);
  box(board, "#987956", 0, 1.0, 0, 5.4, 0.14, 0.18);
  scene.add(board);
  const flight = new Flight();
  flight.trunks = land.trunks;
  flight.extraCollision = (x, y, z, bottom) =>
    [sites.cottage, sites.workshop].some(
      (s) =>
        Math.abs(x - s.x) < 3.9 &&
        Math.abs(z - s.z) < 3 &&
        y - bottom < ground(s.x, s.z) + 6.6,
    );
  const pilot = new T.Group(),
    base = glider(),
    rider = foxRider();
  pilot.add(base, rider);
  scene.add(pilot);
  rider.position.set(0, 0.24, 0.08);
  const labels = $("#labels"),
    markers = [],
    keys = new Set(),
    touchKeys = new Set();
  function label(kind, name, position, action) {
    const b = document.createElement("button");
    b.className = "marker";
    b.dataset.kind = kind;
    b.type = "button";
    b.textContent = name;
    b.onclick = action;
    labels.append(b);
    const info = { b, position, action, kind };
    markers.push(info);
    return info;
  }
  for (const [key, site] of Object.entries(sites))
    label(
      key,
      site.name,
      new T.Vector3(site.x, ground(site.x, site.z) + site.h, site.z),
      () => events.open(key),
    );
  let car,
    carId,
    carMarker,
    revision = 0,
    photos = new T.Group(),
    pictureKey = "",
    mounted = false;
  let running = true,
    flying = false,
    time = 0,
    lastFrame = 0,
    near,
    homeView = true;
  board.add(photos);
  const ray = new T.Raycaster(),
    pointer = new T.Vector2();
  canvas.addEventListener("click", (e) => {
    const bounds = canvas.getBoundingClientRect();
    pointer.set(
      ((e.clientX - bounds.left) / bounds.width) * 2 - 1,
      1 - ((e.clientY - bounds.top) / bounds.height) * 2,
    );
    ray.setFromCamera(pointer, camera);
    const hit = ray
      .intersectObjects(photos.children, true)
      .find((h) => h.object.userData.story);
    if (hit) events.photo(hit.object.userData.story);
  });
  function resetPilot() {
    flight.x = -5;
    flight.z = 43;
    flight.y = Math.max(ground(flight.x, flight.z) + 4, 9);
    flight.heading = 0.08;
    flight.speed = flight.climb = flight.bank = 0;
  }
  function parkCar() {
    if (car) {
      scene.add(car);
      car.position.set(park.x, ground(park.x, park.z) + 1, park.z);
      car.rotation.set(0, -0.65, 0);
    }
    mounted = false;
    base.visible = true;
    rider.position.set(0, 0.24, 0.08);
  }
  function syncPictures(pins) {
    const selected = pins.slice(0, 3),
      key = selected.map((p) => p.id).join("/");
    if (key === pictureKey) return;
    pictureKey = key;
    disposeObject(photos);
    photos = new T.Group();
    board.add(photos);
    selected.forEach((p, i) => {
      const x = (i - (selected.length - 1) / 2) * 1.6;
      const frame = box(photos, "#fff4d4", x, 1.84, 0.15, 1.48, 1.35, 0.12);
      const texture = new T.TextureLoader().load(mediaURL(p.id, true));
      texture.colorSpace = T.SRGBColorSpace;
      const image = new T.Mesh(
        new T.PlaneGeometry(1.28, 1.15),
        new T.MeshBasicMaterial({ map: texture }),
      );
      image.position.set(x, 1.86, 0.23);
      image.userData.story = p.story_id;
      frame.userData.story = p.story_id;
      photos.add(image);
    });
  }
  async function sync(assets, pins) {
    const serial = ++revision;
    syncPictures(pins);
    const a = assets.find((a) => a.ride),
      model = a?.media.find((m) => m.kind === "model");
    const title = a?.unseen ? a.name + " · 看新故事" : a?.name;
    if (model?.id === carId && (car || !model)) {
      if (carMarker) carMarker.b.textContent = title;
      return;
    }
    if (carMarker) {
      carMarker.b.remove();
      markers.splice(markers.indexOf(carMarker), 1);
      carMarker = null;
    }
    parkCar();
    disposeObject(car);
    car = null;
    carId = model?.id;
    if (model) {
      let object;
      try {
        object = await loadObject(mediaURL(model.id), 3.3);
      } catch {
        if (serial === revision) carId = null;
        return;
      }
      if (serial !== revision) {
        disposeObject(object);
        return;
      }
      car = object;
      parkCar();
      carMarker = label(
        "car",
        title,
        new T.Vector3(park.x, ground(park.x, park.z) + 2.4, park.z),
        events.object,
      );
    }
    renderer.shadowMap.needsUpdate = true;
  }
  const direction = new T.Vector3(),
    look = new T.Vector3(),
    desired = new T.Vector3(),
    projection = new T.Vector3();
  function resize() {
    const w = innerWidth,
      h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!flying) overview();
    renderer.shadowMap.needsUpdate = true;
  }
  function overview() {
    const narrow = camera.aspect < 1,
      dist = narrow ? 113 : 63;
    camera.position.set(3, narrow ? 31 : 18, dist);
    camera.lookAt(3, narrow ? 8 : 6, -5);
    camera.updateMatrixWorld();
  }
  function displayLabels() {
    for (const marker of markers) {
      projection.copy(marker.position).project(camera);
      const on =
        projection.z > 0 &&
        projection.z < 1 &&
        Math.abs(projection.x) < 0.95 &&
        Math.abs(projection.y) < 0.9;
      marker.b.hidden =
        !on ||
        (mounted && marker.kind === "car") ||
        (!flying &&
          ((marker.kind === "meadow" && !pictureKey) || marker.kind === "car"));
      if (on) {
        marker.b.style.left = (projection.x + 1) * 50 + "%";
        marker.b.style.top = (1 - projection.y) * 50 + "%";
      }
    }
  }
  function nearby() {
    const options = markers
      .filter((p) => !(mounted && p.kind === "car"))
      .map((p) => [
        p,
        Math.hypot(
          flight.x - p.position.x,
          flight.z - p.position.z,
          (flight.y - p.position.y) * 0.6,
        ),
      ]);
    options.sort((a, b) => a[1] - b[1]);
    const chosen = options[0]?.[1] < 10 ? options[0][0] : null;
    if (chosen === near) return;
    near = chosen;
    events.action(near ? "打开" + near.b.textContent : "", near?.action);
  }
  function step(dt) {
    time += dt;
    const held = (code) => keys.has(code) || touchKeys.has(code);
    if (flying && !document.querySelector("dialog[open]")) {
      flight.step(dt, {
        turn:
          Number(held("ArrowRight") || held("KeyD")) -
          Number(held("ArrowLeft") || held("KeyA")),
        throttle: Number(held("ArrowUp") || held("KeyW")),
        lift: Number(held("KeyE")) - Number(held("KeyQ")),
      });
      pilot.position.set(flight.x, flight.y, flight.z);
      pilot.rotation.set(0, -flight.heading, flight.bank, "YXZ");
      direction.set(Math.sin(flight.heading), 0, -Math.cos(flight.heading));
      desired.copy(pilot.position).addScaledVector(direction, -8.3);
      desired.y += 3.7;
      desired.y = Math.max(desired.y, ground(desired.x, desired.z) + 1.3);
      camera.position.lerp(desired, 1 - Math.exp(-6 * dt));
      look.copy(pilot.position).addScaledVector(direction, 4);
      look.y += 0.55;
      camera.lookAt(look);
      $("#location").textContent = flight.place();
      nearby();
    }
    land.waterTime.value = time;
    land.plants.clock.value = time;
    land.plants.pilot.value.copy(pilot.position);
    land.turnSails(time, 0);
  }
  function draw() {
    pilot.visible = flying;
    camera.updateMatrixWorld();
    renderer.render(scene, camera);
    displayLabels();
  }
  function tick(t) {
    requestAnimationFrame(tick);
    if (!running || document.hidden) {
      lastFrame = 0;
      return;
    }
    // A quiet map needs fewer frames than an actively steered flight.
    if (lastFrame && t - lastFrame < (flying ? 15 : 60)) return;
    step(lastFrame ? Math.min(0.08, (t - lastFrame) / 1000) : 1 / 60);
    lastFrame = t;
    draw();
  }
  const controlCodes = new Set([
    "ArrowUp",
    "ArrowLeft",
    "ArrowRight",
    "KeyW",
    "KeyA",
    "KeyD",
    "KeyE",
    "KeyQ",
    "Space",
  ]);
  window.addEventListener("keydown", (e) => {
    if (
      !flying ||
      !running ||
      document.querySelector("dialog[open]") ||
      !controlCodes.has(e.code)
    )
      return;
    if (e.code === "Space" && e.target.closest?.("button,a")) return;
    e.preventDefault();
    keys.add(e.code);
    if (e.code === "Space" && !e.repeat) near?.action();
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));
  window.addEventListener("blur", () => {
    keys.clear();
    touchKeys.clear();
  });
  for (const b of document.querySelectorAll("#touch button")) {
    b.onpointerdown = (e) => {
      b.setPointerCapture(e.pointerId);
      touchKeys.add(b.dataset.key);
    };
    b.onlostpointercapture =
      b.onpointercancel =
      b.onpointerup =
        () => touchKeys.delete(b.dataset.key);
  }
  function jump(kind) {
    const site = sites[kind];
    if (!site) return;
    flight.x = site.x;
    flight.z = site.z + 8;
    flight.y = ground(flight.x, flight.z) + 3.7;
    flight.heading = 0;
    flight.speed = 0;
    homeView = false;
    if (!flying) {
      const floor = ground(site.x, site.z);
      if (kind === "workshop") {
        camera.position.set(site.x - 5, floor + 6.8, site.z + 13);
      } else {
        camera.position.set(site.x + 7, floor + 6.5, site.z + 17);
      }
      camera.lookAt(site.x + 2.5, floor + 3.5, site.z);
      draw();
    }
  }
  function fly(on) {
    flying = on;
    keys.clear();
    touchKeys.clear();
    near = undefined;
    events.action("", null);
    if (on) {
      if (homeView) resetPilot();
      camera.position.set(flight.x, flight.y + 3.8, flight.z + 8);
      homeView = false;
    } else {
      parkCar();
      overview();
    }
    if (running) draw();
  }
  resetPilot();
  resize();
  draw();
  canvas.classList.add("ready");
  window.addEventListener("resize", resize);
  requestAnimationFrame(tick);
  window.render_game_to_text = () =>
    JSON.stringify({
      mode: flying ? "flight" : "map",
      active: running,
      coordinates: "x east, y up, negative z north",
      player: {
        x: +flight.x.toFixed(2),
        y: +flight.y.toFixed(2),
        z: +flight.z.toFixed(2),
      },
      mount: mounted ? "family-car" : "glider",
      places: Object.keys(sites),
      photos: photos.children.length / 2,
      near: near?.kind || null,
    });
  window.advanceTime = (ms) => {
    for (let i = 0; i < Math.min(600, Math.ceil(ms / 16.67)); i++) step(1 / 60);
    draw();
  };
  return {
    sync,
    jump,
    fly,
    setActive(on) {
      running = on;
      if (on && !flying) overview();
      keys.clear();
      touchKeys.clear();
    },
    async mount(asset) {
      const model = asset.media.find((m) => m.kind === "model");
      if (!model || carId !== model.id || !car)
        throw Error("这件物品暂时无法骑乘");
      jump("workshop");
      flight.x = park.x;
      flight.z = park.z;
      flight.y = ground(park.x, park.z) + 2.8;
      // The ai-blog model's front is +X. Flower Valley flies along local -Z.
      pilot.add(car);
      car.position.set(0, 0, 0);
      car.rotation.set(0, Math.PI / 2, 0);
      mounted = true;
      base.visible = false;
      const saddle = car.getObjectByName("Recessed_saddle_insert");
      rider.position.set(0, 0.28, 0.3);
      if (saddle) {
        const bounds = new T.Box3().setFromObject(saddle),
          seat = bounds.getCenter(new T.Vector3());
        seat.y = bounds.max.y;
        pilot.worldToLocal(seat);
        rider.position.copy(seat);
      }
      flight.heading = -1.7;
      camera.position.set(
        flight.x - Math.sin(flight.heading) * 8,
        flight.y + 3.7,
        flight.z + Math.cos(flight.heading) * 8,
      );
      step(0);
      draw();
    },
  };
}
