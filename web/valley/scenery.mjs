import { SpellGround } from './spell-ground.mjs';
import * as T from 'three';
import { SpellLandscape } from './spell-landscape.mjs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { ground, mill, riverX, smooth } from './flight.ts';

function generator(seed) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
}
let random = generator(35219);
const between = (a, b) => a + (b - a) * random();
const pick = (list) => list[Math.floor(random() * list.length)];
const tau = Math.PI * 2;
const forms = { leaf: 'BroadleafCrown', rock: 'RiverStone', post: 'GroveTimber', spire: 'FirBoughs' };
const up = new T.Vector3(0, 1, 0);
export const toyLookout = { x: -35, z: 59.5, clearance: 3.7 };
// This patch of the west meadow is level and has a clear view between the trees.
const toys = [
  ['cup', -38.7, 48, -.30], ['truck', -43, 45, .95], ['plane', -31.5, 41, .65],
  ['basketball', -29.7, 48, .45], ['cow', -25.8, 45, -.6]
];
const cherries = [
  { x: -22, z: 23, scale: 1.92, yaw: 0.16 },
  { x: 20, z: 13, scale: 1.16, yaw: -1.31 },
  { x: -28, z: -12, scale: 1.20, yaw: 2.18 }
];

// Trees outside the three landmarks, river stones and fences share instance buffers.
class LandscapeParts {
  batches = new Map();
  trunks = [];
  orchard = [];
  spells = new SpellLandscape(this.trunks);
  compose = new T.Object3D();
  add(type, color, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0, quaternion) {
    const o = this.compose;
    o.position.set(x, y, z);
    o.scale.set(sx, sy, sz);
    o.rotation.set(rx, ry, rz);
    if (quaternion) o.quaternion.copy(quaternion);
    o.updateMatrix();
    if (!this.batches.has(type)) this.batches.set(type, []);
    this.batches.get(type).push([o.matrix.clone(), new T.Color(color), this.target]);
  }
  branch(color, a, b, width) {
    const v = new T.Vector3().fromArray(b).sub(new T.Vector3().fromArray(a));
    const q = new T.Quaternion().setFromUnitVectors(up, v.clone().normalize());
    this.add('post', color, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, width, v.length(), width, 0, 0, 0, q);
  }
  finish(scene, prototypes) {
    for (const [type, items] of this.batches) {
      const source = prototypes.getObjectByName(forms[type]);
      const mesh = new T.InstancedMesh(source.geometry, source.material, items.length);
      mesh.name = forms[type] + 'Instances';
      mesh.userData.foliage = type === 'leaf' || type === 'spire';
      mesh.userData.word = type === 'rock' ? 'rock' : 'tree';
      if (type === 'post') mesh.userData.fenceCount = this.fenceCount;
      items.forEach(([m, c, target], i) => {
        this.spells.register(target, mesh, i, m, c);
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, c);
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
    }
  }
}

function sky(scene, onReady, rift) {
  const texture = new T.TextureLoader().load('/world/horizon.webp', onReady);
  texture.colorSpace = T.SRGBColorSpace;
  const dome = new T.Mesh(
    new T.SphereGeometry(660, 40, 28),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        rift,
        panorama: { value: texture },
        zenith: { value: new T.Color('#217ac5') },
        haze: { value: new T.Color('#a8c8bd') }
      },
      vertexShader: `varying vec3 dir;
      void main(){dir=position; vec3 centered=mat3(viewMatrix)*position;
        gl_Position=projectionMatrix*vec4(centered,1.);gl_Position.z=gl_Position.w;}`,
      fragmentShader: `uniform sampler2D panorama; uniform vec3 zenith,haze; uniform vec4 rift; varying vec3 dir;
      void main(){vec3 d=normalize(dir);float a=atan(d.x,-d.z);
        float u=1.-abs(2.*fract(.21+a/6.2831853)-1.), v=(asin(d.y)+.255)/.96;
        vec3 c=texture2D(panorama,vec2(.012+.976*u,clamp(v,0.,1.))).rgb;
        c=mix(c,zenith,smoothstep(.96,1.22,v));c=mix(c,haze,.12+.25*(1.-smoothstep(.03,.43,v)));
        if(rift.w>.001){
          float proximity=dot(d,normalize(rift.xyz-cameraPosition));
          vec2 chart=vec2(a/6.2831853+.5,asin(d.y)/3.14159+.5)*vec2(420.,210.);
          vec2 cell=floor(chart), uv=fract(chart)-.5;
          float star=fract(sin(dot(cell,vec2(72.13,39.72)))*43758.54);
          float glint=step(.947,star)*exp(-dot(uv,uv)*64.);
          vec3 dusk=c*vec3(.17,.12,.24)+vec3(.032,.019,.071)+vec3(.57,.49,.68)*glint;
          dusk+=vec3(.17,.042,.027)*smoothstep(.77,.992,proximity);
          c=mix(c,dusk,rift.w);
        }
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`
    })
  );
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  scene.add(dome);
}

