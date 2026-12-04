import { getRuntimeEnv } from '../core/runtime-env.js';
import { getWorldManifest, localizeWorldLabel } from '../world-map/world-manifests.js';
import { sceneName } from '../core/scene-registry.js';

function plainSpeech(raw) {
  return String(raw || '')
    .replace(/\([a-zA-Z\s_-]{2,24}\)/g, '')
    .replace(/【[^】]{1,24}】/g, ' ')
    .replace(/<[^<>]{1,24}>/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function observeResident(scenes, onLocation, {
  preview = false,
  currentWorldId = '',
  onCompanion = () => {},
  onLayoutChange = () => {},
  onWorldsChange = () => {},
  onChat = () => {},
  onChatOffline = () => {},
} = {}) {
  const env = getRuntimeEnv();
  const status = env.domRoot.getElementById('residentStatus');
  const location = env.domRoot.getElementById('residentLocation');
  const speech = env.domRoot.getElementById('residentSpeech');
  let feed, speechTimer;

  function clearSpeech() {
    clearTimeout(speechTimer);
    speech.hidden = true;
    speech.textContent = '';
  }
  function inactive(label) {
    status.textContent = label;
    location.textContent = '';
    clearSpeech();
    onLocation(null);
  }
  function apply(event) {
    let state;
    try { state = JSON.parse(event.data); } catch { return; }
    onCompanion({ botName: typeof state?.botName === 'string' ? state.botName : '', visitorHelperUrl: state?.visitorHelperUrl });
    if (state?.mode !== 'live') {
      inactive('暂无实时状态');
      return;
    }
    const worldId = state.activeMapTheme || state.defaultMapTheme || (preview ? currentWorldId : '');
    const world = getWorldManifest(worldId);
    const scene = scenes.find(state.scene);
    const spot = scene?.spots?.find(item => item.id === state.spot);
    const room = scene?.rooms?.find(item => item.id === state.room);
    const outdoors = state.scene === '';
    const worldSpot = outdoors ? world?.spots?.find(item => item.id === state.spot) : undefined;
    const place = [localizeWorldLabel(world?.name || world?.displayName, 'zh'), outdoors ? (worldSpot?.label || '户外广场') : sceneName(scene?.name), !outdoors ? sceneName(spot?.label || room?.name) : '']
      .filter(Boolean);
    status.textContent = preview ? '验收台' : '实时';
    location.textContent = state.sceneUnavailable || !place.length ? '位置暂不可用' : [...new Set(place)].join(' · ');
    const validLocation = Boolean(world && (scene || outdoors) && !state.sceneUnavailable);
    onLocation({
      worldId,
      scene: scene?.key ?? scene?.id ?? '',
      sceneId: typeof state.scene === 'string' ? state.scene : '',
      sceneUnavailable: Boolean(state.sceneUnavailable),
      validLocation,
      spot: spot ?? worldSpot,
      spotId: typeof state.spot === 'string' ? state.spot : '',
      bedPose: typeof state.bedPose === 'string' ? state.bedPose : '',
      petPosture: typeof state.petPosture === 'string' ? state.petPosture : '',
      weather: state.weather === 'rain' || state.weather === 'clear' ? state.weather : '',
      outfit: typeof state.outfit === 'string' ? state.outfit : '',
      figureScheme: typeof state.figureScheme === 'string' ? state.figureScheme : '',
      act: typeof state.act === 'string' ? state.act : '',
      say: typeof state.say === 'string' ? state.say : '',
      saySeq: state.saySeq,
      sayAt: state.sayAt || state.updatedAt || '',
    });

    const words = typeof state.say === 'string' ? plainSpeech(state.say) : '';
    if (words) {
      const at = Date.parse(state.sayAt || state.updatedAt);
      if (Number.isFinite(at) && Date.now() - at > 30000) return;
      clearSpeech();
      speech.textContent = words;
      speech.hidden = false;
      speechTimer = setTimeout(clearSpeech, 30000);
    }
  }
  function connect() {
    feed = env.subscribeEvents(preview ? '/api/preview/events' : '/api/events?chat=1');
    feed.addEventListener('state', apply);
    feed.addEventListener('layout', () => onLayoutChange());
    feed.addEventListener('catalog', () => onLayoutChange());
    feed.addEventListener('scenes', () => onLayoutChange());
    feed.addEventListener('worlds', () => onWorldsChange());
    feed.addEventListener('chat', event => {
      let frame;
      try { frame = JSON.parse(event.data); } catch { return; }
      onChat(frame);
    });
    feed.onerror = () => {
      inactive('连接中断');
      onChatOffline();
    };
  }
  connect();
  env.own(() => { feed.close(); clearSpeech(); });
  env.listen(window, 'pagehide', () => { feed.close(); clearSpeech(); });
  env.listen(window, 'pageshow', event => { if (event.persisted) connect(); });
}
