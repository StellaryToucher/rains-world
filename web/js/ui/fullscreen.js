import { getRuntimeEnv } from '../core/runtime-env.js';
const REQUEST_TYPE = 'rains-world:fullscreen';
const STATE_TYPE = 'rains-world:fullscreen-state';

export function bindFullscreenButton(
  button,
  { enterLabel = '⛶ 全屏', exitLabel = '⛶ 退出全屏' } = {},
) {
  if (!button || button.dataset.fullscreenBound === '1') return;
  button.dataset.fullscreenBound = '1';

  const embedded = window.parent !== window;

  function applyState(active) {
    const on = Boolean(active);
    const label = on ? exitLabel : enterLabel;
    button.textContent = label;
    button.classList.toggle('on', on);
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? '退出全屏显示' : '切换全屏显示';
  }

  const env = getRuntimeEnv();
  if (env.embedded) {
    const sync = () => applyState(env.isFullscreen());
    env.onFullscreenChange(sync);
    button.addEventListener('click', () => void env.toggleFullscreen());
    sync();
    return;
  }

  if (embedded) {
    window.addEventListener('message', event => {
      if (event.source !== window.parent) return;
      if (event.data?.type !== STATE_TYPE || typeof event.data.active !== 'boolean') return;
      applyState(event.data.active);
    });
    button.addEventListener('click', () => {
      window.parent.postMessage({ type: REQUEST_TYPE, action: 'toggle' }, '*');
    });
    applyState(false);
    window.parent.postMessage({ type: REQUEST_TYPE, action: 'query' }, '*');
    return;
  }

  const syncStandalone = () => {
    const active = Boolean(document.fullscreenElement);
    applyState(active);
    if (active && document.body.classList.contains('visit-page')) {
      void navigator.keyboard?.lock?.(['Escape']).catch(() => {});
    } else {
      try { navigator.keyboard?.unlock?.(); } catch { /* Optional API. */ }
    }
  };
  document.addEventListener('fullscreenchange', syncStandalone);
  button.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      /* Ignore fullscreen denial outside user gesture or restricted views. */
    }
    syncStandalone();
  });
  syncStandalone();
}
