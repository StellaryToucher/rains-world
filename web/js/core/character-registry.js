import { getRuntimeEnv } from './runtime-env.js';
import { createAvatar, syncAvatarLighting } from '../avatar.js';
import { figurePicks } from './figure-sandbox-host.js';
import { createWardrobePanel } from '../ui/panel.js';

const WORD_ALIASES = {
  '平静': 'neutral', '开心': 'happy', '高兴': 'happy', '笑': 'happy',
  '眨眼': 'wink', '喜欢': 'love', '比心': 'love', '爱心': 'love',
  '害羞': 'shy', '脸红': 'shy', '惊讶': 'surprised', '吃惊': 'surprised',
  '生气': 'angry', '难过': 'sad', '伤心': 'sad', '委屈': 'sad',
  '犯困': 'sleepy', '困': 'sleepy', '思考': 'thinking', '想': 'thinking',
  '得意': 'smug', '骄傲': 'smug', '嘟嘴': 'pout', '哼': 'pout',
  '担心': 'worried', '认真': 'determined', '慌张': 'flustered',
  '害怕': 'scared', '期待': 'excited', '兴奋': 'excited',
  '大哭': 'cry', '哭': 'cry', '疑惑': 'confused', '歪头': 'confused',
  '站好': 'stand', '站起': 'stand', '站起来': 'stand', '起身': 'stand', '起来': 'stand', '跳': 'jump', '跳跃': 'jump',
  '蹦': 'hop', '小跳': 'hop', '张望': 'look', '转身': 'turn',
  '点头': 'nod', '摇头': 'shake', '转圈': 'spin', '坐下': 'sit', '坐': 'sit',
  '睡': 'sleep', '睡觉': 'sleep', '睡着': 'sleep', '睡下': 'sleep', '入睡': 'sleep', '入眠': 'sleep', '打瞌睡': 'sleep', '打盹': 'sleep', '午睡': 'sleep', '小睡': 'sleep',
  '醒来': 'wake', '睡醒': 'wake', '醒了': 'wake', '醒': 'wake', '晕': 'dizzy', '晕乎': 'dizzy',
  '挥手': 'wave', '招手': 'wave', '鞠躬': 'bow', '发抖': 'shiver',
  '扑腾': 'flap', '跳舞': 'dance',
};

