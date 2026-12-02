import * as T from 'three';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';

const hulls = new WeakMap();
const hiddenMatrix = new T.Matrix4().makeScale(0, 0, 0);

// A rendered tree spans several instance batches. Keep its branches, canopy and
// flight collider together while sharing the original draw calls with the forest.
export class SpellLandscape {
  constructor(trunks) {
    this.trunks = trunks;
    this.targets = [];
    this.probe = new T.Mesh();
    this.box = new T.Box3();
  }
  object(kind, trunk) {
    const target = { kind, trunk, parts: [], bounds: new T.Box3(), point: new T.Vector3(), hidden: false };
    this.targets.push(target);
    return target;
  }
  register(target, mesh, index, matrix, tint) {
    if (!target) return;
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    target.parts.push({ mesh, index, matrix, tint });
    target.bounds.union(this.box.copy(geometry.boundingBox).applyMatrix4(matrix));
    if (target.kind === 'fence') {
      // The centre of a fence bay is often thin air. Aim at the middle post.
      if (target.parts.length === 1 || target.parts.length === 3)
        this.box.getCenter(target.point);
    } else target.bounds.getCenter(target.point);
  }
  pick(ray, max, point) {
    let best = null;
    const hits = [];
    for (const target of this.targets) {
      if (target.hidden || target.bounds.distanceToPoint(ray.ray.origin) > max || !ray.ray.intersectsBox(target.bounds))
        continue;
      for (const part of target.parts) {
        this.probe.geometry = part.mesh.geometry;
        this.probe.material = part.mesh.material;
        this.probe.matrixWorld.copy(part.foliageMatrix ?? part.matrix);
        hits.length = 0;
        this.probe.raycast(ray, hits);
        for (const hit of hits) {
          if (hit.distance >= max) continue;
          max = hit.distance;
          best = target;
          point.copy(hit.point);
        }
      }
    }
    return best;
  }
  show(target, visible) {
    if (target.hidden === !visible) return;
    target.hidden = !visible;
    for (const { mesh, index, matrix, foliageMatrix } of target.parts) {
      mesh.setMatrixAt(index, visible ? (foliageMatrix ?? matrix) : hiddenMatrix);
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (target.trunk) {
      const i = this.trunks.indexOf(target.trunk);
      if (!visible && i >= 0) this.trunks.splice(i, 1);
      if (visible && i < 0) this.trunks.push(target.trunk);
    }
  }
  foliage(target, scale) {
    target.leafScale = scale;
    const shrink = new T.Vector3(scale, scale, scale);
    for (const p of target.parts) {
      if (!p.mesh.userData.foliage) continue;
      p.foliageMatrix = scale === 1 ? null : p.matrix.clone().scale(shrink);
      if (!target.hidden) p.mesh.setMatrixAt(p.index, p.foliageMatrix ?? p.matrix);
      p.mesh.instanceMatrix.needsUpdate = true;
    }
    target.prepared = null;
  }
  blocks(target) {
    return target.parts.map(({ mesh, matrix, foliageMatrix, tint }) => {
      const geometry = mesh.geometry;
      let faces = hulls.get(geometry);
      if (!faces) {
        const attr = geometry.attributes.position;
        const points = Array.from({ length: attr.count }, (_, i) => new T.Vector3().fromBufferAttribute(attr, i));
        const hull = new ConvexHull().setFromPoints(points);
        faces = hull.faces.map((face) => {
          const verts = [];
          let e = face.edge;
          do {
            verts.push(e.head().point);
            e = e.next;
          } while (e !== face.edge);
          return verts;
        });
        hulls.set(geometry, faces);
      }
      const color = tint.clone().multiply(mesh.material.color ?? new T.Color(0xffffff));
      return faces.map((face) => ({
        color,
        points: face.map((p) =>
          p
            .clone()
            .applyMatrix4(foliageMatrix ?? matrix)
            .sub(target.point)
        )
      }));
    });
  }
}