function stream(scene, spellGround) {
  const patch = new T.Color();
  const waterGeo = new T.PlaneGeometry(1, 400, 18, 190).rotateX(-Math.PI / 2),
    wp = waterGeo.attributes.position,
    waterColors = [];
  for (let i = 0; i < wp.count; i++) {
    const u = wp.getX(i) * 2,
      z = wp.getZ(i);
    wp.setXYZ(i, riverX(z) + u * 10, 0.055, z);
    patch.set('#297f89').lerp(new T.Color('#91cbbc'), smooth(0.18, 0.9, Math.abs(u)) * 0.9 + 0.05 * Math.sin(z * 0.43));
    waterColors.push(patch.r, patch.g, patch.b);
  }
  waterGeo.setAttribute('color', new T.Float32BufferAttribute(waterColors, 3));
  const waterTime = { value: 0 };
  const surface = new T.MeshLambertMaterial({ vertexColors: true });
  surface.onBeforeCompile = (shader) => {
    shader.uniforms.waterTime = waterTime;
    shader.vertexShader =
      'varying vec3 waterPoint;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nwaterPoint=position;');
    shader.fragmentShader =
      'uniform float waterTime; varying vec3 waterPoint;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
      vec3 eye=normalize(cameraPosition-waterPoint);
      vec2 p=waterPoint.xz;
      float t=waterTime*.55;
      float phase=p.y*1.75+1.45*sin(p.x*.80+p.y*.24-t*.5)+t;
      float wave=sin(phase)+.38*sin(2.42*phase+p.x*1.3-t*1.1);
      float fresnel=pow(1.-abs(eye.y),2.);
      vec3 waterNormal=normalize(vec3(.055*cos(phase+p.x*.5),1.,.095*cos(phase)+.04*cos(p.x*1.4-t)));
      vec3 reflected=reflect(-eye,waterNormal);
      float reflection=.5+.5*sin(reflected.x*12.+4.*sin(reflected.z*5.));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.38,.64,.73),fresnel*(.20+.52*reflection));
      float glint=smoothstep(.95,1.20,wave)*smoothstep(.2,.85,sin(p.x*.83+p.y*.31+.8*t));
      diffuseColor.rgb+=vec3(.17,.26,.24)*glint*(.25+.65*fresnel);
      float crossWave=.5+.5*cos(p.x*4.8+p.y*2.9+2.*sin(p.x*1.95-p.y*2.6+t));
      diffuseColor.rgb+=vec3(.034,.064,.050)*pow(.5+.5*cos(p.x*5.1+1.5*sin(p.y*4.1-t)+wave),10.)*
        (.2+.8*crossWave)*(1.-fresnel);`
      );
  };
  const beforeWater=surface.onBeforeCompile;
  surface.onBeforeCompile=(shader,renderer)=>{beforeWater.call(surface,shader,renderer);spellGround.riftShader(shader);};
  const water = new T.Mesh(waterGeo, surface);
  water.userData.word = 'river';
  water.receiveShadow = true;
  scene.add(water);
  const waves = [];
  for (let i = 0; i < 680; i++) {
    const z = between(-161, 161),
      x = riverX(z) + between(-4.7, 4.7),
      w = between(0.15, 0.95);
    waves.push(x - w, 0.085, z, x, 0.085, z + 0.065, x + w, 0.085, z, x + w, 0.085, z, x, 0.085, z - 0.055, x - w, 0.085, z);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(waves, 3));
  scene.add(
    new T.Mesh(
      g,
      new T.MeshBasicMaterial({ color: '#d6f1d5', side: T.DoubleSide, transparent: true, opacity: 0.21, depthWrite: false })
    )
  );
  return waterTime;
}

function millFence(b) {
  const { x, z } = mill;
  for (let i = 0; i < 13; i++) {
    if (i % 3 === 0 && i !== 12) b.target = b.spells.object('fence');
    const px = x - 11 + i * 1.6,
      pz = z + 8 + Math.sin(i * 0.36) * 1.1,
      py = ground(px, pz);
    b.add('post', '#a98760', px, py + 0.64, pz, 0.14, 1.4, 0.14);
    if (i < 12) b.branch('#c6a271', [px, py + 0.88, pz], [px + 1.6, ground(px + 1.6, pz) + 0.88, pz + 0.18], 0.105);
  }
}

function tree(b, x, z, size, blossom = false) {
  const y = ground(x, z),
    t = size;
  b.trunks.push({ x, z, reach: 0.43 * t + 0.3, top: y + 3.7 * t });
  if (blossom) {
    b.orchard.push({ x, z, scale: t, yaw: Math.atan2(z, x) });
    // These draws used to shape a flowering tree. Retain the following trees' seeded positions.
    for (let i = 0; i < 496; i++) random();
    return;
  }
  b.target = b.spells.object('tree', b.trunks.at(-1));
  b.branch('#785e50', [x, y - 0.2, z], [x + 0.22 * t, y + 3.25 * t, z], 0.43 * t);
  const shades = ['#6c9258', '#81aa64', '#92b86b', '#a7bf6b', '#739c69'];
  for (let j = 0; j < 6; j++) {
    const a = (j * tau) / 6 + between(-0.22, 0.22),
      reach = (j === 0 ? 0.2 : between(0.85, 1.38)) * t;
    const px = x + Math.cos(a) * reach,
      pz = z + Math.sin(a) * reach,
      py = y + (j === 0 ? 4.15 : between(2.8, 3.55)) * t;
    if (j) b.branch('#806453', [x + 0.13 * t, y + 1.55 * t, z], [px, py, pz], 0.18 * t);
    b.add('leaf', pick(shades), px, py, pz, t * between(1.55, 2), t * between(1.25, 1.72), t * between(1.5, 1.94), 0, a);
    b.add('leaf', pick(shades), px + 0.48 * t, py + 0.62 * t, pz + 0.18 * t, t * 1.05, t * 0.95, t * 1.13, 0, a * 0.5);
  }
}
function woods(b) {
  for (const { x, z, scale } of cherries) {
    b.trunks.push({ x, z, reach: .43 * scale + .3, top: ground(x, z) + 3.7 * scale });
  }
  // Continue the original forest seed to keep all existing trunks on the same course.
  random = generator(222644186);
  for (let i = 0; i < 108; i++) {
    const a = between(0, tau),
      r = between(30, 163),
      x = Math.sin(a) * r,
      z = Math.cos(a) * r;
    if (Math.abs(x - riverX(z)) < 9 || Math.hypot(x - mill.x, z - mill.z) < 16 || (Math.abs(x) < 22 && Math.abs(z) < 14))
      continue;
    if (i % 3 === 0) {
      tree(b, x, z, between(0.75, 1.72), i % 9 === 0);
      continue;
    }
    const y = ground(x, z),
      s = between(0.72, 1.6);
    b.trunks.push({ x, z, reach: 0.24 * s + 0.3, top: y + 3.2 * s });
    b.target = b.spells.object('tree', b.trunks.at(-1));
    b.add('post', '#856a52', x, y + 1.2 * s, z, 0.22 * s, 2.6 * s, 0.22 * s);
    for (let k = 0; k < 3; k++)
      b.add(
        'spire',
        ['#427964', '#52886a', '#68966d'][k],
        x,
        y + (2.7 + k * 1.25) * s,
        z,
        (1.7 - k * 0.32) * s,
        (3.5 - k * 0.45) * s,
        (1.7 - k * 0.32) * s,
        0,
        i
      );
  }
  for (let i = 0; i < 160; i++) {
    const z = between(-128, 128),
      x = riverX(z) + pick([-1, 1]) * between(3.7, 8.2),
      s = between(0.26, 1.0);
    if (Math.abs(z) < 4) continue;
    b.target = b.spells.object('rock');
    b.add(
      'rock',
      pick(['#8a9b8e', '#b4b4a1', '#9fa79a']),
      x,
      ground(x, z) + 0.15,
      z,
      s * 1.42,
      s * 0.73,
      s,
      0,
      between(0, tau)
    );
  }
  b.target = null;
  for (let i = 0; i < 920; i++) {
    const a = between(0, tau),
      r = between(90, 223),
      x = Math.cos(a) * r,
      z = Math.sin(a) * r;
    if (Math.abs(x - riverX(z)) < 7 || Math.sin(a * 9 + r * 0.07) < -0.48) continue;
    const y = ground(x, z),
      s = between(0.9, 2.1);
    b.add('spire', pick(['#497f6e', '#588b74', '#659378']), x, y + 2.6 * s, z, 1.42 * s, 4.8 * s, 1.42 * s, 0, a);
    b.add('spire', '#719b7e', x, y + 4.15 * s, z, 0.93 * s, 3.4 * s, 0.93 * s, 0, a);
  }
}

function wildflowers(scene, spellGround) {
  const tiles = new Map(),
    tint = new T.Color();
  let tile;
  function vertex(x, y, z, color, bend) {
    tile.points.push(x, y, z);
    tint.set(color);
    tile.colors.push(tint.r, tint.g, tint.b);
    tile.bends.push(bend);
  }
  const greens = ['#68944c', '#88ad50', '#a1b958', '#7aa755', '#b3be5e'];
  function blade(x, y, z, h, w, angle, lean, color) {
    const dx = Math.cos(angle) * w,
      dz = Math.sin(angle) * w;
    const mx=x+.39*lean,mz=z+.035*h,my=y+.57*h;
    vertex(x-dx*.64,y,z-dz*.64,color,0);
    vertex(x+dx*.64,y,z+dz*.64,color,0);
    vertex(mx-dx*.39,my,mz-dz*.39,color,h*.56);
    vertex(x+dx*.64,y,z+dz*.64,color,0);
    vertex(mx+dx*.39,my,mz+dz*.39,color,h*.56);
    vertex(mx-dx*.39,my,mz-dz*.39,color,h*.56);
    vertex(mx-dx*.39,my,mz-dz*.39,color,h*.56);
    vertex(mx+dx*.39,my,mz+dz*.39,color,h*.56);
    vertex(x+lean,y+h,z+.18*h,'#a0b978',h);
  }
  const groups = [
    ['#f392af', '#f7b1bd', '#da789b'],
    ['#f5c95e', '#ffdd8b', '#f2ac5a'],
    ['#b0a3e4', '#a48dd5', '#d5b9e6'],
    ['#fff0c8', '#fff6d8', '#f9d9b3']
  ];
  for (let i = 0; i < 17600; i++) {
    const a = between(0, tau),
      r = Math.sqrt(random()) * (i < 5800 ? 64 : 142);
    let x = Math.cos(a) * r - 4,
      z = Math.sin(a) * r + 8;
    if (i >= 10300) {
      z = between(-44, 84);
      x = 3 + 9 * Math.sin(z * 0.063) + between(-15, 15);
    }
    const y = ground(x, z);
    if (y < 0.55 || (Math.abs(x) < 23 && Math.abs(z) < 3.6) || Math.hypot(x - mill.x, z - mill.z) < 4) continue;
    const key = Math.floor(x / 38) + ',' + Math.floor(z / 38);
    if (!tiles.has(key)) tiles.set(key, { points: [], colors: [], bends: [], flowers: [] });
    tile = tiles.get(key);
    const toyDistance = Math.min(...toys.map(([,tx,tz]) => Math.hypot(x - tx, z - tz)));
    const h = between(0.28, 0.8) * (.12 + .88 * smooth(1.6, 3.0, toyDistance)),
      angle = between(0, tau),
      c = pick(greens);
    blade(x, y - 0.1, z, h, 0.1, angle, 0.15, c);
    blade(x + 0.11, y - 0.09, z - 0.06, h * 0.78, 0.075, angle + 1.4, -0.16, c);
    tile.flowers.push(0, 0, 0, 0, 0, 0);
    const band = Math.sin(x * 0.135 + Math.sin(z * 0.071) * 2.5) + Math.sin(z * 0.104 - x * 0.031);
    if ((band < -0.7 && i < 10300) || random() < 0.13) continue;
    const family =
      band > 0.9 || (i >= 10300 && random() < 0.79)
        ? 0
        : Math.sin(x * 0.09 - z * 0.084) > 0.38
          ? 2
          : Math.cos(z * 0.15) > 0.3
            ? 1
            : 3;
    const color = pick(groups[family]),
      w = between(0.13, 0.28),
      head = y + h * 0.87;
    const cx=x+.11, close=Math.min(Math.hypot(x-26,z+34),Math.hypot(x+34,z-49),Math.hypot(x-riverX(42),z-42))<24;
    const firstFlower=tile.points.length/9;
    const baseColor=groups[family][2],litColor=groups[family][1];
    const leanX=Math.cos(angle)*.09,leanZ=Math.sin(angle)*.09;
    // The same triangle tags that power point-to-read also cover the new blossom silhouettes.
    vertex(x-.012,y,z,'#476c37',0);
    vertex(x+.022,y,z+.014,'#577d39',0);
    vertex(cx,head,z,'#68934a',h);
    const petals=close?5:4;
    for(let j=0;j<petals;j++){
      const d=angle+j*tau/petals, px=Math.cos(d),pz=Math.sin(d);
      const point=(length,side,height,tint)=>vertex(cx+(px*length-pz*side)*w+leanX*length,
        head+w*height+leanZ*px*length,z+(pz*length+px*side)*w,tint,h+w*height);
      point(.08,-.07,0,baseColor);point(.63,-.32,.36,color);point(1,.0,.5,litColor);
      point(.08,-.07,0,baseColor);point(1,0,.5,litColor);point(.63,.32,.36,color);
      if(close){
        point(.63,-.32,.36,color);point(.90,-.24,.51,litColor);point(1,0,.50,litColor);
        point(.63,.32,.36,color);point(1,0,.50,litColor);point(.90,.24,.51,litColor);
      }
    }
    for(let j=0;j<4;j++){
      const u=j*Math.PI/2;
      vertex(cx,head+.065,z,'#ffe58e',h);
      vertex(cx+Math.cos(u)*w*.28,head+.029,z+Math.sin(u)*w*.28,'#d89237',h);
      vertex(cx-Math.sin(u)*w*.28,head+.029,z+Math.cos(u)*w*.28,'#e8b14e',h);
    }
    while(tile.flowers.length<tile.points.length/9) tile.flowers.push(tile.flowers.length>firstFlower?1:0);
  }
  const uniforms = {
    clock: { value: 0 },
    pilot: { value: new T.Vector3() },
    gust: { value: new T.Vector3() },
    age: { value: 100 },
    windFrom: { value: new T.Vector3() },
    windTo: { value: new T.Vector3() },
    windAge: { value: 100 }, trialLane: { value: new T.Vector2(999,999) }
  };
  const mat = new T.MeshLambertMaterial({ vertexColors:true, side:T.DoubleSide, emissive:'#394833', emissiveIntensity:.38 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      'attribute float bend; uniform float clock, age, windAge; uniform vec3 pilot, gust, windFrom, windTo; uniform vec2 trialLane;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vec2 lane=position.xz-trialLane;
      float edge=length(vec2(lane.x-clamp(lane.x,-.5,16.),lane.y));
      transformed.y-=1.35*(1.-smoothstep(1.1,1.65,edge));
      vec2 dp=position.xz-pilot.xz;
      float wash=(1.-smoothstep(0.,4.,length(dp)))*(1.-smoothstep(2.,8.,pilot.y-position.y));
      vec2 dg=position.xz-gust.xz;
      float wave=(1.-smoothstep(0.,2.5,abs(length(dg)-age*7.5)))*(1.-smoothstep(1.8,4.5,age));
      vec2 stroke=windTo.xz-windFrom.xz;
      float reach=max(.01,length(stroke));
      vec2 dir=stroke/reach;
      vec2 localWind=position.xz-windFrom.xz;
      float along=clamp(dot(localWind,dir),0.,reach);
      float breeze=(1.-smoothstep(.5,3.3,length(localWind-dir*along)))*(1.-smoothstep(0.,4.,abs(along-windAge*11.)));
      transformed.xz+=bend*(vec2(.12*sin(clock*1.6+position.z*.3),.04)+wash*.62*dp/(length(dp)+.3)+wave*.95*dg/(length(dg)+.3)+dir*breeze*1.15);`
    );
    spellGround.shader(shader);
  };
  // Let the renderer cull entire flower beds behind the player during a turn.
  for (const bed of tiles.values()) {
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(bed.points, 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(bed.colors, 3));
    geo.setAttribute('bend', new T.Float32BufferAttribute(bed.bends, 1));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    geo.boundingSphere.radius += 1;
    const plants = new T.Mesh(geo, mat);
    plants.receiveShadow=true;
    plants.userData.word = 'grass';
    plants.userData.flowerFaces = Uint8Array.from(bed.flowers);
    scene.add(plants);
  }
  return uniforms;
}

