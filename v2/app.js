/**
 * app.js - アプリコア（ハッシュルーター・ナビゲーション）
 * ルート: #cases / #invoices / #documents / #masters / #settings
 * クエリ: #documents?type=order&caseId=xxx のように ? 以降をパラメータとして渡す
 */
import { loadSettings, isStorageAvailable } from './storage.js';
import { esc } from './utils/format.js';
import { closeAllModals, toast, loadingHTML } from './utils/ui.js';

const ROUTES = {
  cases: { icon: '📋', label: '案件', title: '案件管理', load: () => import('./pages/cases.js') },
  invoices: { icon: '📄', label: '請求書', title: '元請請求書', load: () => import('./pages/invoices.js') },
  documents: { icon: '📊', label: '書類', title: '精算書・見積書・発注書', load: () => import('./pages/documents.js') },
  masters: { icon: '🏠', label: 'マスタ', title: 'マスタ管理', load: () => import('./pages/masters.js') },
  settings: { icon: '⚙️', label: '設定', title: '設定', load: () => import('./pages/settings.js') },
};
const DEFAULT_ROUTE = 'cases';
const MOBILE_TABS = ['cases', 'invoices', 'documents', 'masters'];

const container = document.getElementById('page-container');
let navToken = 0;
let currentModule = null;
let currentRoute = null;

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const qi = raw.indexOf('?');
  const path = qi >= 0 ? raw.slice(0, qi) : raw;
  const query = qi >= 0 ? raw.slice(qi + 1) : '';
  const valid = Object.prototype.hasOwnProperty.call(ROUTES, path);
  return { route: valid ? path : DEFAULT_ROUTE, params: new URLSearchParams(query), valid };
}

/* ---------- ナビゲーション描画 ---------- */

function renderSidebar() {
  const s = loadSettings();
  const sidebar = document.getElementById('sidebar');
  if (!sidebar) return;
  sidebar.innerHTML = `
    <div class="sidebar-brand">
      ${s.logoBase64
        ? `<img src="${s.logoBase64}" alt="" class="sidebar-logo">`
        : `<div class="sidebar-logo-ph" aria-hidden="true">${esc((s.companyName || 'G').trim().charAt(0) || 'G')}</div>`}
      <div>
        <div class="sidebar-company">${esc(s.companyName || '会社名未設定')}</div>
        <div class="sidebar-app">退去・原状回復管理</div>
      </div>
    </div>
    <ul class="sidebar-nav">
      ${Object.entries(ROUTES).map(([key, r]) => `
        <li><a href="#${key}" class="sidebar-link" data-route="${key}">
          <span class="nav-icon" aria-hidden="true">${r.icon}</span><span>${esc(r.title)}</span>
        </a></li>`).join('')}
    </ul>
    <div class="sidebar-foot">V2.0 ・ データはこの端末のブラウザに保存されます</div>`;
}

function renderBottomNav() {
  const nav = document.getElementById('bottom-nav');
  if (!nav) return;
  nav.innerHTML = MOBILE_TABS.map((key) => {
    const r = ROUTES[key];
    return `<a href="#${key}" class="bottom-tab" data-route="${key}">
      <span class="nav-icon" aria-hidden="true">${r.icon}</span><span>${esc(r.label)}</span></a>`;
  }).join('');
}

function setActive(route) {
  document.querySelectorAll('[data-route]').forEach((el) => {
    const active = el.dataset.route === route;
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
  // 設定はモバイルではヘッダーの歯車から。書類系ページからの遷移を考慮しタブは素直に一致のみ。
}

/* ---------- ルーター ---------- */

async function router() {
  const { route, params, valid } = parseHash();
  if (!valid) {
    history.replaceState(null, '', `#${DEFAULT_ROUTE}`);
  }
  const token = ++navToken;
  closeAllModals();
  setActive(route);
  const def = ROUTES[route];
  document.title = `${def.title} | 退去原状回復管理システム`;
  const mt = document.getElementById('mobile-title');
  if (mt) mt.textContent = def.title;

  if (currentModule && typeof currentModule.destroy === 'function') {
    try { currentModule.destroy(); } catch (e) { console.error(e); }
  }
  currentModule = null;
  container.innerHTML = loadingHTML();
  if (currentRoute !== route) window.scrollTo(0, 0);

  try {
    const mod = await def.load();
    if (token !== navToken) return; // 連続遷移時は最新のみ描画
    container.innerHTML = '';
    currentModule = mod;
    currentRoute = route;
    mod.render(container, params);
  } catch (e) {
    if (token !== navToken) return;
    console.error('[router] failed to load page', route, e);
    container.innerHTML = `
      <div class="page"><div class="error-state">
        <div class="empty-icon">⚠️</div>
        <h2 class="empty-title">ページの読み込みに失敗しました</h2>
        <p class="empty-text">ローカルで直接ファイルを開いている場合は、HTTPサーバー経由（GitHub Pages 等）で開いてください。</p>
        <pre>${esc(e && (e.stack || e.message) || String(e))}</pre>
        <p style="margin-top:16px"><button type="button" class="btn btn-primary" id="retry-btn">再読み込み</button></p>
      </div></div>`;
    container.querySelector('#retry-btn')?.addEventListener('click', () => location.reload());
  }
}

/* ---------- 起動 ---------- */

function init() {
  renderSidebar();
  renderBottomNav();
  window.addEventListener('hashchange', router);
  window.addEventListener('crm:settings-changed', () => {
    renderSidebar();
    setActive(parseHash().route);
  });
  window.addEventListener('crm:storage-error', (e) => {
    const err = e.detail && e.detail.error;
    const quota = err && (err.name === 'QuotaExceededError' || err.code === 22);
    toast(quota ? '保存容量が不足しています。ロゴ画像を小さくするか不要なデータを削除してください。' : 'データの保存・読込でエラーが発生しました', 'error', 5000);
  });
  if (!isStorageAvailable()) {
    toast('この環境ではデータを保存できません（プライベートモード等）。ページを閉じるとデータは消えます。', 'warning', 6000);
  }
  router();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
