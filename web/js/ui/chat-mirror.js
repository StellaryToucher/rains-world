import { getRuntimeEnv } from '../core/runtime-env.js';
const viaLabels = { visit: '3D 游览', sandbox: '3D 沙盘', voice: '语音' };
const imageMimes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const maxImages = 8, maxImageBytes = 8 * 1024 * 1024, maxTotalBytes = 24 * 1024 * 1024;
let imageLightbox, lightboxEscape = false;

function closeLightboxOnEscape(event) {
  if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
  const open = imageLightbox?.dialog.open;
  if (!event.repeat) lightboxEscape = Boolean(open);
  if (!open && !lightboxEscape) return;
  event.stopImmediatePropagation();
  event.preventDefault();
  if (open) imageLightbox.dialog.close();
}

function showLargeImage(src, name) {
  if (!imageLightbox) {
    const dialog = document.createElement('dialog');
    dialog.className = 'chat-image-lightbox';
    dialog.setAttribute('aria-label', '查看聊天图片');
    const frame = document.createElement('figure');
    const image = document.createElement('img');
    const caption = document.createElement('figcaption');
    const fallback = document.createElement('span');
    fallback.textContent = '图片暂无法加载';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'chat-image-close';
    close.setAttribute('aria-label', '关闭大图');
    close.textContent = '×';
    close.autofocus = true;
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('keydown', event => event.stopPropagation());
    image.addEventListener('error', () => {
      image.hidden = true;
      fallback.hidden = false;
    });
    frame.append(image, fallback, caption, close);
    dialog.append(frame);
    getRuntimeEnv().stageEl.append(dialog);
    imageLightbox = { dialog, image, caption, fallback };
  }
  const { dialog, image, caption, fallback } = imageLightbox;
  image.hidden = false;
  fallback.hidden = true;
  image.alt = name || '聊天图片';
  image.src = src;
  caption.textContent = name || '';
  caption.hidden = !name;
  if (!dialog.open) dialog.showModal();
}

function renderChatImages(row, images, classPrefix, onResize, blobToken = '') {
  const gallery = document.createElement('div');
  gallery.className = `chat-images ${classPrefix}-images`;
  if (images.length > 1) gallery.classList.add('chat-images-multiple');
  for (const { ref, name } of images) {
    const path = `/api/chat/blob?ref=${encodeURIComponent(ref)}${blobToken ? `&t=${encodeURIComponent(blobToken)}` : ''}`;
    const src = getRuntimeEnv().assetUrl(path);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `chat-image-button ${classPrefix}-img-btn`;
    button.setAttribute('aria-label', name ? `查看大图：${name}` : '查看聊天图片大图');
    button.addEventListener('click', () => showLargeImage(src, name));
    const image = document.createElement('img');
    image.alt = name || '聊天图片';
    image.loading = 'lazy';
    image.addEventListener('load', () => onResize(gallery));
    image.addEventListener('error', () => {
      const fallback = document.createElement('span');
      fallback.className = 'chat-image-unavailable';
      fallback.textContent = '图片暂无法加载';
      button.replaceWith(fallback);
      onResize(gallery);
    });
    image.src = src;
    button.append(image);
    gallery.append(button);
  }
  row.append(gallery);
}

function encodeImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const fail = () => reject(new Error('无法读取待发送图片，请重新添加。'));
    reader.addEventListener('error', fail);
    reader.addEventListener('abort', fail);
    reader.addEventListener('load', () => {
      const url = reader.result;
      if (typeof url !== 'string' || !url.includes(',')) return fail();
      resolve({ mime: file.type, base64: url.slice(url.indexOf(',') + 1), name: file.name });
    });
    reader.readAsDataURL(file);
  });
}

