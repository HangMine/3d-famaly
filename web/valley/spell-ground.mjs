import * as T from 'three';
import { ground, riverX } from './flight.ts';

const cells = 384,
  half = cells / 2,
  depthRange = 8;
const index = (x, z) =>
  (T.MathUtils.clamp(Math.floor(z + half), 0, cells - 1) * cells +
    T.MathUtils.clamp(Math.floor(x + half), 0, cells - 1)) *
  4;
// R = char, G = frost, B = excavated depth. The same samples drive the rendered
// ground, its plants, the camera's picking ray and Cannon's contact surface.
export class SpellGround {
  constructor(scene) {
    this.scene = scene;
    this.data = new Uint8Array(cells * cells * 4);
    this.texture = new T.DataTexture(this.data, cells, cells);
    this.texture.magFilter = this.texture.minFilter = T.LinearFilter;
    this.texture.needsUpdate = true;
    this.fullUpload = true;
    this.texture.onUpdate = () => {
      this.fullUpload = false;
    };
    this.ponds = [];
    this.revision = 0;
    this.dirtyGround = null;
    this.rift = { value: new T.Vector4(0, 0, 0, 0) };
  }
  height(x, z) {
    const a = x - 0.5,
      b = z - 0.5,
      i = Math.floor(a + half),
      j = Math.floor(b + half);
    if (i < 0 || j < 0 || i >= cells - 1 || j >= cells - 1) return ground(x, z);
    const k = (j * cells + i) * 4 + 2,
      d = this.data,
      u = a + half - i,
      v = b + half - j;
    const raw = (d[k] * (1 - u) + d[k + 4] * u) * (1 - v) + (d[k + 4 * cells] * (1 - u) + d[k + 4 * cells + 4] * u) * v;
    return ground(x, z) - (raw * depthRange) / 255;
  }
  pondAt(x, z) {
    return this.ponds.findLast(
      (p) => p.mesh.visible && Math.hypot(x - p.x, z - p.z) < p.r && this.height(x, z) < p.y + 0.03
    );
  }
  wet(x, z) {
    return !!this.pondAt(x, z) || (Math.abs(x - riverX(z)) < 9.9 && this.height(x, z) < 0.14);
  }
  floor(x, z) {
    return Math.max(0.09, this.height(x, z), this.pondAt(x, z)?.y ?? -Infinity);
  }
  element(x, z) {
    const i = index(x, z);
    return this.data[i + 1] > 70 ? 'frost' : this.data[i] > 65 ? 'fire' : this.wet(x, z) ? 'water' : 'grass';
  }
  depthChanged(minX, maxX, minZ, maxZ) {
    // The visual height is bilinear and the physics tile samples it every 1.5 m.
    const a = this.dirtyGround;
    this.dirtyGround = {
      minX: Math.min(a?.minX ?? Infinity, minX - 2),
      maxX: Math.max(a?.maxX ?? -Infinity, maxX + 2),
      minZ: Math.min(a?.minZ ?? Infinity, minZ - 2),
      maxZ: Math.max(a?.maxZ ?? -Infinity, maxZ + 2)
    };
    this.revision++;
  }
  restoreCells(samples) {
    if (!samples?.size) return;
    let minX = cells,
      minZ = cells,
      maxX = -cells,
      maxZ = -cells;
    for (const [k, v] of samples) {
      const depth = (v >>> 16) & 255;
      if (this.data[k + 2] !== depth) {
        const x = ((k / 4) % cells) - half,
          z = Math.floor(k / (4 * cells)) - half;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
      }
      this.data[k] = v & 255;
      this.data[k + 1] = (v >>> 8) & 255;
      this.data[k + 2] = depth;
      if (!this.fullUpload) this.texture.addUpdateRange(k, 4);
    }
    this.texture.needsUpdate = true;
    if (minX <= maxX) this.depthChanged(minX, maxX, minZ, maxZ);
  }
  edit() {
    const saved = new Map(),
      reversals = [];
    return {
      saved,
      reversals,
      depth: false,
      undo: () => {
        for (let i = reversals.length - 1; i >= 0; i--) reversals[i]();
        this.restoreCells(saved);
      }
    };
  }
  brush(edit, kind, a, b, r, power = 1) {
    const dx = b.x - a.x,
      dz = b.z - a.z,
      len = dx * dx + dz * dz;
    const minX = Math.max(-half, Math.floor(Math.min(a.x, b.x) - r)),
      maxX = Math.min(half - 1, Math.ceil(Math.max(a.x, b.x) + r));
    const minZ = Math.max(-half, Math.floor(Math.min(a.z, b.z) - r)),
      maxZ = Math.min(half - 1, Math.ceil(Math.max(a.z, b.z) + r));
    let changed = false;
    for (let z = minZ; z <= maxZ; z++) {
      let first = Infinity,
        last = -1;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5 - a.x,
          pz = z + 0.5 - a.z,
          t = len ? T.MathUtils.clamp((px * dx + pz * dz) / len, 0, 1) : 0;
        const f = 1 - Math.hypot(px - t * dx, pz - t * dz) / r;
        if (f <= 0) continue;
        const k = index(x, z),
          d = this.data,
          old = d[k] | (d[k + 1] << 8) | (d[k + 2] << 16),
          q = Math.round(255 * T.MathUtils.smoothstep(f, 0, 0.48));
        if (kind === 'fire') {
          d[k] = Math.max(d[k], q);
          d[k + 1] = Math.min(d[k + 1], 255 - q);
        }
        if (kind === 'frost') {
          d[k + 1] = Math.max(d[k + 1], q);
          d[k] = Math.min(d[k], 255 - q);
        }
        if (kind === 'growth' || kind === 'water') {
          d[k] = Math.min(d[k], 255 - q);
          d[k + 1] = Math.min(d[k + 1], 255 - q);
        }
        if (kind === 'dig') {
          d[k + 2] = Math.max(d[k + 2], Math.round(255 * Math.min(1, power / depthRange) * (1 - (1 - f) ** 2)));
          edit.depth = true;
        }
        if (old === (d[k] | (d[k + 1] << 8) | (d[k + 2] << 16))) continue;
        if (this.pending && !this.pending.has(k)) this.pending.set(k, old);
        if (!edit.saved.has(k)) edit.saved.set(k, old);
        changed = true;
        first = Math.min(first, k);
        last = k;
      }
      if (!this.fullUpload && last >= first) this.texture.addUpdateRange(first, last - first + 4);
    }
    if (changed) {
      this.texture.needsUpdate = true;
      if (kind === 'dig') this.depthChanged(minX, maxX, minZ, maxZ);
    }
  }
  pond(edit, at, r, depth) {
    const previous = this.pondAt(at.x, at.z);
    if (previous) {
      previous.mesh.visible = false;
      edit.reversals.push(() => {
        previous.mesh.visible = true;
      });
      return 'steam';
    }
    this.brush(edit, 'dig', at, at, r, depth);
    const y = ground(at.x, at.z) - depth * 0.36;
    const material = new T.MeshStandardMaterial({
      color: '#63d5d7',
      roughness: 0.19,
      metalness: 0.16,
      transparent: true,
      opacity: 0.85,
      side: T.DoubleSide
    });
    const mesh = new T.Mesh(new T.CircleGeometry(r, 56), material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(at.x, y, at.z);
    mesh.userData.word = 'river';
    this.scene.add(mesh);
    const p = { x: at.x, z: at.z, y, r, mesh };
    this.ponds.push(p);
    edit.reversals.push(() => {
      const n = this.ponds.indexOf(p);
      if (n >= 0) this.ponds.splice(n, 1);
      mesh.removeFromParent();
      mesh.geometry.dispose();
      material.dispose();
    });
    return 'pond';
  }
  riftShader(shader) {
    if (shader.uniforms.valleyRift) return;
    shader.uniforms.valleyRift = this.rift;
    shader.vertexShader =
      'uniform vec4 valleyRift;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `
      #include <project_vertex>
      if(valleyRift.w>.0001){
        vec3 opening=(viewMatrix*vec4(valleyRift.xyz,1.)).xyz;
        // Pull the visible landscape into the far side of the aperture. Folding
        // ground behind the eye across its near plane used to cover the whole spell.
        opening.z-=2.6;
        vec3 offset=mvPosition.xyz-opening;
        float reach=(1.-smoothstep(36.,100.,length(offset)))*smoothstep(2.5,13.,-mvPosition.z);
        float strength=valleyRift.w*reach;
        float angle=strength*strength*(.34+.0035*min(length(offset),70.));
        offset.xy=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*offset.xy;
        mvPosition.xyz=opening+offset*(1.-strength*.97);
        gl_Position=projectionMatrix*mvPosition;
      }`
      );
  }
  shader(shader) {
    shader.uniforms.spellGround = { value: this.texture };
    const header = 'uniform sampler2D spellGround; varying vec2 spellUv;\n';
    shader.vertexShader =
      header +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `
      spellUv=(modelMatrix*vec4(transformed,1.)).xz/384.+.5;
      float excavation=texture2D(spellGround,spellUv).b*8.;
      transformed+=mat3(inverse(modelMatrix))*vec3(0.,-excavation,0.);
      #include <project_vertex>`
      );
    shader.fragmentShader =
      header +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
      vec3 soil=texture2D(spellGround,spellUv).rgb;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.22,.115,.055),smoothstep(.015,.15,soil.b)*.86);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.065,.047,.039),soil.r*.88);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.65,.88,.93),soil.g*.88);`
      );
    this.riftShader(shader);
  }
  reset() {
    for (const p of this.ponds) {
      p.mesh.removeFromParent();
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
    }
    this.ponds.length = 0;
    this.rift.value.w = 0;
    this.data.fill(0);
    this.texture.clearUpdateRanges();
    this.fullUpload = true;
    this.texture.needsUpdate = true;
    this.depthChanged(-half, half, -half, half);
  }
}