// Give the existing painted Blender landscape a middle distance between the playable
// valley and its mountain panorama. All elevation changes are beyond the flight boundary.
function meadowDetail(terrain, spellGround) {
  terrain.traverse((part) => {
    if (!part.isMesh) return;
    const painted = part.material.clone();
    painted.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'varying vec3 meadowPoint;\n' +
        shader.vertexShader.replace(
          '#include <project_vertex>',
          `
        vec3 base=(modelMatrix*vec4(transformed,1.)).xyz;
        float d=length(base.xz);
        float ridge=(.52+.23*sin(base.x*.032+base.z*.017)+.16*cos(base.z*.061-base.x*.012)+
          .09*sin(base.x*.096+base.z*.038));
        float relief=smoothstep(164.,235.,d)*(3.+clamp(ridge,0.,1.)*11.);
        transformed+=mat3(inverse(modelMatrix))*vec3(0.,relief,0.);
        meadowPoint=base+vec3(0.,relief,0.);
        #include <project_vertex>`
        );
      shader.fragmentShader =
        'varying vec3 meadowPoint;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `
        #include <color_fragment>
        vec2 p=meadowPoint.xz;
        float d=length(p);
        float pasture=sin(p.x*.51+.8*sin(p.y*.33))*cos(p.y*.42-p.x*.12);
        diffuseColor.rgb*=1.+.036*pasture;
        float hills=smoothstep(158.,275.,d);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.17,.30,.31)*(.76+.008*meadowPoint.y),hills*.87);`
        );
      spellGround.shader(shader);
    };
    part.material = painted;
  });
}

export function makeScenery(scene, onReady) {
  random = generator(35219);
  const spellGround = new SpellGround(scene);
  sky(scene, onReady, spellGround.rift);
  const waterTime = stream(scene,spellGround);
  const parts = new LandscapeParts();
  millFence(parts);
  parts.fenceCount = parts.batches.get('post').length;
  woods(parts);
  const plants = wildflowers(scene,spellGround);
  let rotor, windmill, loading, toyLoading;
  const toyTargets = [], fixedTargets = [];
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  async function addLandmarks() {
    const { scene: landmarks } = await loader.loadAsync('/world/landmarks.glb');
    const cherry = landmarks.getObjectByName('SpringCherry');
    const sails = landmarks.getObjectByName('LinenSails');
    const terrain = landmarks.getObjectByName('ValleyTerrain');
    const grove = landmarks.getObjectByName('GroveForms');
    const orchardTree = grove?.getObjectByName('OrchardCherry');
    if (!terrain || !cherry || !sails || !orchardTree || !landmarks.getObjectByName('FlowerBridge') ||
        !landmarks.getObjectByName('SlateWindmill') || !Object.values(forms).every((name) => grove.getObjectByName(name)?.isMesh)) {
      throw new Error('Incomplete Flower Valley landmark model');
    }
    parts.finish(landmarks, grove);
    grove.removeFromParent();
    terrain.userData.word = 'terrain';
    meadowDetail(terrain,spellGround);
    windmill = landmarks.getObjectByName('SlateWindmill');
    windmill.userData.word = 'windmill';
    const bridge = landmarks.getObjectByName('FlowerBridge');
    bridge.userData.word = 'bridge';
    fixedTargets.push({ kind: 'bridge', fixed: true, mesh: bridge, point: new T.Box3().setFromObject(bridge).getCenter(new T.Vector3()) });
    cherry.userData.word = orchardTree.userData.word = 'tree';
    for (const source of [cherry, orchardTree]) source.traverse(part => {
      if (/Blossoms|Petals/.test(part.name)) part.userData.word = 'flower';
    });
    for (const [source, placements] of [[cherry, cherries], [orchardTree, parts.orchard]]) {
      placements.forEach(({ x, z, scale, yaw }, i) => {
        const tree = i === 0 ? source : source.clone();
        tree.position.set(x, ground(x, z), z);
        tree.scale.setScalar(scale);
        tree.rotation.y = yaw;
        landmarks.add(tree);
        fixedTargets.push({ kind: 'cherry', fixed: true, word: 'tree', mesh: tree, point: new T.Vector3(x, tree.position.y + 2.8 * scale, z) });
      });
    }
    const materials = new Set();
    for (const item of fixedTargets) item.bounds = new T.Box3().setFromObject(item.mesh);
    landmarks.traverse((part) => {
      if (!part.isMesh) return;
      part.castShadow = part.receiveShadow = true;
      for (const material of Array.isArray(part.material) ? part.material : [part.material]) materials.add(material);
    });
    for (const material of materials) {
      const previous = material.onBeforeCompile,
        key = material.customProgramCacheKey();
      material.onBeforeCompile = (shader, renderer) => {
        previous.call(material, shader, renderer);
        spellGround.riftShader(shader);
      };
      material.customProgramCacheKey = () => key + '-valley-rift';
    }
    terrain.traverse((part) => { part.castShadow = false; });
    // The valley shadow map is static. Keep it accurate as the sails turn.
    sails.traverse((part) => { part.castShadow = false; });
    scene.add(landmarks);
    rotor = sails;
  }
  return {
    plants, spellGround, waterTime, trunks: parts.trunks, landscape: parts.spells, fixedTargets, toyTargets, millObject: () => windmill,
    sailHub(out) { return rotor.getWorldPosition(out); },
    loadLandmarks() {
      loading ??= addLandmarks().catch((error) => {
        loading = undefined;
        throw error;
      });
      return loading;
    },
    turnSails(clock, extra) {
      if (rotor) rotor.rotation.z = .57 + clock * .32 + extra;
    }
  };
}
