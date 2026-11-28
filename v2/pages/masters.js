/**
 * pages/masters.js - マスタ管理（物件・業者・品目）
 * URL: #masters?tab=properties|contractors|items
 */
import { load, upsert, remove } from '../storage.js';
import { esc, yen, debounce, matchesQuery, toNumber } from '../utils/format.js';
import {
  openModal, confirmDialog, toast, createFab, emptyStateHTML, formValues, optionsHTML,
  fieldHTML, validateRequired, trackDirty,
} from '../utils/ui.js';
import { TAX_TYPE_LABEL } from '../utils/tax.js';

const PROPERTY_TYPES = ['マンション', 'アパート', '戸建', '店舗', '事務所', 'その他'];
const CONTRACTOR_CATEGORIES = ['元請', '内装', 'クリーニング', '設備', '電気', '塗装', '解体・産廃', 'その他'];

const TABS = {
  properties: {
    label: '物件',
    icon: '🏢',
    key: 'properties',
    searchFields: (r) => [r.name, r.address, r.floor, r.type, r.memo],
    fields: (r) => [
      { name: 'name', label: '物件名', value: r.name, required: true, placeholder: '例：グランハイツ渋谷', cls: 'span-2', attrs: 'autofocus' },
      { name: 'floor', label: '階数・号室', value: r.floor, placeholder: '例：3F 302号室' },
      { name: 'type', label: '種別', type: 'select', options: optionsHTML(PROPERTY_TYPES, r.type || 'マンション') },
      { name: 'address', label: '住所', value: r.address, placeholder: '例：東京都渋谷区…', cls: 'span-2' },
      { name: 'memo', label: 'メモ', type: 'textarea', value: r.memo, placeholder: '管理会社、鍵の保管場所など', cls: 'span-2' },
    ],
    empty: () => ({ name: '', address: '', floor: '', type: 'マンション', memo: '' }),
    card: (r) => `
      <div class="card-top"><span class="tag tag-muted">${esc(r.type || 'その他')}</span></div>
      <h3 class="card-title">${esc(r.name)}${r.floor ? ` <span class="muted">${esc(r.floor)}</span>` : ''}</h3>
      ${r.address ? `<div class="card-sub">📍 ${esc(r.address)}</div>` : ''}
      ${r.memo ? `<div class="card-memo">${esc(r.memo)}</div>` : ''}`,
  },
  contractors: {
    label: '業者',
    icon: '👷',
    key: 'contractors',
    searchFields: (r) => [r.name, r.category, r.tel, r.email, r.contact, r.memo],
    fields: (r) => [
      { name: 'name', label: '会社名・屋号', value: r.name, required: true, placeholder: '例：株式会社〇〇内装', cls: 'span-2', attrs: 'autofocus' },
      { name: 'category', label: '区分', type: 'select', options: optionsHTML(CONTRACTOR_CATEGORIES, r.category || '内装') },
      { name: 'contact', label: '担当者', value: r.contact, placeholder: '例：佐藤' },
      { name: 'tel', label: '電話番号', type: 'tel', value: r.tel, placeholder: '例：03-1234-5678' },
      { name: 'email', label: 'メールアドレス', type: 'email', value: r.email, placeholder: 'example@example.com' },
      { name: 'memo', label: 'メモ', type: 'textarea', value: r.memo, placeholder: '対応エリア、支払条件など', cls: 'span-2' },
    ],
    empty: () => ({ name: '', category: '内装', tel: '', email: '', contact: '', memo: '' }),
    card: (r) => `
      <div class="card-top"><span class="tag ${r.category === '元請' ? 'tag-warning' : 'tag-muted'}">${esc(r.category || 'その他')}</span></div>
      <h3 class="card-title">${esc(r.name)}</h3>
      ${r.contact ? `<div class="card-sub">👤 ${esc(r.contact)} 様</div>` : ''}
      ${r.tel || r.email ? `<div class="card-links">
        ${r.tel ? `<a class="link-chip" href="tel:${esc(r.tel.replace(/[^\d+]/g, ''))}">📞 ${esc(r.tel)}</a>` : ''}
        ${r.email ? `<a class="link-chip" href="mailto:${esc(r.email)}">✉️ メール</a>` : ''}
      </div>` : ''}
      ${r.memo ? `<div class="card-memo">${esc(r.memo)}</div>` : ''}`,
  },
  items: {
    label: '品目',
    icon: '🧰',
    key: 'items',
    searchFields: (r) => [r.name, r.unit],
    fields: (r) => [
      { name: 'name', label: '品名', value: r.name, required: true, placeholder: '例：クロス張替（量産品）', cls: 'span-2', attrs: 'autofocus' },
      { name: 'unit', label: '単位', value: r.unit, placeholder: '例：㎡ / 式 / 箇所' },
      { name: 'price', label: '標準単価（円）', value: r.price ?? '', attrs: 'inputmode="numeric"', placeholder: '0' },
      { name: 'taxType', label: '税区分', type: 'select', options: optionsHTML([{ id: 'tax_excl', name: '税抜' }, { id: 'tax_incl', name: '税込' }], r.taxType || 'tax_excl'), hint: '書類入力時、品名を選ぶと単位・単価が自動入力されます' },
    ],
    empty: () => ({ name: '', unit: '式', price: 0, taxType: 'tax_excl' }),
    card: (r) => `
      <div class="card-top"><span class="tag tag-muted">${esc(TAX_TYPE_LABEL[r.taxType] || '税抜')}</span></div>
      <h3 class="card-title">${esc(r.name)}</h3>
      <div class="card-amount">${yen(r.price)}<small>/ ${esc(r.unit || '式')}</small></div>`,
  },
};