function createImageQueue(input, { container, form, pending, fileInput, attach }, canCompose, onChange) {
  const images = [];

  function render() {
    if (!pending) return;
    const thumbnails = images.map(({ file, url }, i) => {
      const thumbnail = document.createElement('div');
      thumbnail.className = 'chat-pending-thumb';
      const image = document.createElement('img');
      image.src = url;
      image.alt = file.name || `待发送图片 ${i + 1}`;
      const remove = document.createElement('button');
      remove.className = 'chat-pending-remove';
      remove.type = 'button';
      remove.textContent = '×';
      remove.disabled = !canCompose();
      remove.setAttribute('aria-label', `移除 ${image.alt}`);
      remove.addEventListener('click', () => {
        if (!canCompose()) return;
        URL.revokeObjectURL(url);
        images.splice(i, 1);
        render();
        onChange('');
        const buttons = pending.querySelectorAll('button');
        (buttons[Math.min(i, buttons.length - 1)] ?? attach ?? input).focus();
      });
      thumbnail.append(image, remove);
      return thumbnail;
    });
    pending.replaceChildren(...thumbnails);
    pending.hidden = !images.length;
  }

  function add(files) {
    if (!canCompose()) return;
    let total = images.reduce((sum, { file }) => sum + file.size, 0);
    let warning = '';
    for (const file of files) {
      const issue = !imageMimes.has(file.type) ? '请选择 JPEG、PNG、WebP 或 GIF 图片。'
        : !file.size ? '无法添加空图片。'
        : file.size > maxImageBytes ? '每张图片不能超过 8 MiB。'
        : images.length >= maxImages ? '每条消息最多附带 8 张图片。'
        : total + file.size > maxTotalBytes ? '图片总大小不能超过 24 MiB。' : '';
      if (issue) {
        warning ||= issue;
        continue;
      }
      images.push({ file, url: URL.createObjectURL(file) });
      total += file.size;
    }
    render();
    onChange(warning);
  }

  attach?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', () => {
    add(fileInput.files);
    fileInput.value = '';
  });
  if (pending) {
    // One bubbling listener covers the input, form, and the rest of the chat pane.
    (container ?? form ?? input).addEventListener('paste', event => {
      const clipboard = event.clipboardData;
      if (!clipboard || !canCompose()) return;
      const files = Array.from(clipboard.files);
      if (!files.length) {
        for (const item of clipboard.items) {
          const file = item.kind === 'file' ? item.getAsFile() : null;
          if (file) files.push(file);
        }
      }
      if (!files.length) return;
      event.preventDefault();
      add(files);
    });
    container?.addEventListener('dragover', event => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      const enabled = canCompose();
      event.dataTransfer.dropEffect = enabled ? 'copy' : 'none';
      container.classList.toggle('chat-image-dragover', enabled);
    });
    container?.addEventListener('dragleave', event => {
      if (!container.contains(event.relatedTarget)) container.classList.remove('chat-image-dragover');
    });
    container?.addEventListener('drop', event => {
      container.classList.remove('chat-image-dragover');
      const transfer = event.dataTransfer;
      if (!transfer?.types.includes('Files')) return;
      event.preventDefault();
      if (transfer.files.length) add(transfer.files);
      else if (canCompose()) onChange('请拖入 JPEG、PNG、WebP 或 GIF 图片文件。');
    });
  }

  return {
    images,
    setEnabled(enabled) {
      if (attach) attach.disabled = !enabled;
      if (fileInput) fileInput.disabled = !enabled;
      for (const button of pending?.querySelectorAll('button') ?? []) button.disabled = !enabled;
      if (!enabled) container?.classList.remove('chat-image-dragover');
    },
    clear() {
      for (const { url } of images) URL.revokeObjectURL(url);
      images.length = 0;
      render();
    },
  };
}

