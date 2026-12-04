import { getRuntimeEnv } from './runtime-env.js';
import * as THREE from 'three';

const W = 768, H = 1024, PET_W = 1152;

export function figurePicks(pack, scheme) {
  const preset = pack.presets.find((p) => p.id === scheme);
  const parts = scheme?.split('-') ?? [];
  return preset?.pick ?? Object.fromEntries(pack.axes.map((axis, i) => [
    axis.id, axis.options.find((option) => option.id === parts[i])?.id ?? axis.options[0].id,
  ]));
}

export function createFigureSandboxHost({ mirror, onStatus = () => {} } = {}) {
  const env = getRuntimeEnv();
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const preview = mirror?.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  let generation = 0, session = null;
  let hasPixels = false, dom = false;
  let lastProjection = null, hover = null, occlusion = null;

  function paintPreview() {
    if (!preview) return;
    preview.clearRect(0, 0, mirror.width, mirror.height);
    const width = mirror.height * W / H;
    preview.drawImage(canvas, (mirror.width - width) / 2, 0, width, mirror.height);
  }

  function retire(old) {
    clearTimeout(old.timeout);
    old.listeners?.abort();
    old.iframe.style.visibility = 'hidden';
    if (old.port) {
      old.port.postMessage({ type: 'dispose', generation: old.generation });
      // Allow the body to dispose its renderer before destroying the browsing context.
      setTimeout(() => {
        old.port.close();
        old.iframe.remove();
      }, 160);
    } else old.iframe.remove();
  }

  function clear() {
    if (session) retire(session);
    session = null;
    hasPixels = dom = false;
    hover = null;
    occlusion = null;
    ctx.clearRect(0, 0, W, H);
    texture.needsUpdate = true;
    paintPreview();
  }

  function postPet(s, payload) {
    s.iframe.contentWindow?.postMessage(payload, '*');
  }

  function syncPetPoseAndMotion(s, state) {
    const { moving, mirror, fast, pose, talk, night } = state || {};
    const nextStill = !moving;
    const nextTheme = night ? 'dark' : 'light';
    const patch = {};
    if (s.still !== nextStill) {
      s.still = nextStill;
      patch.still = nextStill;
    }
    if (s.theme !== nextTheme) {
      s.theme = nextTheme;
      patch.theme = nextTheme;
    }
    if (patch.still !== undefined || patch.theme !== undefined) {
      postPet(s, { t: 'set', state: patch });
    }
    const now = performance.now();
    if (talk > 0.2 && now - s.lastTalkAt >= 120) {
      s.lastTalkAt = now;
      postPet(s, { t: 'talk' });
    }
    const layout = s.layout;
    if (['drag', 'air', 'dance', 'dizzy'].includes(layout?.mode)) return;
    const canWalk = s.pet?.can?.walk !== false && s.pack?.can?.walk !== false;
    const facing = mirror ? -1 : 1;
    if (moving && canWalk) {
      if (!s.walking) {
        s.actionPose = undefined;
        s.lastBasePose = undefined;
      }
      const wantFast = Boolean(fast);
      const start = PET_W / 2 - facing * 132;
      const end = PET_W / 2 + facing * 170;
      const drift = Number.isFinite(layout?.x) ? (layout.x - PET_W / 2) * facing : 0;
      const modeOk = layout?.mode === (wantFast ? 'run' : 'walk') || (wantFast && layout?.mode === 'walk');
      if (!s.walking || s.walkFast !== wantFast || !modeOk || layout?.facing !== facing || drift > 110) {
        postPet(s, { t: 'place', x: start, facing });
        postPet(s, { t: 'walk', x: end, run: wantFast, id: 'world-walk' });
        s.walkFast = wantFast;
      }
      s.walking = true;
      s.currentPose = undefined;
      return;
    }
    if (s.walking) {
      s.walking = false;
      s.walkFast = false;
      postPet(s, { t: 'stop-walk', id: 'world-walk' });
      postPet(s, { t: 'place', x: PET_W / 2, facing });
    } else if (layout && layout.facing !== facing) {
      postPet(s, { t: 'place', x: PET_W / 2, facing });
    }
    if (now < s.actionUntil) return;
    const basePose = pose || 'stand';
    if (s.lastBasePose !== undefined && s.lastBasePose !== basePose) s.actionPose = undefined;
    s.lastBasePose = basePose;
    const wantPose = s.actionPose || basePose;
    if (s.currentPose !== wantPose || ((wantPose === 'sit' || wantPose === 'sleep') && layout?.mode === 'idle')) {
      s.currentPose = wantPose;
      postPet(s, { t: 'do', word: wantPose });
    }
  }

  function send(type, data = {}) {
    if (!session?.ready) return false;
    if (session.pet) {
      if (type === 'scheme') {
        if (session.pack.id === 'coo') {
          postPet(session, { t: 'set', state: { skin: figurePicks(session.pack, data.scheme) } });
        } else {
          postPet(session, { t: 'scheme', id: data.scheme, fade: 0.25 });
        }
        return true;
      }
      if (type === 'do') {
        if (data.word === 'sleep') {
          session.actionPose = 'sleep';
          if (!session.walking) {
            session.currentPose = 'sleep';
            postPet(session, { t: 'do', word: 'sleep' });
          }
          return true;
        }
        if (data.word === 'sit') {
          session.actionPose = 'sit';
          if (!session.walking) {
            session.currentPose = 'sit';
            postPet(session, { t: 'do', word: 'sit' });
          }
          return true;
        }
        if (data.word === 'wake') {
          const awakeWord = session.lastBasePose === 'sit' ? 'sit' : 'stand';
          session.actionPose = session.lastBasePose === 'sleep' ? awakeWord : undefined;
          if (!session.walking) {
            session.currentPose = awakeWord;
            session.actionUntil = performance.now() + 450;
            postPet(session, { t: 'do', word: awakeWord });
          }
          return true;
        }
        if (['jump', 'hop', 'spin', 'turn', 'dance', 'dizzy', 'stand', 'look', 'walk', 'run', 'flap'].includes(data.word)) {
          session.actionPose = data.word === 'stand' && session.lastBasePose === 'sleep' ? 'stand' : undefined;
          if (!session.walking) {
            postPet(session, { t: 'do', word: 'stand' });
            session.actionUntil = performance.now() + 2800;
            session.currentPose = data.word === 'stand' ? 'stand' : undefined;
          }
        }
        if (!session.walking) postPet(session, { t: 'do', word: data.word });
        return true;
      }
      if (type === 'tick') {
        syncPetPoseAndMotion(session, data.state);
        postPet(session, { t: 'tick', dt: data.dt, draw: Boolean(lastProjection?.visible) });
        return true;
      }
      if (type === 'pointer') {
        const centerX = Number.isFinite(session.layout?.x) && session.layout.x > 0 ? session.layout.x : PET_W / 2;
        const point = data.point ? { ...data.point, x: data.point.x + (centerX - W / 2) } : data.point;
        postPet(session, { t: 'pointer', type: data.event, p: point });
        return true;
      }
      postPet(session, { t: type, ...data });
      return true;
    }
    session.port.postMessage({ ...data, type, generation: session.generation });
    return true;
  }

  function applyProjectionStyle() {
    if (!session || !dom) return;
    const iframe = session.iframe;
    const visible = Boolean(lastProjection?.visible) && !occlusion?.occluded;
    iframe.style.visibility = visible ? 'visible' : 'hidden';
    if (!visible) return;
    const scale = lastProjection.height / H;
    const centerX = session.pet
      ? (Number.isFinite(session.layout?.x) && session.layout.x > 0 ? session.layout.x : PET_W / 2)
      : W / 2;
    iframe.style.transform = 'translate(' + (lastProjection.x - centerX * scale) + 'px,' + lastProjection.top + 'px) scale(' + scale + ')';
    if (occlusion?.maskUrl) {
      const maskLeft = Math.round(centerX - W / 2);
      const cssMask = `url("${occlusion.maskUrl}")`;
      iframe.style.clipPath = '';
      iframe.style.maskImage = cssMask;
      iframe.style.webkitMaskImage = cssMask;
      iframe.style.maskRepeat = 'no-repeat';
      iframe.style.webkitMaskRepeat = 'no-repeat';
      iframe.style.maskPosition = `${maskLeft}px 0px`;
      iframe.style.webkitMaskPosition = `${maskLeft}px 0px`;
      iframe.style.maskSize = `${W}px ${H}px`;
      iframe.style.webkitMaskSize = `${W}px ${H}px`;
    } else {
      iframe.style.maskImage = '';
      iframe.style.webkitMaskImage = '';
      iframe.style.clipPath = occlusion && (occlusion.clipTop > 0 || occlusion.clipBottom > 0)
        ? `inset(${occlusion.clipTop}% 0 ${occlusion.clipBottom}% 0)` : '';
    }
  }

  function showProjection(p) {
    lastProjection = p;
    applyProjectionStyle();
  }

  function setOcclusion(next) {
    const normalized = next
      ? {
        occluded: Boolean(next.occluded),
        clipTop: next.clipTop || 0,
        clipBottom: next.clipBottom || 0,
        maskUrl: typeof next.maskUrl === 'string' ? next.maskUrl : '',
        maskKey: typeof next.maskKey === 'string' ? next.maskKey : (typeof next.maskUrl === 'string' ? next.maskUrl : ''),
      }
      : null;
    if ((!normalized && !occlusion) || (normalized && occlusion
      && normalized.occluded === occlusion.occluded
      && normalized.clipTop === occlusion.clipTop
      && normalized.clipBottom === occlusion.clipBottom
      && normalized.maskKey === occlusion.maskKey)) return;
    occlusion = normalized;
    applyProjectionStyle();
  }

  function receive(s, event) {
    const message = event.data;
    if (s !== session || message?.generation !== s.generation) {
      message?.bitmap?.close?.();
      return;
    }
    if (message.type === 'error') {
      clear();
      onStatus('error', message.message);
      return;
    }
    if (message.type === 'ready') {
      s.ready = true;
      if (s.scheme !== s.startScheme) send('scheme', { scheme: s.scheme });
      for (const word of s.actions.splice(0)) send('do', { word });
      return;
    }
    if (message.type !== 'frame' || message.frame !== s.frame || !s.inFlight) {
      message.bitmap?.close?.();
      return;
    }
    s.inFlight = false;
    clearTimeout(s.timeout);
    if (message.pending || message.scheme !== s.scheme) {
      message.bitmap?.close?.();
      return;
    }
    const previous = hasPixels ? 'pixel' : dom ? 'dom' : 'loading';
    if (message.bitmap) {
      try {
        ctx.clearRect(0, 0, W, H);
        ctx.drawImage(message.bitmap, 0, 0);
        texture.needsUpdate = true;
        paintPreview();
      } finally { message.bitmap.close(); }
    }
    hasPixels = message.pixelCapture === true && !!message.bitmap;
    dom = !hasPixels;
    s.presented = { state: s.frameState, scheme: message.scheme };
    s.iframe.style.visibility = 'hidden';
    if (dom) showProjection(lastProjection);
    const status = hasPixels ? 'pixel' : 'dom';
    if (status !== previous) onStatus(status);
  }

  function activate(pack, scheme) {
    if (session?.pack.id === pack.id && session.pack.revision === pack.revision) {
      if (session.scheme !== scheme) {
        session.scheme = scheme;
        send('scheme', { scheme });
      }
      return;
    }
    clear();
    if (env.embedded) { activatePet(pack, scheme); return; }
    const iframe = document.createElement('iframe');
    iframe.title = pack.name;
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.referrerPolicy = 'no-referrer';
    iframe.className = 'world-figure-sandbox';
    iframe.style.cssText = 'position:fixed;left:0;top:0;width:768px;height:1024px;'
      + 'border:0;background:transparent;color-scheme:normal;pointer-events:none;transform-origin:top left;visibility:hidden;z-index:2';
    const s = {
      iframe, pack, scheme, startScheme: scheme, generation: ++generation,
      port: null, ready: false, presented: null, deadline: performance.now() + 65000, frame: 0, inFlight: false, elapsed: 0, actions: [],
    };
    session = s;
    onStatus('loading');
    s.timeout = setTimeout(() => {
      if (session !== s) return;
      clear();
      onStatus('error', '角色帧加载超时');
    }, 45000);
    iframe.addEventListener('load', () => {
      if (session !== s) return;
      const channel = new MessageChannel();
      s.port = channel.port1;
      s.port.onmessage = (event) => receive(s, event);
      s.startScheme = s.scheme;
      // The receiving iframe has an opaque origin. It binds the port only from its parent.
      iframe.contentWindow.postMessage({
        type: 'world-figure-init', generation: s.generation, pack, scheme: s.startScheme,
      }, '*', [channel.port2]);
    }, { once: true });
    iframe.src = '/world-figure-frame?pack=' + encodeURIComponent(pack.id);
    env.stageEl.append(iframe);
  }

  function activatePet(pack, scheme) {
    const pet = env.petAppearance?.descriptors?.[pack.id]
      || (env.petAppearance?.descriptor?.id === pack.id ? env.petAppearance.descriptor : null);
    if (!pet) { onStatus('error', '桌宠形象暂未连接'); return; }
    const iframe = document.createElement('iframe');
    iframe.title = pack.name;
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.referrerPolicy = 'no-referrer';
    iframe.className = 'world-figure-sandbox';
    iframe.style.cssText = 'position:absolute;left:0;top:0;width:1152px;height:1024px;border:0;'
      + 'background:transparent;color-scheme:normal;pointer-events:none;transform-origin:top left;visibility:hidden;z-index:2';
    const s = {
      iframe, pack, scheme, startScheme: scheme, pet, ready: false, elapsed: 0, frame: 0, actions: [],
      inFlight: false, deadline: performance.now() + 65000,
      layout: null, walking: false, walkFast: false, currentPose: undefined, actionPose: undefined, lastBasePose: undefined,
      still: true, theme: 'dark', actionUntil: 0, lastTalkAt: 0,
    };
    session = s;
    onStatus('loading');
    const listeners = new AbortController();
    s.listeners = listeners;
    window.addEventListener('message', event => {
      if (session !== s || event.source !== iframe.contentWindow || event.origin !== 'null') return;
      const msg = event.data;
      if (msg?.t === 'loaded') {
        s.startScheme = s.scheme || pet.scheme;
        const initScheme = s.startScheme;
        const initSkin = pack.id === 'coo' && initScheme
          ? { ...(pet.skin || {}), figure: pack.id, ...figurePicks(pack, initScheme) }
          : pet.skin;
        postPet(s, {
          t: 'init', entry: pet.entry, export: pet.exportName, base: pet.baseUrl,
          model: pet.model, scheme: initScheme, theme: 'dark', language: env.language,
          start: { x: PET_W / 2, facing: 1, enter: false, skin: initSkin },
          bounds: { W: PET_W, H, floorY: 986, S: pack.id === 'coo' ? 1.88 : 2.66 },
        });
      } else if (msg?.t === 'ready') {
        s.ready = true;
        clearTimeout(s.timeout);
        postPet(s, { t: 'set', state: { roam: 'off', still: true } });
        if (s.scheme && s.scheme !== s.startScheme) send('scheme', { scheme: s.scheme });
        for (const word of s.actions.splice(0)) send('do', { word });
      } else if (msg?.t === 'frame') {
        clearTimeout(s.timeout);
        s.inFlight = false;
        if (msg.layout) s.layout = msg.layout;
        const firstFrame = !dom;
        dom = true;
        s.presented = { state: s.frameState, scheme: s.scheme };
        showProjection(lastProjection);
        if (firstFrame) onStatus('dom');
      } else if (msg?.t === 'error') {
        clear();
        onStatus('error', msg.message);
      }
    }, { signal: listeners.signal });
    s.timeout = setTimeout(() => {
      if (session !== s) return;
      clear();
      onStatus('error', '桌宠形象加载超时');
    }, 10000);
    iframe.src = pet.frameUrl;
    env.stageEl.append(iframe);
  }

  function step(dt, state) {
    const s = session;
    if (!s?.ready) return;
    if (!s.presented && performance.now() > s.deadline) {
      clear();
      onStatus('error', '角色首帧未产生像素');
      return;
    }
    s.elapsed = Math.min(0.05, s.elapsed + dt);
    if (s.inFlight || s.elapsed < 1 / 40) return;
    s.inFlight = true;
    clearTimeout(s.timeout);
    s.timeout = setTimeout(() => {
      if (session !== s) return;
      clear();
      onStatus('error', '角色帧响应超时');
    }, s.frame === 0 ? 45000 : 15000);
    s.frameState = state;
    send('tick', { dt: s.elapsed, frame: ++s.frame, state });
    s.elapsed = 0;
    if (hover) {
      send('pointer', hover);
      hover = null;
    }
  }

  function pointer(event) {
    if (!session?.ready || !mirror) return;
    const box = mirror.getBoundingClientRect();
    const kind = event.type.slice('pointer'.length);
    const relativeWidth = mirror.height * W / (H * mirror.width);
    const x = (event.clientX - box.left) / Math.max(1, box.width);
    const point = {
      x: (0.5 + (x - 0.5) / relativeWidth) * W,
      y: (event.clientY - box.top) / Math.max(1, box.height) * H,
    };
    if (kind === 'move') hover = { event: kind, point };
    else {
      hover = null;
      if (kind === 'down') mirror.setPointerCapture?.(event.pointerId);
      send('pointer', { event: kind, point });
    }
  }

  for (const kind of ['down', 'move', 'up', 'cancel', 'leave']) mirror?.addEventListener('pointer' + kind, pointer);
  env.listen(window, 'pagehide', clear);
  env.own(() => { clear(); texture.dispose(); });
  return {
    texture, activate, clear, step, showProjection, setOcclusion,
    hasPixels: () => hasPixels,
    isDomProjected: () => Boolean(session && dom),
    isOccluded: () => Boolean(occlusion?.occluded),
    isPresenting(state) {
      const drawn = session?.presented;
      return Boolean(state && drawn && drawn.scheme === session.scheme &&
        drawn.state.pose === state.pose && drawn.state.view === state.view && drawn.state.mirror === state.mirror &&
        (hasPixels || (dom && lastProjection?.visible)));
    },
    do(word) {
      if (!session || !word) return false;
      if (!send('do', { word }) && session.actions.length < 12) session.actions.push(word);
      return true;
    },
  };
}