const ui = { q: '' };

export function render(container, params) {
  const tab = TABS[params.get('tab')] ? params.get('tab') : 'properties';
  const T = TABS[tab];
  const counts = Object.fromEntries(Object.entries(TABS).map(([k, v]) => [k, load(v.key).length]));

  container.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div>
          <h1 class="page-title">マスタ管理</h1>
          <p class="page-desc">物件・業者・品目を登録しておくと入力がかんたんになります</p>
        </div>
        <button type="button" class="btn btn-primary desktop-only" data-act="new">＋ ${T.label}を追加</button>
      </div>
      <nav class="tabs" role="tablist" aria-label="マスタの種類">
        ${Object.entries(TABS).map(([k, v]) => `
          <a href="#masters?tab=${k}" class="tab ${k === tab ? 'active' : ''}" role="tab" aria-selected="${k === tab}">
            <span aria-hidden="true">${v.icon}</span>${v.label}<span class="tab-count">${counts[k]}</span>
          </a>`).join('')}
      </nav>
      <div class="toolbar">
        <div class="search-box">
          <span class="search-icon" aria-hidden="true">🔍</span>
          <input type="search" class="input" id="mst-q" placeholder="${T.label}を検索" aria-label="${T.label}を検索" enterkeyhint="search">
        </div>
      </div>
      <div class="card-list" id="mst-list"></div>
    </div>`;

  const listEl = container.querySelector('#mst-list');
  const qEl = container.querySelector('#mst-q');
  qEl.value = ui.q;
  const refresh = () => renderList(listEl, tab);
  qEl.addEventListener('input', debounce(() => { ui.q = qEl.value; refresh(); }, 150));

  container.querySelector('.page-head').addEventListener('click', (e) => {
    if (e.target.closest('[data-act="new"]')) openEditor(tab, null, refresh);
  });
  listEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.closest('[data-id]')?.dataset.id;
    switch (btn.dataset.act) {
      case 'edit': openEditor(tab, id, refresh); break;
      case 'delete': deleteRecord(tab, id, refresh); break;
      case 'empty-new': openEditor(tab, null, refresh); break;
      case 'clear-filter': ui.q = ''; qEl.value = ''; refresh(); break;
      default: break;
    }
  });
  createFab(container, `${T.label}を追加`, () => openEditor(tab, null, refresh));
  refresh();
}

function renderList(listEl, tab) {
  const T = TABS[tab];
  const all = load(T.key);
  const filtered = all
    .filter((r) => matchesQuery(ui.q, ...T.searchFields(r)))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ja'));
  if (!all.length) {
    listEl.innerHTML = emptyStateHTML({
      icon: T.icon,
      title: `${T.label}が登録されていません`,
      text: tab === 'items' ? 'よく使う品目を登録すると、請求書・発注書の入力時に自動補完されます。' : '右下の「＋」ボタンから追加できます。',
      action: { label: `＋ ${T.label}を追加`, act: 'empty-new' },
    });
    return;
  }
  if (!filtered.length) {
    listEl.innerHTML = emptyStateHTML({ icon: '🔍', title: '該当するデータがありません', action: { label: '検索をクリア', act: 'clear-filter' } });
    return;
  }
  listEl.innerHTML = filtered.map((r) => `
    <article class="card" data-id="${esc(r.id)}">
      ${T.card(r)}
      <div class="card-actions">
        <button type="button" class="btn btn-ghost" data-act="edit">✏️ 編集</button>
        <button type="button" class="btn btn-ghost btn-text-danger" data-act="delete">🗑 削除</button>
      </div>
    </article>`).join('');
}

/** 使用中件数（削除時の警告用） */
function usageCount(tab, id) {
  if (tab === 'properties') return load('cases').filter((c) => c.propertyId === id).length;
  if (tab === 'contractors') {
    return load('cases').filter((c) => c.primeContractorId === id).length
      + load('orders').filter((o) => o.contractorId === id).length;
  }
  return 0;
}

async function deleteRecord(tab, id, done) {
  const T = TABS[tab];
  const r = load(T.key).find((x) => x.id === id);
  if (!r) return;
  const used = usageCount(tab, id);
  const ok = await confirmDialog(
    `${T.label}「${r.name}」を削除しますか？${used ? `\n⚠ この${T.label}は ${used} 件の案件・書類で使用中です。削除すると表示が「未設定」になります。` : ''}`,
    { title: `${T.label}の削除`, okText: '削除する', danger: true },
  );
  if (!ok) return;
  if (remove(T.key, id)) {
    toast(`${T.label}を削除しました`, 'success');
    done();
  }
}

function openEditor(tab, id, done) {
  const T = TABS[tab];
  const list = load(T.key);
  const existing = id ? list.find((x) => x.id === id) : null;
  if (id && !existing) { toast('データが見つかりません', 'error'); return; }
  const r = existing || T.empty();
  const formId = `mst-form-${Date.now()}`;
  const m = openModal({
    title: existing ? `${T.label}を編集` : `${T.label}を追加`,
    size: 'md',
    body: `<form id="${formId}" class="form" novalidate><div class="form-grid">${T.fields(r).map(fieldHTML).join('')}</div></form>`,
    footer: `
      <button type="button" class="btn btn-ghost" data-act="cancel">キャンセル</button>
      <button type="submit" class="btn btn-primary" form="${formId}">保存</button>`,
  });
  const form = m.$('form');
  const dirty = trackDirty(m);
  m.el.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="cancel"]')) m.requestClose();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!validateRequired(form)) return;
    const v = formValues(form);
    if (tab === 'items') v.price = Math.max(0, toNumber(v.price));
    if (tab === 'contractors' && v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) {
      toast('メールアドレスの形式が正しくありません', 'error');
      form.querySelector('[name="email"]').focus();
      return;
    }
    const dup = load(T.key).find((x) => x.name === v.name && x.id !== existing?.id && (tab !== 'properties' || (x.floor || '') === (v.floor || '')));
    if (dup && tab === 'items') {
      toast('同じ品名が既に登録されています', 'error');
      return;
    }
    const saved = upsert(T.key, { ...(existing || {}), ...v });
    if (!saved) return;
    toast(existing ? `${T.label}を更新しました` : `${T.label}を追加しました${dup ? '（同名データあり）' : ''}`, 'success');
    dirty.reset();
    m.close();
    done();
  });
}
