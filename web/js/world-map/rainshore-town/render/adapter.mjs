// Main Rain's World world-sdk adapter for Rainshore Town (雨岸微缩町)
// Exports mountWorldMap(params) and default export.

import * as THREE from 'three';
import { createWorldMapShell, disposeObject3D } from 'world-sdk';
import { DYNAMIC_LIGHTING, RENDER_PRESET, ZONES } from './config.mjs';
import { createTextureBank } from './textures.mjs';
import { buildHomeDistrict } from './architecture-home.mjs';
import { buildCommercialDistrict } from './architecture-street.mjs';
import { buildEnvironmentAndHeroes } from './environment.mjs';
import { createCutawayController } from './cutaway.mjs';

function createGlowTracker(textures) {
  const emissives = [];
  const settings = new WeakMap();
  const halos = [];

  function register(material, { day = 0.08, night = 1.45 } = {}) {
    if (!material) return material;
    const entry = { material, day, night };
    emissives.push(entry);
    settings.set(material, entry);
    return material;
  }

  return {
    register,
    mirror(source, target) {
      const entry = settings.get(source);
      if (entry) register(target, entry);
    },
    addHalo(parent, [x, y, z], { color = '#ffd085', scale = 1.3, opacityNight = 0.52 } = {}) {
      const mat = new THREE.SpriteMaterial({
        map: textures.softGlowSprite,
        color,
        transparent: true,
        opacity: opacityNight,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(x, y, z);
      sprite.scale.set(scale, scale, 1);
      sprite.renderOrder = 8;
      parent.add(sprite);
      halos.push({ sprite, mat, opacityNight });
      return sprite;
    },
    update(glowFactor) {
      for (const e of emissives) {
        e.material.emissiveIntensity = THREE.MathUtils.lerp(e.day, e.night, glowFactor);
      }
      const haloGain = Math.pow(THREE.MathUtils.clamp(glowFactor, 0, 1), 1.25);
      for (const h of halos) {
        h.sprite.visible = haloGain > 0.03;
        h.mat.opacity = h.opacityNight * haloGain;
      }
    },
  };
}

export function mountWorldMap(params = {}) {
  let worldRoot = null;
  let cutaway = null;
  let attachRuntime = () => {};
  let detachRuntime = () => {};

  const hooks = ({ group, syncSetting }) => {
    worldRoot = new THREE.Group();
    worldRoot.name = 'rainshore-town-root';
    group.add(worldRoot);

    const textures = createTextureBank();
    // World-scale default tiling repeats for crisp 1:1 architectural surfaces
    textures.cedarPlank.repeat.set(2.5, 2.5);
    textures.yakisugiWood.repeat.set(2.5, 2.0);
    textures.tatamiMat.repeat.set(2.0, 1.5);
    textures.plasterWall.repeat.set(2.5, 2.0);
    textures.brickWall.repeat.set(2.5, 2.0);
    textures.roofTile.repeat.set(3.5, 2.5);
    textures.gardenSoil.repeat.set(2.0, 1.5);
    textures.sidewalkTile.repeat.set(3.0, 3.0);
    textures.canalStone.repeat.set(2.5, 1.0);
    textures.canalStoneBump.repeat.set(2.5, 1.0);
    const glow = createGlowTracker(textures);

    const home = buildHomeDistrict({ textures, glow });
    const street = buildCommercialDistrict({ textures, glow });
    worldRoot.add(home.root, street.root);

    const env = buildEnvironmentAndHeroes({
      worldRoot,
      textures,
      glow,
    });

    // Crisp midnight moonlight rim + warm street bounce for cinematic 3D silhouette separation
    const rimCool = new THREE.DirectionalLight('#7ea2eb', 0.78);
    rimCool.position.set(16, 12, -14);
    const rimWarm = new THREE.DirectionalLight('#edb27e', 0.28);
    rimWarm.position.set(-12, 9, 14);
    worldRoot.add(rimCool, rimWarm);

    // Hoist the eight curated point lights while keeping cutaway-aware sockets.
    const allLights = [...(home.pointLights || []), ...(street.pointLights || [])];
    const hoistedLights = allLights.map(entry => {
      const light = entry.light;
      const socket = new THREE.Object3D();
      socket.position.copy(light.position);
      if (light.parent) {
        light.parent.add(socket);
      } else {
        worldRoot.add(socket);
      }
      worldRoot.add(light);
      return { ...entry, socket };
    });

    let lastGlowFactor = 1.0;
    let firstPersonMode = false;
    const cutawayDesired = { view: 'stack', walls: 'full', roof: 'full' };
    let cutawayFocus = null;
    function syncPointLights(glowFactor = lastGlowFactor) {
      lastGlowFactor = glowFactor;
      for (const item of hoistedLights) {
        item.socket.getWorldPosition(item.light.position);
        let cur = item.socket;
        let hidden = false;
        while (cur) {
          if (!cur.visible) {
            hidden = true;
            break;
          }
          cur = cur.parent;
        }
        const openBonus = item.indoor && cutaway?.isShellAtPositionOpen?.(item.light.position.x, item.light.position.z) ? 1.18 : 1.0;
        const dayFloor = item.indoor ? (firstPersonMode ? 0.34 : 0.14) : 0.04;
        const scale = THREE.MathUtils.lerp(dayFloor, 1.0, glowFactor) * openBonus;
        item.light.intensity = hidden ? 0 : item.baseIntensity * scale;
      }
    }

    let attachedCtx = null;
    let abortCtrl = null;
    let envRT = null;
    let prevSceneEnv = null;
    let prevLocalClipping = false;
    let elapsed = 0;
    const lastCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
    const onCamChange = () => env.invalidateReflections();

    function buildSoftStudioEnv(renderer) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new THREE.Scene();
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(20, 16, 12),
        new THREE.MeshBasicMaterial({ color: '#1b2845', side: THREE.BackSide }),
      );
      const moonPanel = new THREE.Mesh(
        new THREE.PlaneGeometry(14, 10),
        new THREE.MeshBasicMaterial({ color: '#9ab8f2', side: THREE.DoubleSide }),
      );
      moonPanel.position.set(-10, 12, 8);
      moonPanel.lookAt(0, 0, 0);
      const warmPanel = new THREE.Mesh(
        new THREE.PlaneGeometry(12, 8),
        new THREE.MeshBasicMaterial({ color: '#ffbd75', side: THREE.DoubleSide }),
      );
      warmPanel.position.set(10, 4, -8);
      warmPanel.lookAt(0, 0, 0);
      envScene.add(dome, moonPanel, warmPanel);
      const rt = pmrem.fromScene(envScene, 0.06);
      disposeObject3D(envScene);
      pmrem.dispose();
      return rt;
    }

    attachRuntime = ctx => {
      if (!ctx?.camera || !ctx?.renderer || !ctx?.controls) return;
      detachRuntime();
      attachedCtx = ctx;
      const isFirstPerson = Boolean(ctx.isFirstPerson) || ctx.controls.domElement === null;
      firstPersonMode = isFirstPerson;
      prevLocalClipping = Boolean(ctx.renderer.localClippingEnabled);
      ctx.renderer.localClippingEnabled = !isFirstPerson;
      env.setFirstPerson?.(isFirstPerson);
      ctx.camera.layers.enable(1);
      if (ctx.scene && !ctx.scene.environment) {
        envRT = buildSoftStudioEnv(ctx.renderer);
        prevSceneEnv = ctx.scene.environment;
        ctx.scene.environment = envRT.texture;
      }

      abortCtrl = new AbortController();
      cutaway = createCutawayController({
        camera: ctx.camera,
        homeShell: { ...home.homeShell, bounds: ZONES.home },
        commercialShells: (street.commercialShells || []).map(sh => ({ ...sh, bounds: ZONES[sh.id] })),
        glow,
        onChange() {
          syncPointLights();
          env.rainSystem.setHomeOpen(Boolean(cutaway?.isHomeOpen?.()));
          env.invalidateReflections();
          ctx.renderer.shadowMap.needsUpdate = true;
        },
      });
      if (isFirstPerson) {
        cutaway.setFocusTargets(null);
        cutaway.setView('stack');
        cutaway.setWalls('full');
        cutaway.setRoof('full');
        cutaway.snap();
      } else if (cutawayFocus !== null) {
        cutaway.setFocusTargets(cutawayFocus);
      } else {
        cutaway.setView(cutawayDesired.view);
        cutaway.setWalls(cutawayDesired.walls);
        cutaway.setRoof(cutawayDesired.roof);
      }

      ctx.controls.addEventListener('change', onCamChange);
      if (!isFirstPerson) {
        const rootNode = ctx.renderer.domElement?.getRootNode?.();
        const isShadow = typeof ShadowRoot !== 'undefined' && rootNode instanceof ShadowRoot;
        const domRoot = isShadow ? rootNode : document;
        const keyTarget = isShadow ? rootNode : window;
        const isEditable = el => Boolean(
          el && (el.isContentEditable
            || el.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
            || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)),
        );
        keyTarget.addEventListener('keydown', e => {
          if (e.defaultPrevented || e.repeat || e.isComposing || e.keyCode === 229) return;
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key !== 'v' && e.key !== 'V') return;
          const origin = e.composedPath?.()[0] ?? e.target;
          if (isEditable(origin) || isEditable(domRoot?.activeElement)) return;
          if (domRoot?.querySelector?.('dialog[open], .modal.open, #worldMapThemePopover:not([hidden]), #packLibraryBackdrop:not(.hidden)')) return;
          cutawayFocus = null;
          const next = cutaway?.cycle();
          if (next) {
            cutawayDesired.view = next.view;
            cutawayDesired.walls = next.walls;
            cutawayDesired.roof = next.roof;
            syncSetting?.('view', next.view);
            syncSetting?.('walls', next.walls);
            syncSetting?.('roof', next.roof);
          }
        }, { signal: abortCtrl.signal });
      }
      window.addEventListener('resize', onCamChange, { signal: abortCtrl.signal });

      lastCamPos.copy(ctx.camera.position);
      syncPointLights(lastGlowFactor);
      env.invalidateReflections();
    };

    detachRuntime = () => {
      firstPersonMode = false;
      env.setFirstPerson?.(false);
      if (attachedCtx) {
        if (attachedCtx.renderer) attachedCtx.renderer.localClippingEnabled = prevLocalClipping;
        attachedCtx.camera?.layers?.disable(1);
        attachedCtx.controls?.removeEventListener('change', onCamChange);
        if (envRT && attachedCtx.scene && attachedCtx.scene.environment === envRT.texture) {
          attachedCtx.scene.environment = prevSceneEnv;
        }
      }
      envRT?.dispose();
      envRT = null;
      abortCtrl?.abort();
      abortCtrl = null;
      cutaway?.dispose?.();
      cutaway = null;
      attachedCtx = null;
    };

    return {
      ready: Promise.resolve(true),
      capabilities: {
        views: ['stack', 'f1'],
        walls: ['cutaway', 'low', 'full'],
        roof: ['open', 'semi', 'full'],
      },
      setCutawayFocus(targets) {
        cutawayFocus = Array.isArray(targets) ? targets : null;
        if (!firstPersonMode) cutaway?.setFocusTargets(cutawayFocus);
      },
      setView(v) {
        cutawayFocus = null;
        cutawayDesired.view = v === 'f1' ? 'f1' : 'stack';
        if (!firstPersonMode) cutaway?.setView(cutawayDesired.view);
      },
      setWalls(v) {
        cutawayFocus = null;
        cutawayDesired.walls = (v === 'cutaway' || v === 'low') ? v : 'full';
        if (!firstPersonMode) cutaway?.setWalls(cutawayDesired.walls);
      },
      setRoof(v) {
        cutawayFocus = null;
        cutawayDesired.roof = (v === 'open' || v === 'semi') ? v : 'full';
        if (!firstPersonMode) cutaway?.setRoof(cutawayDesired.roof);
      },
      update(frame = {}) {
        const dt = Math.min(Math.max(Number(frame.dt) || 0.016, 0), 0.05);
        elapsed += dt;
        const tod = Number.isFinite(frame.tod) ? frame.tod : 2.0;
        const rain = Number.isFinite(frame.rain) ? frame.rain : 0.85;
        const duskAmt = tod < 1 ? tod : Math.max(0, 2 - tod);
        const nightAmt = Math.max(0, tod - 1);
        const glowFactor = Math.max(duskAmt * 0.78, nightAmt);

        const state = { dt, tod, rain, duskAmt, nightAmt, glowFactor, tramX: env.getTramX() };

        glow.update(glowFactor);
        rimCool.intensity = THREE.MathUtils.lerp(0.22, 0.82, nightAmt);
        rimWarm.intensity = THREE.MathUtils.lerp(0.14, 0.34, Math.max(duskAmt, nightAmt * 0.75));
        if (attachedCtx?.scene) {
          attachedCtx.scene.environmentIntensity = THREE.MathUtils.lerp(0.75, 0.42, nightAmt);
        }
        syncPointLights(glowFactor);

        home.update?.(elapsed, state);
        street.update?.(elapsed, state);
        env.update(elapsed, state);
        cutaway?.update(dt, frame.camDir, { charPos: frame.charPos, charMoving: Boolean(frame.charMoving) });

        if (attachedCtx && attachedCtx.camera.position.distanceToSquared(lastCamPos) > 1e-4) {
          lastCamPos.copy(attachedCtx.camera.position);
          env.invalidateReflections();
        }
      },
      dispose() {
        detachRuntime();
        env.dispose();
        street.dispose();
        home.dispose();
        textures.dispose();
        disposeObject3D(worldRoot);
      },
    };
  };

  const shell = createWorldMapShell({
    ...params,
    lighting: DYNAMIC_LIGHTING,
    renderPreset: RENDER_PRESET,
    hooks,
  });

  const baseOnAttach = shell.onAttach;
  const baseOnDetach = shell.onDetach;
  shell.onAttach = ctx => {
    baseOnAttach?.(ctx);
    attachRuntime(ctx);
  };
  shell.onDetach = () => {
    detachRuntime();
    baseOnDetach?.();
  };

  // Optional debug helpers for preview harness (harmless in host)
  shell.setCutawayMode = m => cutaway?.setMode(m);
  shell.getCutawayMode = () => cutaway?.getMode() ?? 'exterior';
  shell.getCutawayLabel = () => cutaway?.getLabel() ?? '完整外观';
  shell.getCutawayShellStates = () => cutaway?.getShellStates?.() ?? {};

  return shell;
}

export default mountWorldMap;