export function createCharacterRegistry(options, { avaEl, companion, onSpeech, onSpeechEnd, onLog, onOutfitChange, onCatalogChange, onPreviewPatch, onDesktopPetMissing }) {
  const env = getRuntimeEnv();
  let catalog = [], catalogKey = '', syncInFlight = false;
  let current = null, currentScheme;
  let companionAvatarUrl = null;
  let portraitUrls = [], portraitIndex = -1;
  const looks = new Map();
  let pending = { id: options.outfit || '', scheme: null };
  let speechSession = null;
  let avatarStatus = '';
  const wardrobe = createWardrobePanel(companion,
    options.preview ? (outfit, figureScheme) => onPreviewPatch({ outfit, figureScheme }) : setOutfit,
    options.preview ? act => onPreviewPatch({ act }) : doAction);
  const avatar = createAvatar({
    mirror: companion.mirror,
    onStatus: (status, detail) => {
      avatarStatus = status;
      wardrobe.status(status, detail);
    },
  });

  function hasPetDescriptor(packId) {
    if (!packId) return false;
    const app = env.petAppearance;
    return Boolean(app?.descriptors?.[packId] || (app?.descriptor?.id === packId && app.descriptor));
  }

  function resolvePortraitUrl() {
    if (!current) return null;
    const picks = currentScheme ? figurePicks(current, currentScheme) : null;
    for (const axis of current.axes || []) {
      const thumb = axis.options.find(option => option.id === picks?.[axis.id])?.thumb;
      if (thumb) return current.baseUrl + thumb;
    }
    return current.thumb || null;
  }

  function showInitial() {
    portraitIndex = -1;
    const rawOwner = env.domRoot.querySelector('#ownerNameEl')?.textContent?.trim() || '';
    const ownerLabel = (rawOwner && rawOwner !== '角色' ? rawOwner : '') || current?.name || '界';
    const initial = [...ownerLabel][0] || '界';
    if (avaEl.textContent !== initial) avaEl.textContent = initial;
  }

  function showPortrait(index) {
    const src = portraitUrls[index];
    if (!src) {
      showInitial();
      return;
    }
    portraitIndex = index;
    const img = avaEl.ownerDocument.createElement('img');
    img.className = 'st-ava-img';
    img.alt = '';
    img.onerror = () => {
      if (avaEl.firstElementChild === img) showPortrait(index + 1);
    };
    avaEl.replaceChildren(img);
    img.src = src;
  }

  function refreshAvaBadge() {
    if (!avaEl) return;
    const figureUrls = [resolvePortraitUrl(), current?.thumb].filter(Boolean).map(path => env.assetUrl(path));
    const urls = [...new Set([...figureUrls, companionAvatarUrl].filter(Boolean))];
    const samePrefix = (count) => urls.length >= count && urls.slice(0, count).every((src, i) => src === portraitUrls[i]);
    const unchanged = urls.length === portraitUrls.length && samePrefix(urls.length);
    const keepImage = portraitIndex >= 0 && samePrefix(portraitIndex + 1);
    portraitUrls = urls;
    if (keepImage) return;
    if (unchanged) showInitial();
    else showPortrait(0);
  }

  function setCompanionAvatar(url) {
    if (companionAvatarUrl === url) return;
    companionAvatarUrl = url;
    refreshAvaBadge();
  }
  refreshAvaBadge();

  function resolveSelection(id, scheme) {
    if (typeof id !== 'string' || !id.trim()) return null;
    const [key, ...suffix] = id.trim().toLowerCase().split(':');
    const explicit = suffix.length ? suffix.join(':').trim() : scheme?.trim().toLowerCase();
    const direct = catalog.find(pack => [pack.id, pack.outfitId].includes(key.trim()));
    const alias = catalog.find(pack => Object.hasOwn(pack.aliases || {}, key.trim()));
    const pack = direct ?? alias ?? catalog.find(pack => pack.name.toLowerCase() === key.trim() || pack.nameEn.toLowerCase() === key.trim());
    if (!pack) return null;
    const look = explicit ?? pack.aliases?.[key.trim()] ?? looks.get(pack.id) ?? pack.defaultScheme;
    if (suffix.length || explicit) {
      const parts = look?.split('-') ?? [];
      if (!pack.presets.some(p => p.id === look) &&
          !(parts.length && parts.length === pack.axes.length && pack.axes.every((axis, i) => axis.options.some(o => o.id === parts[i])))) return null;
    }
    return { pack, scheme: look || pack.defaultScheme };
  }

  function applyOutfit({ pack, scheme }) {
    const changed = current?.id !== pack.id || current?.revision !== pack.revision || currentScheme !== scheme;
    current = pack;
    currentScheme = scheme;
    looks.set(pack.id, scheme);
    avatar.activate(pack, scheme);
    if (changed) {
      refreshAvaBadge();
      wardrobe.render(pack, scheme, figurePicks(pack, scheme));
      onOutfitChange(pack.outfitId);
    }
  }

  function setOutfit(id, scheme = null) {
    const selected = resolveSelection(id, scheme);
    if (!selected) {
      if (!catalog.length && typeof id === 'string' && id) pending = { id, scheme };
      return false;
    }
    pending = null;
    applyOutfit(selected);
    return true;
  }

  function setWhaleLook(palette, outfit) {
    const pack = catalog.find(pack => pack.id === 'whale');
    if (!pack) return false;
    const old = figurePicks(pack, looks.get('whale') ?? pack.defaultScheme);
    const selection = resolveSelection('whale', (palette || old.scheme) + '-' + (outfit || old.outfit));
    if (!selection) return false;
    if (current?.id === 'whale') applyOutfit(selection);
    else looks.set('whale', selection.scheme);
    return true;
  }

  function doAction(raw) {
    const word = String(raw || '').trim();
    if (!word) return false;
    const match = current?.vocab.find(entry => Object.values(entry.names).some(values => values.includes(word)));
    return avatar.doAction(match?.id || WORD_ALIASES[word] || word.toLowerCase());
  }

  function applyState(st) {
    if (typeof st.outfit === 'string') {
      if (!setOutfit(st.outfit, st.figureScheme || null)) pending = { id: st.outfit, scheme: st.figureScheme || null };
    } else if (st.figureScheme && current) {
      setOutfit(current.outfitId, st.figureScheme);
    } else if (st.figureScheme && pending) {
      pending.scheme = st.figureScheme;
    }
    if (st.whaleScheme || st.whaleOutfit) setWhaleLook(st.whaleScheme, st.whaleOutfit);
    if (st.act) doAction(st.act);
    if (typeof st.mouthOpen === 'number') avatar.talkPulse(st.mouthOpen);
    if (st.say) say(st.say);
  }

  // 解析桌宠扩展 `pet_say` 同款脚本语法：`【动作】` 分段换气泡 + `<表情>` 行内即时触发 + 隐藏圆括号声音标记 `(chuckle)`
  function parsePetScript(raw) {
    const cleaned = String(raw || '').replace(/\([a-zA-Z\s_-]{2,24}\)/g, '').trim();
    if (!cleaned) return [];
    const parts = cleaned.split(/(?=【[^】]{1,16}】)/g);
    const segs = [];
    for (const part of parts) {
      let rest = part;
      let leadAct = null;
      const mLead = rest.match(/^【([^】]{1,16})】\s*/);
      if (mLead) {
        leadAct = mLead[1].trim();
        rest = rest.slice(mLead[0].length);
      }
      const cues = [];
      let plain = '';
      const re = /<([^<>]{1,16})>/g;
      let last = 0, hit;
      while ((hit = re.exec(rest))) {
        plain += rest.slice(last, hit.index);
        cues.push({ at: [...plain].length, word: hit[1].trim() });
        last = hit.index + hit[0].length;
      }
      plain += rest.slice(last);
      plain = plain.trim();
      if (leadAct || plain || cues.length) {
        segs.push({ leadAct, chars: [...plain], cues });
      }
    }
    return segs;
  }

  function say(script) {
    const segs = parsePetScript(script);
    if (!segs.length) return false;
    speechSession = {
      segs,
      segIdx: 0,
      charPos: 0,
      acc: 0,
      startedSeg: false,
      hold: 0,
      firedCues: new Set(),
    };
    const preview = segs.map(s => s.chars.join('')).filter(Boolean).join(' ');
    if (preview) onLog(`说：「${preview.slice(0, 26)}${preview.length > 26 ? '…' : ''}」`);
    return true;
  }

  function updateSpeech(dt) {
    if (!speechSession) return;
    const s = speechSession;
    const seg = s.segs[s.segIdx];
    if (!seg) {
      speechSession = null;
      onSpeechEnd();
      return;
    }
    if (!s.startedSeg) {
      s.startedSeg = true;
      if (seg.leadAct) doAction(seg.leadAct);
      for (const c of seg.cues) {
        if (c.at === 0) { doAction(c.word); s.firedCues.add(c); }
      }
      if (seg.chars.length === 0) {
        s.hold = 0.55;
      }
    }
    if (s.charPos < seg.chars.length) {
      s.acc += dt * 18; // ~18 字/秒，与桌宠默认语速一致
      while (s.acc >= 1 && s.charPos < seg.chars.length) {
        s.acc -= 1;
        const ch = seg.chars[s.charPos];
        s.charPos++;
        if (!/[\s，。！？、…,.!?~～—]/.test(ch)) avatar.talkPulse(0.82);
        else s.acc -= 0.8; // 标点轻微停顿
        for (const c of seg.cues) {
          if (!s.firedCues.has(c) && c.at <= s.charPos) {
            doAction(c.word);
            s.firedCues.add(c);
          }
        }
      }
      onSpeech('💬', seg.chars.slice(0, s.charPos).join(''), true);
    } else {
      s.hold += dt;
      const holdDur = Math.max(1.8, Math.min(4.2, seg.chars.length * 0.11 + 1.4));
      if (s.hold >= holdDur) {
        s.segIdx++;
        s.charPos = 0;
        s.acc = 0;
        s.startedSeg = false;
        s.hold = 0;
        s.firedCues.clear();
        if (s.segIdx >= s.segs.length) {
          speechSession = null;
          onSpeechEnd();
        }
      }
    }
  }


  const getOutfits = () => catalog.map(pack => ({ id: pack.outfitId, name: pack.name, desc: pack.desc }));

  async function syncInstalledFigures() {
    if (syncInFlight) return;
    syncInFlight = true;
    try {
      const res = await env.apiFetch('/api/figures', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (env.signal?.aborted) return;
      if (!Array.isArray(data.figures)) return;
      const desktopPetAvailable = data.desktopPetAvailable !== false;
      onDesktopPetMissing?.(!desktopPetAvailable);
      const next = data.figures;
      const key = next.map(pack => pack.id + ':' + pack.revision).join(',') + '|pet:' + (desktopPetAvailable ? '1' : '0');
      const currentNotPresented = Boolean(current && avatarStatus !== 'dom' && avatarStatus !== 'pixel' && avatarStatus !== 'loading');
      if (env.embedded && desktopPetAvailable && typeof env.refreshPetAppearance === 'function') {
        const missingDescriptor = !env.petAppearance?.connected
          || Boolean(current && !hasPetDescriptor(current.id))
          || next.some(pack => !hasPetDescriptor(pack.id));
        if (missingDescriptor || currentNotPresented) {
          try { await env.refreshPetAppearance(); } catch { /* transient refresh failure */ }
          if (env.signal?.aborted) return;
        }
      }
      if (key === catalogKey && current) {
        if (env.embedded && hasPetDescriptor(current.id) && avatarStatus !== 'dom' && avatarStatus !== 'pixel' && avatarStatus !== 'loading') {
          avatar.activate(current, currentScheme);
        }
        return;
      }
      catalogKey = key;
      catalog = next;
      const requested = pending && resolveSelection(pending.id, pending.scheme);
      if (requested) {
        pending = null;
        applyOutfit(requested);
      } else {
        const stillAvailable = current && resolveSelection(current.outfitId, currentScheme);
        const fallback = stillAvailable || (catalog.length && (resolveSelection('coo') || resolveSelection(catalog[0].outfitId)));
        if (fallback) {
          if (!pending && current && !stillAvailable) pending = { id: current.outfitId, scheme: currentScheme };
          applyOutfit(fallback);
        } else {
          avatar.clear();
          current = null;
          currentScheme = undefined;
          wardrobe.render(null);
          if (!desktopPetAvailable) wardrobe.status('missing-desktop-pet');
          refreshAvaBadge();
        }
      }
      onCatalogChange(getOutfits(), current?.outfitId);
    } catch {
      // A transient catalog outage leaves the current frame and selection intact.
    } finally {
      syncInFlight = false;
    }
  }

  let catalogTimer = null;
  function startCatalogTimer() {
    if (catalogTimer) return;
    catalogTimer = env.interval(syncInstalledFigures, 4500);
  }
  function stopCatalogTimer() {
    if (!catalogTimer) return;
    env.clearInterval(catalogTimer);
    catalogTimer = null;
  }
  function resume() {
    startCatalogTimer();
    if (current) avatar.activate(current, currentScheme);
    void syncInstalledFigures();
  }
  startCatalogTimer();
  env.listen(window, 'pagehide', stopCatalogTimer);
  env.listen(window, 'pageshow', ev => { if (ev.persisted) resume(); });

  function update(dt, placement, camDir, camera, canvas) {
    const { position, yaw, visible } = placement;
    avatar.root.position.fromArray(position);
    avatar.root.rotation.y = yaw;
    avatar.root.visible = visible;
    avatar.update(dt, placement, camDir);
    const rect = canvas.getBoundingClientRect();
    const { left, top } = env.stageOrigin();
    avatar.project(camera, { left: rect.left - left, top: rect.top - top, width: rect.width, height: rect.height });
    updateSpeech(dt);
  }

  return {
    group: avatar.root,
    update, setOutfit, say, applyState, syncInstalledFigures, resume, refreshAvaBadge, setCompanionAvatar,
    probeOcclusion: avatar.probeOcclusion,
    isOccluded: avatar.isOccluded,
    syncLighting: syncAvatarLighting,
    setPose: avatar.setPose,
    setWhaleLook, doAction,
    isSpeaking: () => speechSession !== null,
    getOutfits,
    getOutfit: () => current?.outfitId,
    isFigurePresented: avatar.isPresented,
    headPosition: () => avatar.headWorld().toArray(),
  };
}
