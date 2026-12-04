// 为「素材库/models/」中尚未配静态缩略图的新增 .glb 模型自动离屏渲染 3D 预览缩略图并缓存
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const cache = new Map();
const pending = new Map();
const queue = [];
let pumping = false;

function disposeObjectTree(root) {
  root?.traverse?.(o => {
    o.geometry?.dispose?.();
    if (o.material) {
      for (const m of [].concat(o.material)) {
        if (!m) continue;
        for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
          m[k]?.dispose?.();
        }
        m.dispose?.();
      }
    }
  });
}

async function pumpQueue() {
  if (pumping || !queue.length) return;
  pumping = true;
  let renderer = null;
  let draco = null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 224;
    canvas.height = 224;
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
    renderer.setSize(224, 224, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#dfe4ec');
    const hemi = new THREE.HemisphereLight('#f2f6ff', '#d8d2c8', 1.15);
    const key = new THREE.DirectionalLight('#fff2dc', 2.0);
    key.position.set(8, 12, 9);
    const fill = new THREE.DirectionalLight('#b9d4ff', 0.65);
    fill.position.set(-7, 6, -6);
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(18, 36),
      new THREE.MeshStandardMaterial({ color: '#e9e7e2', roughness: 0.90 }),
    );
    floor.rotation.x = -Math.PI / 2;
    scene.add(hemi, key, fill, floor);

    const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 160);
    draco = new DRACOLoader();
    draco.setDecoderPath('/vendor/three/draco/');
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);

    const box = new THREE.Box3();
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();

    while (queue.length) {
      const job = queue.shift();
      let model = null;
      try {
        const gltf = await loader.loadAsync(job.url);
        model = gltf.scene;
        scene.add(model);
        model.updateMatrixWorld(true);
        box.setFromObject(model);
        if (!box.isEmpty()) {
          box.getSize(size);
          box.getCenter(center);
          floor.position.y = box.min.y - 0.02;
          const radius = Math.max(0.32, size.length() * 0.5);
          const fovRad = THREE.MathUtils.degToRad(camera.fov);
          const dist = (radius / Math.sin(fovRad * 0.5)) * 1.18;
          const az = THREE.MathUtils.degToRad(-40);
          const el = THREE.MathUtils.degToRad(26);
          const target = new THREE.Vector3(center.x, center.y - size.y * 0.03, center.z);
          camera.position.set(
            target.x + Math.cos(el) * Math.sin(az) * dist,
            target.y + Math.sin(el) * dist,
            target.z + Math.cos(el) * Math.cos(az) * dist,
          );
          camera.lookAt(target);
          camera.updateProjectionMatrix();
        } else {
          camera.position.set(4, 3, 4);
          camera.lookAt(0, 0.8, 0);
        }
        renderer.render(scene, camera);
        const dataUrl = canvas.toDataURL('image/png');
        cache.set(job.key, dataUrl);
        job.resolve(dataUrl);
      } catch {
        job.resolve('');
      } finally {
        if (model) {
          scene.remove(model);
          disposeObjectTree(model);
        }
        pending.delete(job.key);
      }
    }
    floor.geometry.dispose();
    floor.material.dispose();
  } catch {
    while (queue.length) {
      const job = queue.shift();
      pending.delete(job.key);
      job.resolve('');
    }
  } finally {
    draco?.dispose?.();
    renderer?.dispose?.();
    pumping = false;
    if (queue.length) void pumpQueue();
  }
}

export function getCachedPropThumb(key) {
  return cache.get(key) || '';
}

export function requestPropThumb(key, url) {
  if (!key || !url) return Promise.resolve('');
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  if (pending.has(key)) return pending.get(key);
  const p = new Promise(resolve => {
    queue.push({ key, url, resolve });
  });
  pending.set(key, p);
  void pumpQueue();
  return p;
}
