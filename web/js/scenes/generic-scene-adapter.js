import { getRuntimeEnv, houseModuleUrl } from '../core/runtime-env.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { sceneName } from '../core/scene-registry.js';

const DAY = { sunC: '#fff0d8', sunI: 4.4, sunP: [5, 10, 8], sky: '#e0f1ff', ground: '#a9c8af',
  hemiI: 2.3, bounceC: '#fff2db', bounceI: 0.55, night: 0, exp: 1.05, top: '#b9d9e7', bot: '#f2efe0' };
const DUSK = { ...DAY, sunC: '#ffc395', sunI: 3.2, sunP: [-7, 5, 4], sky: '#efbbae', ground: '#83718c',
  night: 0.45, top: '#737ca4', bot: '#f0b7a0' };
const NIGHT = { ...DAY, sunC: '#abbefa', sunI: 1.55, sunP: [-3, 10, 4], sky: '#8398ce', ground: '#2e365b',
  hemiI: 1.4, night: 1, top: '#0c142c', bot: '#293856' };

export function collectObject3DResources(...roots) {
  const resources = new Set();
  for (const root of roots) {
    if (!root || typeof root.traverse !== 'function') continue;
    root.traverse(object => {
      for (const resource of [object.geometry, object.skeleton, object.shadow]) {
        if (resource) resources.add(resource);
      }
      if (object.isInstancedMesh) resources.add(object);
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (!material || resources.has(material)) continue;
        resources.add(material);
        for (const value of Object.values(material)) {
          if (value?.isTexture) resources.add(value);
        }
        for (const uniform of Object.values(material.uniforms ?? {})) {
          if (uniform?.value?.isTexture) resources.add(uniform.value);
        }
      }
    });
  }
  return resources;
}

export function disposeResources(resources) {
  const images = new Set();
  for (const resource of resources) {
    if (resource.isTexture && typeof ImageBitmap !== 'undefined' && resource.image instanceof ImageBitmap) images.add(resource.image);
    resource.dispose();
  }
  for (const image of images) image.close();
}

export function disposeObject3D(...roots) {
  disposeResources(collectObject3DResources(...roots));
}

export function createSceneLoadingManager(manifest, key = manifest.key ?? manifest.id) {
  const env = getRuntimeEnv();
  const base = new URL('/scenes/' + encodeURIComponent(key) + '/', document.baseURI);
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(url => {
    const asset = new URL(url, document.baseURI);
    if (asset.protocol === 'data:' || (asset.protocol === 'blob:' && asset.origin === base.origin)) return url;
    const path = asset.pathname.slice(base.pathname.length);
    if (asset.origin !== base.origin || !asset.pathname.startsWith(base.pathname) ||
        /%2f|%5c/i.test(path) || decodeURIComponent(path).split('/').includes('..')) {
      throw new Error('glTF 资源必须位于当前场景包内');
    }
    asset.searchParams.set('revision', manifest.revision ?? 0);
    return env.assetUrl(asset.href);
  });
  return manager;
}

async function loadModel(manifest, model) {
  const key = manifest.key ?? manifest.id;
  const env = getRuntimeEnv();
  const base = new URL('/scenes/' + encodeURIComponent(key) + '/', document.baseURI);
  const path = model.file.split('/').map(encodeURIComponent).join('/');
  const manager = createSceneLoadingManager(manifest, key);
  // Draco's own manager only fetches the shell's fixed decoder URLs.
  const draco = env.createDracoLoader?.() ?? new DRACOLoader();
  draco.setDecoderPath(houseModuleUrl('../../vendor/three/addons/libs/draco/gltf/', '/js/scenes/generic-scene-adapter.js', import.meta.url));
  const loader = new GLTFLoader(manager);
  loader.setDRACOLoader(draco);
  loader.setMeshoptDecoder(MeshoptDecoder);
  try { return await loader.loadAsync(new URL(path, base).href); }
  finally { draco.dispose(); } // Retire the worker once any in-flight decode has settled.
}

function addModel(group, gltf, options) {
  const pivot = new THREE.Group();
  pivot.add(gltf.scene);
  const scale = options.scale ?? 1;
  if (Array.isArray(scale)) pivot.scale.fromArray(scale);
  else pivot.scale.setScalar(scale);
  pivot.rotation.y = options.yaw ?? 0;
  if (options.centerXZ || options.groundY != null) {
    const box = new THREE.Box3().setFromObject(pivot, true);
    if (!box.isEmpty()) {
      if (options.centerXZ) {
        const center = box.getCenter(new THREE.Vector3());
        pivot.position.set(-center.x, 0, -center.z);
      }
      if (options.groundY != null) pivot.position.y = options.groundY - box.min.y;
    }
  }
  if (options.position) pivot.position.add(new THREE.Vector3().fromArray(options.position));
  gltf.scene.traverse(object => {
    if (!object.isMesh) return;
    object.castShadow = options.castShadow ?? true;
    object.receiveShadow = options.receiveShadow ?? true;
  });
  group.add(pivot);
}

