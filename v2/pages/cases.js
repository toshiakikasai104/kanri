/**
 * pages/cases.js - 案件管理
 */
import { load, save, upsert, remove, loadSettings } from '../storage.js';
import { esc, fmtDateSlash, todayISO, nextNumber, debounce, matchesQuery } from '../utils/format.js';
import {
  openModal, confirmDialog, toast, createFab, bindStatusBadges, statusBadgeHTML,
  emptyStateHTML, formValues, optionsHTML, fieldHTML, validateRequired, trackDirty,
} from '../utils/ui.js';

export const CASE_STATUSES = ['受付中', '作業中', '完了', '請求済', '入金済'];
export const CASE_STATUS_CLASS = {
  受付中: 'st-blue',
  作業中: 'st-amber',
  完了: 'st-green',
  請求済: 'st-purple',
  入金済: 'st-gray',
};

// ページ遷移しても検索条件を保持
const ui = { filter: 'all', q: '' };

/* ---------- ヘルパー ---------- */

function mapById(list) {
  const m = new Map();
  list.forEach((x) => m.set(x.id, x));
  return m;
}

/** 元請候補（カテゴリ「元請」を優先） */
function primeOptionsHTML(selected) {
  const contractors = load('contractors');
  const primes = contractors.filter((c) => c.category === '元請');
  const others = contractors.filter((c) => c.category !== '元請');
  let h = '<option value="">（未設定）</option>';
  if (primes.length) h += `<optgroup label="元請">${optionsHTML(primes, selected)}</optgroup>`;
  if (others.length) h += `<optgroup label="その他の取引先">${optionsHTML(others, selected)}</optgroup>`;
  return h;
}

function propertyOptionsHTML(selected) {
  const props = load('properties');
  return optionsHTML(props, selected, {
    placeholder: props.length ? '物件を選択してください' : '物件マスタが未登録です',
    label: (p) => (p.floor ? `${p.name}（${p.floor}）` : p.name),
  });
}

function docCounts(caseId, settlements, orders, estimates) {
  return {
    settlement: settlements.filter((d) => d.caseId === caseId).length,
    order: orders.filter((d) => d.caseId === caseId).length,
    estimate: estimates.filter((d) => d.caseId === caseId).length,
  };
}

/* ---------- 描画 ---------- */

export function render(container, params) {
  container.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div>
          <h1 class="page-title">案件管理</h1>
          <p class="page-desc">退去〜原状回復工事の進捗を管理します</p>
        </div>
        <button type="button" class="btn btn-primary desktop-only" data-act="new">＋ 新規案件</button>
      </div>
      <div class="toolbar">
        <div class="search-box">
          <span class="search-icon" aria-hidden="true">🔍</span>
          <input type="search" class="input" id="case-q" placeholder="物件名・入居者名・案件番号で検索" aria-label="案件を検索" enterkeyhint="search">
        </div>
      </div>
      <div class="chips" id="case-chips" role="tablist" aria-label="ステータスで絞り込み"></div>
      <div class="card-list" id="case-list"></div>
    </div>`;

  const listEl = container.querySelector('#case-list');
  const chipsEl = container.querySelector('#case-chips');
  const qEl = container.querySelector('#case-q');
  qEl.value = ui.q;

  const refresh = () => renderList(listEl, chipsEl);

  qEl.addEventListener('input', debounce(() => { ui.q = qEl.value; refresh(); }, 150));
  chipsEl.addEventListener('click', (e) => {
    const c = e.target.closest('[data-filter]');
    if (!c) return;
    ui.filter = c.dataset.filter;
    refresh();
  });
  container.querySelector('.page-head').addEventListener('click', (e) => {
    if (e.target.closest('[data-act="new"]')) openEditor(null, refresh);
  });
  listEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.closest('[data-id]')?.dataset.id;
    switch (btn.dataset.act) {
      case 'edit': openEditor(id, refresh); break;
      case 'delete': deleteCase(id, refresh); break;
      case 'new-doc': location.hash = `#documents?type=${btn.dataset.type}&caseId=${encodeURIComponent(id)}&new=1`; break;
      case 'empty-new': openEditor(null, refresh); break;
      case 'clear-filter':
        ui.filter = 'all'; ui.q = ''; qEl.value = '';
        refresh();
        break;
      default: break;
    }
  });
  bindStatusBadges(listEl, (id, dir) => stepStatus(id, dir, listEl, refresh));
  createFab(container, '新規案件', () => openEditor(null, refresh));

  refresh();

  // #cases?id=xxx で編集画面を直接開く / #cases?new=1 で新規
  const openId = params.get('id');
  if (openId) {
    history.replaceState(null, '', '#cases');
    if (load('cases').some((c) => c.id === openId)) openEditor(openId, refresh);
    else toast('指定された案件が見つかりません', 'error');
  } else if (params.get('new') === '1') {
    history.replaceState(null, '', '#cases');
    openEditor(null, refresh);
  }
}