export function createChatMirror({ log, input, classPrefix, attachments = {}, preview = false, isVisible = () => true,
  onSay = () => {}, onMeta = () => {}, onItemsChange = () => {} }) {
  // Register before the first-person drawer's capture listener.
  const env = getRuntimeEnv();
  env.listen(window, 'keydown', closeLightboxOnEscape, true);
  env.own(() => { imageLightbox?.dialog.remove(); imageLightbox = undefined; lightboxEscape = false; });
  const items = new Map();
  let available = false, standalone = preview, connected = false, loading = false, sending = false;
  let botName = '伙伴', userName = '你', error = '';
  let latestCursor = -1, speechCursor = -1, queueStart = -1, queued = [], generation = 0;
  let retryTimer, scrollPending = false, followImages = false, blobToken = '';
  const isAtEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight <= 48;
  const canCompose = () => available && connected && !loading && !sending;
  const queue = createImageQueue(input, attachments, canCompose, warning => {
    error = warning;
    updateMeta();
  });
  env.own(() => queue.clear());
  log.addEventListener('scroll', () => { if (isVisible() && log.clientHeight > 0) followImages = isAtEnd(); }, { passive: true });
  input.addEventListener('input', updateMeta);

  function keepImagesAtEnd(gallery) {
    if (followImages && gallery.isConnected && isVisible()) log.scrollTop = log.scrollHeight;
  }

  function hasMessage(text) {
    return text.length <= 4000 && (text.length > 0 || queue.images.length > 0);
  }

  function updateMeta() {
    const composing = canCompose();
    queue.setEnabled(composing);
    onMeta({ available, standalone, connected, loading, sending, botName, userName, error,
      canCompose: composing, canSend: composing && hasMessage(input.value.trim()) });
  }

  function render(scrollToEnd = false) {
    scrollPending ||= scrollToEnd;
    if (!isVisible()) return;
    const scrollTop = log.scrollTop;
    const follow = scrollPending || isAtEnd();
    scrollPending = false;
    const rows = [...items.values()].sort((a, b) => a.cursor - b.cursor);
    const questions = new Map(rows.filter(item => item.ask).map(item => [item.ask.askId, item.ask]));
    const fragment = document.createDocumentFragment();
    for (const item of rows) {
      const row = document.createElement('li');
      row.className = `${classPrefix}-row ${item.role}`;
      row.dataset.cursor = item.cursor;
      if (item.activity?.length) {
        row.textContent = item.activity.join(' · ');
      } else {
        const from = document.createElement('span');
        from.className = `${classPrefix}-from`;
        from.textContent = item.role === 'assistant' ? botName : userName;
        if (viaLabels[item.via]) from.append(' · ' + viaLabels[item.via]);
        row.append(from);

        const answer = item.answer;
        const words = item.beats?.length ? item.beats.map(beat => beat.text) : [answer?.dismissed ? '已关闭提问'
          : item.text || questions.get(answer?.askId)?.options[answer?.index] || (answer ? '已回答' : '')];
        for (const text of words.filter(Boolean)) {
          const bubble = document.createElement('p');
          bubble.textContent = text;
          row.append(bubble);
        }
        if (item.ask?.options.length) {
          const options = document.createElement('small');
          options.textContent = item.ask.options.join(' · ');
          row.append(options);
        }
        if (item.images?.length) renderChatImages(row, item.images, classPrefix, keepImagesAtEnd, blobToken);
        if (item.attachments) {
          const attachments = document.createElement('small');
          attachments.textContent = item.attachments + ' 个附件';
          row.append(attachments);
        }
      }
      fragment.append(row);
    }
    log.replaceChildren(fragment);
    followImages = follow;
    if (follow) {
      log.scrollTop = log.scrollHeight;
      env.frame(() => {
        if (followImages && isVisible()) log.scrollTop = log.scrollHeight;
      });
    } else {
      log.scrollTop = scrollTop;
    }
  }

  function apply(delta) {
    if (delta.latestCursor <= latestCursor) return [];
    const appended = (delta.appended ?? []).filter(item => item.cursor > latestCursor);
    const fresh = appended.filter(item => !items.has(item.cursor));
    for (const item of appended) items.set(item.cursor, item);
    for (const cursor of delta.withdrawn ?? []) {
      const via = items.get(cursor)?.via;
      if (via !== 'visit' && via !== 'sandbox') items.delete(cursor);
    }
    for (const [cursor, text] of delta.transcripts ?? []) {
      const item = items.get(cursor);
      if (item?.via === 'voice') items.set(cursor, { ...item, text });
    }
    latestCursor = delta.latestCursor;
    return fresh;
  }

  function say(appended) {
    for (const item of appended) {
      if (!item.beats?.length || item.cursor <= speechCursor) continue;
      speechCursor = item.cursor;
      onSay(item.beats, item.ts);
    }
  }

  async function refresh(readyCursor) {
    if (preview || (loading && readyCursor === undefined)) return;
    env.clearTimeout(retryTimer);
    const token = ++generation;
    queueStart = readyCursor ?? latestCursor;
    queued = [];
    loading = true;
    error = '';
    updateMeta();
    let isReset = false;
    let appends = [];
    try {
      const res = await env.apiFetch('/api/chat/history', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      const snapshot = await res.json();
      if (!snapshot.ok || !Array.isArray(snapshot.items)) throw new Error();
      if (token !== generation) return;
      available = snapshot.available;
      standalone = snapshot.standalone;
      botName = snapshot.botName || botName;
      userName = snapshot.userName || userName;
      if (typeof snapshot.blobToken === 'string') blobToken = snapshot.blobToken;
      latestCursor = snapshot.latestCursor;
      appends = queued.flatMap(delta => delta.appended).filter(item => !items.has(item.cursor));
      // A send response can land while the history request is in flight.
      for (const cursor of items.keys()) if (cursor <= latestCursor) items.delete(cursor);
      for (const item of snapshot.items) items.set(item.cursor, item);
      isReset = true;
    } catch {
      if (token !== generation) return;
      available = false;
      error = '暂时无法同步对话。';
      if (connected) retryTimer = env.timeout(() => void refresh(), 3000);
    } finally {
      if (token === generation) {
        const hadDeltas = queued.length > 0;
        for (const delta of queued) {
          const fresh = apply(delta);
          if (!isReset) appends.push(...fresh);
        }
        queued = [];
        loading = false;
        updateMeta();
        render(isReset);
        if (isReset) onItemsChange({ appended: [], isReset: true });
        if (hadDeltas) onItemsChange({ appended: appends.map(item => items.get(item.cursor)).filter(Boolean), isReset: false });
      }
    }
  }

  function receive(delta) {
    if (preview) return;
    if (delta.ready) {
      if (delta.latestCursor < latestCursor) {
        latestCursor = -1;
        items.clear();
      }
      speechCursor = delta.latestCursor;
      connected = true;
      void refresh(delta.latestCursor);
      return;
    }
    if (loading) {
      const cursor = queued.at(-1)?.latestCursor ?? queueStart;
      if (delta.latestCursor <= cursor) return;
      const appended = (delta.appended ?? []).filter(item => item.cursor > cursor);
      queued.push({ ...delta, appended });
      say(appended);
      return;
    }
    if (delta.latestCursor <= latestCursor) return;
    const appended = apply(delta).map(item => items.get(item.cursor)).filter(Boolean);
    say(appended);
    render();
    onItemsChange({ appended, isReset: false });
  }

  function offline() {
    env.clearTimeout(retryTimer);
    connected = false;
    if (!standalone) error = '对话连接中断，正在重连…';
    updateMeta();
  }

  async function send(extraPayload) {
    const text = input.value.trim();
    if (!canCompose() || !hasMessage(text)) return;
    sending = true;
    error = '';
    updateMeta();
    try {
      const images = await Promise.all(queue.images.map(({ file }) => encodeImage(file)));
      const res = await env.apiFetch('/api/chat/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...extraPayload, text, ...(images.length ? { images } : {}) }),
      });
      const response = await res.json().catch(() => null);
      if (!res.ok || !response?.ok) {
        throw new Error(response?.error || (res.ok ? '服务器响应异常，请重试。' : `发送失败（HTTP ${res.status}）`));
      }
      const item = response.item;
      const appended = item && !items.has(item.cursor) ? [item] : [];
      if (item) items.set(item.cursor, item);
      input.value = '';
      queue.clear();
      render(true);
      if (appended.length) onItemsChange({ appended, isReset: false });
    } catch (err) {
      error = err.message || '消息暂未发出，请重试。';
    } finally {
      sending = false;
      updateMeta();
    }
  }

  updateMeta();
  return { receive, offline, refresh: () => refresh(), render, send, setBotName(name) {
    if (!name || name === botName) return;
    botName = name;
    updateMeta();
    render();
  } };
}
