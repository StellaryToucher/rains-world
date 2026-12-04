import { getRuntimeEnv } from '../core/runtime-env.js';
const MESSAGE_PREFIX = 'house-visitor-';

function petPage(raw) {
  const url = localHelper(raw);
  return url?.pathname === '/pet' && !url.search && !url.hash ? url.href : '';
}

function localHelper(raw) {
  try {
    const url = new URL(raw);
    return /^https?:$/.test(url.protocol) && /^(127\.0\.0\.1|localhost|\[::1\])$/.test(url.hostname) &&
      !url.username && !url.password ? url : null;
  } catch { return null; }
}

export function bindDesktopPet(indicator, typing, dialog, rawHelper, current) {
  const env = getRuntimeEnv();
  if (env.embedded) { current?.dispose(); return; }
  const url = localHelper(rawHelper);
  if (url && current?.url === url.href) return current;
  current?.dispose();
  if (!url) return;
  const listeners = new AbortController();
  const { signal } = listeners;
  const consoleOrigin = url.origin;
  const frame = document.createElement('iframe');
  frame.title = '桌宠状态';
  frame.hidden = true;
  frame.referrerPolicy = 'no-referrer';
  frame.sandbox.add('allow-scripts', 'allow-same-origin');
  frame.src = url.href;
  let request = 0, timeout;
  const pet = dialog.querySelector('iframe');
  const status = dialog.querySelector('#visitPetStatus');
  const send = data => frame.contentWindow?.postMessage(data, consoleOrigin);

  frame.addEventListener('load', () => {
    send(MESSAGE_PREFIX + 'voice-subscribe');
    typing.disabled = false;
    typing.hidden = false;
  }, { signal });
  addEventListener('message', event => {
    if (event.source !== frame.contentWindow || event.origin !== consoleOrigin) return;
    const data = event.data;
    if (data?.type === MESSAGE_PREFIX + 'listening') indicator.hidden = data.listening !== true;
    if (data?.type !== MESSAGE_PREFIX + 'pet-page' || !dialog.open || data.request !== request) return;
    clearTimeout(timeout);
    const url = petPage(data.url);
    if (!url) {
      status.textContent = '桌面上的桌宠暂不可用。';
      return;
    }
    pet.src = url;
    pet.hidden = false;
    status.textContent = '在桌宠身上点原来的聊天图标，即可打字。';
  }, { signal });

  typing.addEventListener('click', () => {
    status.textContent = '正在打开桌宠…';
    dialog.showModal();
    send({ type: MESSAGE_PREFIX + 'pet-page', request: ++request });
    timeout = setTimeout(() => { status.textContent = '桌宠暂未连接，请稍后重试。'; }, 3000);
  }, { signal });
  dialog.addEventListener('close', () => {
    clearTimeout(timeout);
    pet.hidden = true;
    pet.removeAttribute('src');
    typing.focus();
  }, { signal });
  env.stageEl.append(frame);
  return {
    url: url.href,
    dispose() {
      listeners.abort();
      clearTimeout(timeout);
      frame.remove();
      if (dialog.open) dialog.close();
      pet.hidden = true;
      pet.removeAttribute('src');
      indicator.hidden = typing.hidden = typing.disabled = true;
    },
  };
}