function renderList(listEl, chipsEl) {
  const cases = load('cases');
  const props = mapById(load('properties'));
  const contractors = mapById(load('contractors'));
  const settlements = load('settlements');
  const orders = load('orders');
  const estimates = load('estimates');

  const searched = cases.filter((c) => {
    const p = props.get(c.propertyId);
    return matchesQuery(ui.q, c.caseNo, c.tenantName, p?.name, p?.address, contractors.get(c.primeContractorId)?.name, c.memo);
  });

  // フィルターチップ
  const counts = { all: searched.length };
  CASE_STATUSES.forEach((s) => { counts[s] = searched.filter((c) => c.status === s).length; });
  chipsEl.innerHTML = ['all', ...CASE_STATUSES].map((s) => `
    <button type="button" class="chip ${ui.filter === s ? 'active' : ''}" data-filter="${esc(s)}" role="tab" aria-selected="${ui.filter === s}">
      ${s === 'all' ? 'すべて' : esc(s)}<span class="chip-count">${counts[s]}</span>
    </button>`).join('');

  const filtered = searched
    .filter((c) => ui.filter === 'all' || c.status === ui.filter)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  if (!cases.length) {
    listEl.innerHTML = emptyStateHTML({
      icon: '📋',
      title: '案件がまだありません',
      text: '右下の「＋」ボタンから最初の案件を登録しましょう。',
      action: { label: '＋ 案件を登録', act: 'empty-new' },
    });
    return;
  }
  if (!filtered.length) {
    listEl.innerHTML = emptyStateHTML({
      icon: '🔍',
      title: '該当する案件がありません',
      text: '検索条件やステータスの絞り込みを変更してください。',
      action: { label: '条件をクリア', act: 'clear-filter' },
    });
    return;
  }

  listEl.innerHTML = filtered.map((c) => {
    const p = props.get(c.propertyId);
    const prime = contractors.get(c.primeContractorId);
    const n = docCounts(c.id, settlements, orders, estimates);
    const work = c.workStartDate || c.workEndDate
      ? `${fmtDateSlash(c.workStartDate) || '未定'} 〜 ${fmtDateSlash(c.workEndDate) || '未定'}`
      : '未定';
    const cid = encodeURIComponent(c.id);
    return `
      <article class="card" data-id="${esc(c.id)}">
        <div class="card-top">
          <span class="card-no">${esc(c.caseNo)}</span>
          ${statusBadgeHTML(c.id, c.status, CASE_STATUS_CLASS[c.status] || 'st-gray')}
        </div>
        <h3 class="card-title">${p ? esc(p.name) : '<span class="muted">物件未設定</span>'}${p?.floor ? ` <span class="muted">${esc(p.floor)}</span>` : ''}</h3>
        <div class="card-sub">👤 ${c.tenantName ? `${esc(c.tenantName)} 様` : '<span class="muted">入居者未設定</span>'}</div>
        <dl class="card-dl">
          <div><dt>退去日</dt><dd>${esc(fmtDateSlash(c.moveOutDate) || '未定')}</dd></div>
          <div><dt>元請</dt><dd>${esc(prime?.name || '未設定')}</dd></div>
          <div class="span2"><dt>作業期間</dt><dd>${esc(work)}</dd></div>
        </dl>
        ${c.memo ? `<div class="card-memo">${esc(c.memo)}</div>` : ''}
        <div class="card-links">
          <a class="link-chip" href="#documents?type=settlement&caseId=${cid}">📑 精算書 <b>${n.settlement}</b></a>
          <a class="link-chip" href="#documents?type=order&caseId=${cid}">🧾 発注書 <b>${n.order}</b></a>
          ${n.estimate ? `<a class="link-chip" href="#documents?type=estimate&caseId=${cid}">📝 見積書 <b>${n.estimate}</b></a>` : ''}
        </div>
        <div class="card-actions">
          <button type="button" class="btn btn-ghost" data-act="edit">✏️ 編集</button>
          <button type="button" class="btn btn-ghost" data-act="new-doc" data-type="settlement">＋精算書</button>
          <button type="button" class="btn btn-ghost" data-act="new-doc" data-type="order">＋発注書</button>
          <button type="button" class="btn btn-ghost btn-text-danger btn-icon-only" data-act="delete" aria-label="削除" title="削除">🗑</button>
        </div>
      </article>`;
  }).join('');
}

