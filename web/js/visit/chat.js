import { getRuntimeEnv } from '../core/runtime-env.js';
import { createChatMirror } from '../ui/chat-mirror.js';

export function createVisitChat({ preview = false, getPlace, onToggle, onSay }) {
  const env = getRuntimeEnv();
  const $ = id => env.domRoot.getElementById(id);
  const drawer = $('visitChat'), toggle = $('visitChatToggle'), close = $('visitChatClose');
  const title = $('visitChatTitle'), log = $('visitChatLog'), status = $('visitChatStatus');
  const form = $('visitChatForm'), input = $('visitChatInput'), send = $('visitChatSend');
  let available = false, standalone = preview;
  const mirror = createChatMirror({
    log, input, classPrefix: 'visit-chat', preview, isVisible: () => !drawer.hidden, onSay,
    attachments: { container: drawer, form, pending: $('visitChatPending'),
      fileInput: $('visitChatFile'), attach: $('visitChatAttach') },
    onMeta: meta => {
      const wasDisabled = input.disabled;
      const hadInputFocus = env.activeElement === input;
      ({ available, standalone } = meta);
      status.textContent = meta.error || (standalone ? '独立预览 · 请在主程序中连接伙伴后发消息。'
        : meta.loading ? '正在同步对话…' : !available ? '对话暂未连接。' : '');
      status.hidden = !status.textContent;
      input.disabled = !meta.canCompose;
      if (hadInputFocus && input.disabled && !drawer.hidden) close.focus({ preventScroll: true });
      send.disabled = !meta.canSend;
      send.textContent = meta.sending ? '发送中…' : '发送';
      title.textContent = meta.botName + ' · 对话';
      if (wasDisabled && !input.disabled && !drawer.hidden && env.activeElement === close) input.focus();
    },
  });

  function setOpen(open) {
    if (open === !drawer.hidden) return;
    drawer.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    onToggle(open);
    if (!open) return;
    if (!available && !standalone) void mirror.refresh();
    mirror.render(true);
    (input.disabled ? close : input).focus();
  }

  toggle.addEventListener('click', () => setOpen(drawer.hidden));
  close.addEventListener('click', () => setOpen(false));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (send.disabled) return;
    await mirror.send({ ...getPlace(), via: 'visit' });
    if (!drawer.hidden && !input.disabled) input.focus();
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  env.listen(window, 'keydown', event => {
    if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || drawer.hidden) return;
    if (env.embedded && !env.activeElement && !env.isFullscreen?.()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    setOpen(false);
  }, true);
  return {
    open: () => setOpen(true),
    toggle: () => setOpen(drawer.hidden),
    isOpen: () => !drawer.hidden,
    receive: mirror.receive,
    offline: mirror.offline,
    setBotName: mirror.setBotName,
  };
}
