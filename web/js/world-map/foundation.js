import * as THREE from 'three';

// Measure horizontal triangle area in root coordinates. A wide, low slab
// carries the building even when a stair, anchor or decoration extends below it.
export function measureFoundation(box, meshes) {
  const span = box.getSize(new THREE.Vector3());
  const minimumArea = span.x * span.z * 0.13;
  const tolerance = Math.max(0.008, Math.min(0.03, Math.max(span.x, span.z) * 0.002));
  const layers = new Map();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), normal = new THREE.Vector3();
  if (minimumArea <= 1e-6) return { y: box.min.y, underside: false };

  for (const { obj, transform } of meshes) {
    const { index, attributes: { position }, groups, drawRange } = obj.geometry;
    if (!position || obj.isInstancedMesh) continue;
    const flip = transform.determinant() < 0 ? -1 : 1;
    const total = index?.count ?? position.count;
    const sections = Array.isArray(obj.material) ? groups : [{ start: 0, count: total, materialIndex: 0 }];
    for (const section of sections) {
      const material = Array.isArray(obj.material) ? obj.material[section.materialIndex] : obj.material;
      if (!material || material.visible === false || (material.transparent && material.opacity < 0.82)) continue;
      const end = Math.min(total, section.start + section.count, drawRange.start + drawRange.count);
      for (let i = Math.max(section.start, drawRange.start); i + 2 < end; i += 3) {
        a.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(transform);
        b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1).applyMatrix4(transform);
        c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2).applyMatrix4(transform);
        if (Math.max(a.y, b.y, c.y) - Math.min(a.y, b.y, c.y) > tolerance) continue;
        normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
        const projected = Math.abs(normal.y) / 2;
        if (projected <= 1e-8 || Math.abs(normal.y) < normal.length() * 0.96) continue;
        const y = (a.y + b.y + c.y) / 3;
        const key = Math.round(y / tolerance);
        if (!layers.has(key)) layers.set(key, { minY: y, area: 0, downward: 0 });
        const layer = layers.get(key);
        layer.minY = Math.min(layer.minY, y);
        layer.area += projected;
        if (normal.y * flip < 0) layer.downward += projected;
      }
    }
  }
  const ordered = [...layers.values()].sort((a, b) => a.minY - b.minY);
  const foundation = ordered.find(layer => layer.area >= minimumArea);
  // The fallback also covers sloped and thin-sheet exteriors.
  return foundation ? { y: foundation.minY, underside: foundation.downward >= minimumArea * 0.8 }
    : { y: box.min.y, underside: false };
}