/* ---------- 操作 ---------- */

function stepStatus(id, dir, listEl, done) {
  const cases = load('cases');
  const c = cases.find((x) => x.id === id);
  if (!c) return;
  const i = Math.max(0, CASE_STATUSES.indexOf(c.status));
  c.status = CASE_STATUSES[(i + dir + CASE_STATUSES.length) % CASE_STATUSES.length];
  c.updatedAt = new Date().toISOString();
  if (!save('cases', cases)) return;
  done();
  const badge = listEl.querySelector(`[data-status-id="${CSS.escape(id)}"]`);
  badge?.classList.add('pop');
  toast(`${c.caseNo}：${c.status} に変更しました`, 'success', 1600);
}

async function deleteCase(id, done) {
  const c = load('cases').find((x) => x.id === id);
  if (!c) return;
  const n = docCounts(id, load('settlements'), load('orders'), load('estimates'));
  const linked = n.settlement + n.order + n.estimate;
  const ok = await confirmDialog(
    `案件「${c.caseNo}」を削除しますか？${linked ? `\n紐付いた書類 ${linked} 件は削除されず、案件との紐付けのみ解除されます。` : ''}\nこの操作は取り消せません。`,
    { title: '案件の削除', okText: '削除する', danger: true },
  );
  if (!ok) return;
  if (!remove('cases', id)) return;
  // 紐付け解除
  ['settlements', 'orders', 'estimates'].forEach((key) => {
    const list = load(key);
    let changed = false;
    list.forEach((d) => { if (d.caseId === id) { d.caseId = ''; changed = true; } });
    if (changed) save(key, list);
  });
  toast('案件を削除しました', 'success');
  done();
}

/* ---------- 登録・編集モーダル ---------- */

