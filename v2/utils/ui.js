/**
 * utils/ui.js - 共通UIコンポーネント
 * モーダル / 確認ダイアログ / トースト / FAB / スワイプ対応ステータスバッジ / 空状態 / フォーム補助
 */
import { esc } from './format.js';

/* =========================================================
 * モーダル
 * ======================================================= */

const modalStack = [];
let modalSeq = 0;

/**
 * @param {object} o
 * @param {string} o.title
 * @param {string} o.body HTML
 * @param {string} [o.footer] HTML
 * @param {'sm'|'md'|'lg'|'xl'|'preview'} [o.size]
 * @param {Function} [o.onClose]
 */
export function openModal({ title = '', body = '', footer = '', size = 'md', onClose, className = '' } = {}) {
  const id = `modal-${++modalSeq}`;
  const overlay = document.createElement('div');
  overlay.className = `modal-overlay modal-overlay-${size}`;
  overlay.innerHTML = `
    <div class="modal modal-${size} ${className}" role="dialog" aria-modal="true" aria-labelledby="${id}-title">
      <div class="modal-header">
        <h2 class="modal-title" id="${id}-title">${esc(title)}</h2>
        <button type="button" class="icon-btn modal-close" aria-label="閉じる">✕</button>
      </div>
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-footer">${footer}</div>` : ''}
    </div>`;
  document.body.appendChild(overlay);
  document.body.classList.add('modal-open');
  const modal = overlay.querySelector('.modal');
  const prevFocus = document.activeElement;
  let closed = false;

  const api = {
    id,
    el: modal,
    overlay,
    $: (sel) => modal.querySelector(sel),
    $$: (sel) => [...modal.querySelectorAll(sel)],
    beforeClose: null,
    close() {
      if (closed) return;
      closed = true;
      overlay.classList.remove('show');
      const i = modalStack.indexOf(api);
      if (i >= 0) modalStack.splice(i, 1);
      setTimeout(() => overlay.remove(), 200);
      if (!modalStack.length) document.body.classList.remove('modal-open');
      try { onClose?.(); } catch (e) { console.error(e); }
      if (prevFocus && typeof prevFocus.focus === 'function' && document.contains(prevFocus)) {
        try { prevFocus.focus({ preventScroll: true }); } catch (_) { /* noop */ }
      }
    },
    async requestClose() {
      if (closed) return;
      if (typeof api.beforeClose === 'function') {
        const ok = await api.beforeClose();
        if (!ok) return;
      }
      api.close();
    },
    get closed() { return closed; },
  };

  overlay.querySelector('.modal-close').addEventListener('click', () => api.requestClose());
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) api.requestClose();
  });
  modalStack.push(api);
  requestAnimationFrame(() => {
    overlay.classList.add('show');
    const target = modal.querySelector('[autofocus]');
    if (target && window.matchMedia('(min-width: 768px)').matches) target.focus();
    else modal.focus?.();
  });
  modal.tabIndex = -1;
  return api;
}

export function closeAllModals() {
  modalStack.slice().forEach((m) => m.close());
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalStack.length) {
    e.preventDefault();
    modalStack[modalStack.length - 1].requestClose();
  }
});

/**
 * 編集中フォームの破棄確認
 */
export function trackDirty(modalApi, message = '入力内容が保存されていません。破棄して閉じますか？') {
  let dirty = false;
  const mark = () => { dirty = true; };
  modalApi.el.addEventListener('input', mark);
  modalApi.el.addEventListener('change', mark);
  modalApi.beforeClose = async () => {
    if (!dirty) return true;
    return confirmDialog(message, { title: '確認', okText: '破棄する', danger: true });
  };
  return {
    markDirty: mark,
    reset() { dirty = false; },
    get dirty() { return dirty; },
  };
}

/* =========================================================
 * 確認ダイアログ
 * ======================================================= */

export function confirmDialog(message, { title = '確認', okText = 'OK', cancelText = 'キャンセル', danger = false } = {}) {
  return new Promise((resolve) => {
    let resolved = false;
    const done = (v) => {
      if (resolved) return;
      resolved = true;
      resolve(v);
    };
    const m = openModal({
      title,
      size: 'sm',
      body: `<p class="confirm-msg">${esc(message).replace(/\n/g, '<br>')}</p>`,
      footer: `
        <button type="button" class="btn btn-ghost" data-r="0">${esc(cancelText)}</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-r="1">${esc(okText)}</button>`,
      onClose: () => done(false),
    });
    m.el.querySelector('.modal-footer').addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]');
      if (!b) return;
      done(b.dataset.r === '1');
      m.close();
    });
    setTimeout(() => m.el.querySelector('[data-r="1"]')?.focus(), 50);
  });
}

/* =========================================================
 * トースト
 * ======================================================= */

export function toast(message, type = 'info', duration = 2600) {
  let root = document.getElementById('toast-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'toast-root';
    root.setAttribute('aria-live', 'polite');
    document.body.appendChild(root);
  }
  const icon = { success: '✓', error: '⚠', warning: '!', info: 'i' }[type] || 'i';
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.innerHTML = `<span class="toast-icon">${icon}</span><span>${esc(message)}</span>`;
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 250);
  }, duration);
}

/* =========================================================
 * フローティングアクションボタン
 * ======================================================= */

export function createFab(container, label, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'fab';
  btn.setAttribute('aria-label', label);
  btn.innerHTML = `<span class="fab-plus" aria-hidden="true">＋</span><span class="fab-label">${esc(label)}</span>`;
  btn.addEventListener('click', onClick);
  container.appendChild(btn);
  return btn;
}

/* =========================================================
 * スワイプ対応ステータスバッジ
 * タップ: 次のステータス / 右スワイプ: 次 / 左スワイプ: 前
 * バッジ要素に data-status-id="レコードID" を付与して使う
 * ======================================================= */

export function bindStatusBadges(root, onStep) {
  let start = null;
  let lastSwipe = 0;
  const THRESHOLD = 28;

  root.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-status-id]');
    if (!b || !root.contains(b)) return;
    start = { x: e.clientX, y: e.clientY, id: b.dataset.statusId, el: b, pid: e.pointerId };
  });
  root.addEventListener('pointermove', (e) => {
    if (!start || e.pointerId !== start.pid) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > Math.abs(dy)) {
      const clamped = Math.max(-40, Math.min(40, dx));
      start.el.style.transform = `translateX(${clamped}px)`;
      start.el.classList.toggle('swiping', Math.abs(dx) > THRESHOLD);
    }
  });
  const finish = (e, cancelled) => {
    if (!start) return;
    const s = start;
    start = null;
    s.el.style.transform = '';
    s.el.classList.remove('swiping');
    if (cancelled) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (Math.abs(dx) > THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
      lastSwipe = Date.now();
      onStep(s.id, dx > 0 ? 1 : -1);
    }
  };
  root.addEventListener('pointerup', (e) => finish(e, false));
  root.addEventListener('pointercancel', (e) => finish(e, true));
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-status-id]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    if (Date.now() - lastSwipe < 450) return;
    onStep(b.dataset.statusId, 1);
  });
}

export function statusBadgeHTML(id, status, cls, title = 'タップで次へ／左右スワイプで切替') {
  return `<button type="button" class="badge badge-status ${cls}" data-status-id="${esc(id)}" title="${esc(title)}" aria-label="ステータス：${esc(status)}（${esc(title)}）">
    <span class="badge-dot"></span>${esc(status)}<span class="badge-arrow" aria-hidden="true">⇄</span></button>`;
}

/* =========================================================
 * 空状態・ローディング
 * ======================================================= */

export function emptyStateHTML({ icon = '📭', title = 'データがありません', text = '', action = null } = {}) {
  return `
    <div class="empty-state">
      <div class="empty-icon" aria-hidden="true">${icon}</div>
      <h3 class="empty-title">${esc(title)}</h3>
      ${text ? `<p class="empty-text">${esc(text)}</p>` : ''}
      ${action ? `<button type="button" class="btn btn-primary" data-act="${esc(action.act)}">${esc(action.label)}</button>` : ''}
    </div>`;
}

export function loadingHTML(text = '読み込み中…') {
  return `<div class="page-loading"><div class="spinner" aria-hidden="true"></div><p>${esc(text)}</p></div>`;
}

/* =========================================================
 * フォーム補助
 * ======================================================= */

/** name 属性を持つ要素から値を取得（文字列は trim） */
export function formValues(form) {
  const out = {};
  form.querySelectorAll('[name]').forEach((el) => {
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else if (el.type === 'file') { /* skip */ }
    else out[el.name] = typeof el.value === 'string' ? el.value.trim() : el.value;
  });
  return out;
}

export function optionsHTML(list, selected, { value = 'id', label = 'name', placeholder = null } = {}) {
  const ph = placeholder !== null ? `<option value="">${esc(placeholder)}</option>` : '';
  return ph + list.map((o) => {
    const v = typeof o === 'string' ? o : o[value];
    const l = typeof o === 'string' ? o : (typeof label === 'function' ? label(o) : o[label]);
    return `<option value="${esc(v)}" ${String(v) === String(selected ?? '') ? 'selected' : ''}>${esc(l)}</option>`;
  }).join('');
}

export function datalistHTML(id, values) {
  const uniq = [...new Set(values.filter((v) => v && String(v).trim()))];
  return `<datalist id="${esc(id)}">${uniq.map((v) => `<option value="${esc(v)}"></option>`).join('')}</datalist>`;
}

/** 入力欄の HTML を生成 */
export function fieldHTML({ name, label, type = 'text', value = '', required = false, placeholder = '', options = null, list = '', cls = '', attrs = '', hint = '' }) {
  const req = required ? '<span class="req">必須</span>' : '';
  const fid = `f-${name}-${Math.random().toString(36).slice(2, 7)}`;
  let input;
  if (type === 'textarea') {
    input = `<textarea id="${fid}" name="${esc(name)}" class="input" rows="3" placeholder="${esc(placeholder)}" ${attrs}>${esc(value)}</textarea>`;
  } else if (type === 'select') {
    input = `<select id="${fid}" name="${esc(name)}" class="input" ${required ? 'required' : ''} ${attrs}>${options}</select>`;
  } else {
    input = `<input id="${fid}" name="${esc(name)}" type="${esc(type)}" class="input" value="${esc(value)}" placeholder="${esc(placeholder)}" ${list ? `list="${esc(list)}"` : ''} ${required ? 'required' : ''} ${attrs}>`;
  }
  return `<div class="field ${cls}"><label for="${fid}" class="field-label">${esc(label)}${req}</label>${input}${hint ? `<p class="field-hint">${esc(hint)}</p>` : ''}</div>`;
}

/** 必須項目のチェック。エラー時は該当欄を強調して false */
export function validateRequired(form) {
  let firstInvalid = null;
  form.querySelectorAll('[required]').forEach((el) => {
    const invalid = !String(el.value || '').trim();
    el.closest('.field')?.classList.toggle('has-error', invalid);
    if (invalid && !firstInvalid) firstInvalid = el;
  });
  if (firstInvalid) {
    firstInvalid.focus();
    toast('必須項目を入力してください', 'error');
    return false;
  }
  return true;
}

export function navigate(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}