function addLights(group, lights, middle) {
  for (const spec of lights ?? []) {
    const color = spec.color ?? '#ffffff', intensity = spec.intensity ?? 1;
    let light;
    switch (spec.type) {
      case 'directional':
        light = new THREE.DirectionalLight(color, intensity);
        light.target.position.fromArray(middle);
        group.add(light.target);
        break;
      case 'hemisphere':
        light = new THREE.HemisphereLight(color, spec.groundColor ?? '#808080', intensity);
        break;
      case 'point':
        light = new THREE.PointLight(color, intensity, spec.distance ?? 0, spec.decay ?? 2);
        break;
      case 'ambient':
        light = new THREE.AmbientLight(color, intensity);
        break;
    }
    light.position.fromArray(spec.position ?? [middle[0], middle[1] + 4, middle[2]]);
    group.add(light);
  }
}

export function mount({ manifest, options, onArrive, onWalk, onPose, onSettingChange, onLoadError }) {
  const { min, max } = manifest.bounds;
  const middle = min.map((v, i) => (v + max[i]) / 2);
  const width = Math.max(0.5, max[0] - min[0]), depth = Math.max(0.5, max[2] - min[2]);
  const extent = Math.max(width, depth, max[1] - min[1]);
  const env = manifest.environment ?? {};
  const model = typeof manifest.model === 'string' ? { file: manifest.model } : manifest.model;
  const weather = env.weather ?? manifest.capabilities.weather ?? [];
  const capabilities = { ...manifest.capabilities, views: false, walls: false, roof: false, floors: false,
    dayNight: manifest.capabilities.dayNight && env.dayNight !== false,
    weather: weather.includes('rain') ? ['clear', 'rain'] : [] };
  const keys = [DAY, DUSK, NIGHT].map(key => ({
    ...key,
    sunP: key.sunP.map((v, i) => v + middle[i]),
    sunI: env.sunIntensity ?? key.sunI,
    hemiI: env.ambientIntensity ?? key.hemiI,
    bounceI: env.ambientIntensity === 0 ? 0 : key.bounceI,
    top: env.skyColor ?? key.top,
    bot: env.skyColor ?? key.bot,
  }));
  const descriptor = { ...manifest, capabilities, demoScript: [], lighting: {
    keys, bouncePosition: [middle[0] - 6, middle[1] + 6, middle[2] - 8],
    environment: model && env.ambientIntensity !== 0 ? { createScene: () => new RoomEnvironment(), intensity: 0.35 } : undefined,
    shadowTarget: middle, shadowBounds: { left: -extent, right: extent, top: extent, bottom: -extent, near: 0.1, far: extent * 4 + 24 },
    rainTint: ['#788da7', '#b4c4d5'],
  } };
  const fogNear = env.fogNear ?? Math.min(12, (env.fogFar ?? 24) / 2);
  const renderPreset = {
    toneMapping: env.toneMapping, exposure: env.exposure,
    fog: env.fogColor || env.fogNear !== undefined || env.fogFar !== undefined ? {
      color: env.fogColor ?? env.skyColor ?? DAY.bot,
      near: fogNear, far: env.fogFar ?? Math.max(fogNear + 1, extent * 4),
    } : undefined,
  };
  const group = new THREE.Group();
  addLights(group, manifest.lights, middle);

  let disposed = false, gltf, mixer;
  const ready = model
    ? loadModel(manifest, model).then(loaded => {
      if (disposed) {
        disposeObject3D(...loaded.scenes);
        return false;
      }
      gltf = loaded;
      addModel(group, gltf, model);
      if (gltf.animations.length) {
        mixer = new THREE.AnimationMixer(gltf.scene);
        mixer.clipAction(gltf.animations[0]).play();
      }
      return true;
    }).catch(error => {
      if (!disposed) onLoadError?.(error);
      return false;
    }) : Promise.resolve(true);

  const bound = pos => pos.map((v, i) => Math.max(min[i], Math.min(max[i], v)));
  const spots = manifest.spots.map((spot, index) => {
    const fallback = [middle[0] + width * 0.28 * Math.sin(index * 2.4), min[1], middle[2] + depth * 0.28 * Math.cos(index * 2.4)];
    return { ...spot, position: bound(spot.position ?? fallback), yaw: spot.yaw ?? 0,
      pose: spot.pose ?? 'stand', seatHeight: spot.seatHeight ?? (spot.pose === 'sit' ? 0.46 : 0) };
  });
  const rooms = (manifest.rooms ?? []).map(room => ({
    ...room, name: sceneName(room.name), en: room.name?.en,
    defaultSpot: room.defaultSpot ?? spots.find(s => s.room === room.id)?.id,
  }));
  function resolveTarget(input) {
    if (typeof input !== 'string') return null;
    const key = input.trim().toLowerCase();
    const hit = spots.find(s => s.id.toLowerCase() === key || s.label.toLowerCase() === key || s.aliases?.some(a => a.toLowerCase() === key));
    const room = rooms.find(r => [r.id, r.name, r.en, ...(r.aliases ?? [])].some(label => label?.toLowerCase() === key));
    return hit ?? spots.find(s => s.id === room?.defaultSpot) ?? null;
  }

  function mesh(geometry, material, position, yaw = 0) {
    const object = new THREE.Mesh(geometry, material);
    object.position.fromArray(position);
    object.rotation.y = yaw;
    object.castShadow = object.receiveShadow = true;
    group.add(object);
  }
  if (!model || env.groundColor) {
    const surface = new THREE.MeshStandardMaterial({ color: env.groundColor ?? '#8daf9b', roughness: 0.88 });
    mesh(new THREE.BoxGeometry(width, 0.24, depth), surface, [middle[0], min[1] - 0.12, middle[2]]);
  }
  if (!model) {
    const trim = new THREE.MeshStandardMaterial({ color: '#516f69', roughness: 0.82 });
    const marker = new THREE.MeshStandardMaterial({ color: '#cad9b7', roughness: 0.7 });
    mesh(new THREE.BoxGeometry(width + 0.08, 0.1, depth + 0.08), trim, [middle[0], min[1] - 0.28, middle[2]]);
    let timber;
    for (const spot of spots) {
      const [x, y, z] = spot.position;
      mesh(new THREE.CylinderGeometry(0.38, 0.42, 0.04, 32), marker, [x, y + 0.02, z]);
      if (spot.pose !== 'sit' || !spot.seatHeight) continue;
      timber ??= new THREE.MeshStandardMaterial({ color: '#a17c56', roughness: 0.66 });
      const top = spot.seatHeight;
      mesh(new THREE.BoxGeometry(0.95, 0.075, 0.42), timber, [x, y + top - 0.038, z], spot.yaw);
      for (const side of [-1, 1]) {
        const dx = side * 0.34;
        mesh(new THREE.BoxGeometry(0.085, top, 0.34), trim,
          [x + Math.cos(spot.yaw) * dx, y + top / 2, z - Math.sin(spot.yaw) * dx], spot.yaw);
      }
    }
  }
  let rainMesh, rainSeeds;
  if (capabilities.weather.includes('rain')) {
    rainSeeds = Array.from({ length: 150 }, () => [min[0] + Math.random() * width, Math.random(), min[2] + Math.random() * depth]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rainSeeds.length * 6), 3));
    rainMesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: '#dbeaff', transparent: true, opacity: 0.48, depthWrite: false }));
    rainMesh.frustumCulled = false;
    group.add(rainMesh);
  }
  function updateRain(dt) {
    if (!rainMesh) return;
    rainMesh.visible = settings.weather === 'rain';
    if (!rainMesh.visible) return;
    const attr = rainMesh.geometry.attributes.position;
    const height = Math.max(3, max[1] - min[1]);
    rainSeeds.forEach((seed, i) => {
      seed[1] = (seed[1] - dt * 2.8 / height + 1) % 1;
      const y = min[1] + seed[1] * height;
      attr.setXYZ(i * 2, seed[0], y, seed[2]);
      attr.setXYZ(i * 2 + 1, seed[0] + 0.07, y + 0.36, seed[2]);
    });
    attr.needsUpdate = true;
  }

  const settings = { time: options.time ?? 'auto', weather: rainMesh && options.weather === 'rain' ? 'rain' : 'clear' };
  function setSetting(key, value) {
    settings[key] = value;
    onSettingChange(key, value);
  }
  function timeValue() {
    if (!capabilities.dayNight) return 0;
    const hour = new Date().getHours();
    return { day: 0, dusk: 1, night: 2 }[settings.time] ?? (hour < 6 || hour >= 19 ? 2 : hour >= 17 ? 1 : 0);
  }

  let current = resolveTarget(manifest.defaultSpot), target = current, presentation = {};
  let position = [...current.position], yaw = current.yaw, tod = timeValue(), travel = null;
  function getSpotAnchor(id) {
    const spot = spots.find(s => s.id === id);
    if (!spot) return null;
    const { position, yaw, pose, floor, seatHeight } = spot;
    return { position: [...position], yaw, pose, floor, seatHeight };
  }
  function arrive(walked) {
    current = target;
    position = [...current.position];
    yaw = current.yaw;
    travel = null;
    const bedPose = capabilities.bedPose && current.pose === 'lie' ? presentation.bedPose : undefined;
    const petSleep = presentation.petPosture === 'sleep';
    const petSit = presentation.petPosture === 'sit' && current.pose === 'stand';
    onPose(bedPose === 'sit' ? 'sit' : (petSit ? 'sit' : current.pose), {
      seat: current.seatHeight, prop: current.prop, action: current.action, sleeping: bedPose === 'sleep' || petSleep,
    });
    onArrive({ room: current.room, spot: current.id, activity: presentation.activity ?? '',
      emoji: presentation.emoji ?? '', since: presentation.since ?? new Date() }, walked);
  }
  function goTo(input, next = {}) {
    const spot = resolveTarget(input);
    if (!spot) return false;
    target = spot;
    presentation = next;
    const delta = target.position.map((v, i) => v - position[i]);
    const length = Math.hypot(...delta);
    if (length < 0.001) { arrive(false); return true; }
    travel = { start: [...position], delta, length, distance: 0 };
    yaw = Math.atan2(delta[0], delta[2]);
    onPose('stand');
    onWalk(target.room, target.label);
    return true;
  }
  function startAt(input, next = {}) {
    target = resolveTarget(input) ?? resolveTarget(manifest.defaultSpot);
    presentation = next;
    arrive(false);
  }
  function applyTarget(id, next) {
    if (target.id !== id) goTo(id, next);
    else {
      presentation = next;
      if (!travel) arrive(false);
    }
  }

  function advance({ dt }) {
    let step = { x: 0, z: 0 };
    const moving = Boolean(travel);
    if (travel) {
      travel.distance = Math.min(travel.length, travel.distance + dt * 1.35);
      const next = bound(travel.start.map((v, i) => v + travel.delta[i] * travel.distance / travel.length));
      step = { x: next[0] - position[0], z: next[2] - position[2] };
      position = next;
      if (travel.distance >= travel.length) arrive(true);
    }
    tod += (timeValue() - tod) * (1 - Math.exp(-dt * 3));
    updateRain(dt);
    return { lighting: { tod, rain: rainMesh && settings.weather === 'rain' ? 1 : 0 },
      placement: { position, yaw, moving, turnRate: 0, onStair: false, moveVec: step, visible: true, floor: current.floor ?? 1 } };
  }
  function roomPosition(roomId) {
    const room = rooms.find(r => r.id === roomId);
    return room?.position ?? getSpotAnchor(room?.defaultSpot)?.position;
  }
  const traces = { note: '', weather: '' };
  return {
    descriptor, renderPreset, group, advance, ready,
    update({ dt }) { mixer?.update(dt); },
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      if (mixer) {
        mixer.stopAllAction();
        mixer.uncacheRoot(gltf.scene);
        mixer = null;
      }
      disposeObject3D(group, ...(gltf?.scenes ?? []));
      group.clear();
      gltf = null;
    },
    getRooms: () => rooms, getSpots: () => spots, getActions: () => [],
    getSettings: () => ({ ...settings }),
    getPresence: () => ({ room: current.room, spot: current.id, targetRoom: target.room, arrived: !travel }),
    resolveTarget, goTo, startAt, applyTarget, getSpotAnchor,
    setTime: value => { if (capabilities.dayNight && ['auto', 'day', 'dusk', 'night'].includes(value)) setSetting('time', value); },
    setWeather: value => { if (rainMesh && ['clear', 'rain'].includes(value)) setSetting('weather', value); },
    getFollowCameraHint: () => ({ target: [position[0], position[1] + 0.8, position[2]],
      position: [position[0] + 3.1, position[1] + 2.45, position[2] + 3.4] }),
    getRoomFocusHint: id => { const target = roomPosition(id); return target && { target, distance: Math.max(4, extent * 0.7), minElevation: 0.45 }; },
    getRoomLabel: id => { const position = roomPosition(id); return position && { position, visible: true }; },
    getTraces: () => traces,
    setTraces: state => { traces.weather = state.weatherDesc ?? ''; },
  };
}