function openEditor(id, done) {
  const cases = load('cases');
  const existing = id ? cases.find((c) => c.id === id) : null;
  if (id && !existing) { toast('案件が見つかりません', 'error'); return; }
  const s = loadSettings();
  const c = existing || {
    caseNo: nextNumber(s.casePrefix || 'C', cases.map((x) => x.caseNo), todayISO()),
    status: '受付中',
    propertyId: '',
    tenantName: '',
    moveOutDate: '',
    workStartDate: '',
    workEndDate: '',
    primeContractorId: '',
    memo: '',
  };
  const formId = `case-form-${Date.now()}`;

  const m = openModal({
    title: existing ? `案件を編集（${c.caseNo}）` : '新規案件の登録',
    size: 'md',
    body: `
      <form id="${formId}" class="form" novalidate>
        <div class="form-section">
          <div class="form-grid">
            ${fieldHTML({ name: 'caseNo', label: '案件番号', value: c.caseNo, required: true, hint: '自動採番（変更可）' })}
            ${fieldHTML({ name: 'status', label: 'ステータス', type: 'select', options: optionsHTML(CASE_STATUSES, c.status) })}
            <div class="field span-2">
              <label class="field-label" for="${formId}-prop">物件<span class="req">必須</span></label>
              <div class="field-inline">
                <select id="${formId}-prop" name="propertyId" class="input" required>${propertyOptionsHTML(c.propertyId)}</select>
                <button type="button" class="btn btn-outline" data-act="quick-prop" title="物件を追加">＋ 物件</button>
              </div>
            </div>
            ${fieldHTML({ name: 'tenantName', label: '入居者名', value: c.tenantName, placeholder: '例：山田 太郎', cls: 'span-2' })}
            ${fieldHTML({ name: 'moveOutDate', label: '退去日', type: 'date', value: c.moveOutDate })}
            ${fieldHTML({ name: 'primeContractorId', label: '元請会社', type: 'select', options: primeOptionsHTML(c.primeContractorId) })}
            ${fieldHTML({ name: 'workStartDate', label: '作業開始日', type: 'date', value: c.workStartDate })}
            ${fieldHTML({ name: 'workEndDate', label: '作業終了日', type: 'date', value: c.workEndDate })}
            ${fieldHTML({ name: 'memo', label: 'メモ', type: 'textarea', value: c.memo, placeholder: '鍵の受け渡し、立会い日時、特記事項など', cls: 'span-2' })}
          </div>
        </div>
      </form>`,
    footer: `
      ${existing ? '<button type="button" class="btn btn-ghost btn-text-danger" data-act="delete">削除</button><span class="footer-spacer"></span>' : ''}
      <button type="button" class="btn btn-ghost" data-act="cancel">キャンセル</button>
      <button type="submit" class="btn btn-primary" form="${formId}">保存</button>`,
  });
  const form = m.$('form');
  const dirty = trackDirty(m);

  m.el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'cancel') m.requestClose();
    if (b.dataset.act === 'delete') {
      dirty.reset();
      m.close();
      deleteCase(existing.id, done);
    }
    if (b.dataset.act === 'quick-prop') {
      quickAddProperty((p) => {
        const sel = form.querySelector('[name="propertyId"]');
        sel.innerHTML = propertyOptionsHTML(p.id);
        sel.value = p.id;
        dirty.markDirty();
      });
    }
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!validateRequired(form)) return;
    const v = formValues(form);
    if (v.workStartDate && v.workEndDate && v.workEndDate < v.workStartDate) {
      toast('作業終了日は作業開始日以降の日付にしてください', 'error');
      form.querySelector('[name="workEndDate"]').focus();
      return;
    }
    const dup = load('cases').find((x) => x.caseNo === v.caseNo && x.id !== existing?.id);
    if (dup) {
      toast('同じ案件番号が既に存在します', 'error');
      return;
    }
    const rec = upsert('cases', { ...(existing || {}), ...v });
    if (!rec) return;
    toast(existing ? '案件を更新しました' : '案件を登録しました', 'success');
    dirty.reset();
    m.close();
    done();
  });
}

/** 案件フォームから物件をその場で追加 */
function quickAddProperty(onAdded) {
  const formId = `qp-form-${Date.now()}`;
  const m = openModal({
    title: '物件をかんたん登録',
    size: 'md',
    body: `
      <form id="${formId}" class="form" novalidate>
        <div class="form-grid">
          ${fieldHTML({ name: 'name', label: '物件名', required: true, placeholder: '例：グランハイツ渋谷', cls: 'span-2', attrs: 'autofocus' })}
          ${fieldHTML({ name: 'floor', label: '階数・号室', placeholder: '例：3F 302号室' })}
          ${fieldHTML({ name: 'type', label: '種別', type: 'select', options: optionsHTML(['マンション', 'アパート', '戸建', '店舗', '事務所', 'その他'], 'マンション') })}
          ${fieldHTML({ name: 'address', label: '住所', cls: 'span-2' })}
        </div>
        <p class="field-hint" style="margin-top:12px">詳細はマスタ管理画面で編集できます。</p>
      </form>`,
    footer: `
      <button type="button" class="btn btn-ghost" data-act="cancel">キャンセル</button>
      <button type="submit" class="btn btn-primary" form="${formId}">追加</button>`,
  });
  const form = m.$('form');
  m.el.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="cancel"]')) m.close();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!validateRequired(form)) return;
    const v = formValues(form);
    const rec = upsert('properties', { ...v, memo: '' });
    if (!rec) return;
    toast('物件を追加しました', 'success');
    m.close();
    onAdded(rec);
  });
}
