/**
 * pages/documents.js - 精算書・見積書・発注書
 * URL: #documents?type=settlement|estimate|order&caseId=xxx&new=1
 */
import { load, upsert, remove, loadSettings } from '../storage.js';
import { esc, yen, fmtDateSlash, todayISO, addDays, nextNumber, debounce, matchesQuery } from '../utils/format.js';
import { summarize } from '../utils/tax.js';
import {
  openModal, confirmDialog, toast, createFab, emptyStateHTML, formValues, optionsHTML,
  fieldHTML, validateRequired, trackDirty, datalistHTML,
} from '../utils/ui.js';
import { createLineEditor, itemsDatalistHTML, ITEM_DATALIST_ID } from '../utils/lineEditor.js';
import { settlementHTML, estimateHTML, orderHTML, showPreview, printDocument } from '../utils/pdf.js';
import { totalsBoxHTML } from './invoices.js';

const TYPES = {
  settlement: { label: '精算書', icon: '📑', key: 'settlements', prefixKey: 'settlementPrefix', defPrefix: 'STL' },
  estimate: { label: '見積書', icon: '📝', key: 'estimates', prefixKey: 'estimatePrefix', defPrefix: 'EST' },
  order: { label: '発注書', icon: '🧾', key: 'orders', prefixKey: 'orderPrefix', defPrefix: 'PO' },
};

const ui = { q: '' };

/* ---------- ヘルパー ---------- */

function caseLabel(c, props) {
  const p = props.find((x) => x.id === c.propertyId);
  return [c.caseNo, p?.name, c.tenantName ? `${c.tenantName}様` : ''].filter(Boolean).join(' / ');
}

function propertyNameOfCase(c, props) {
  const p = props.find((x) => x.id === c?.propertyId);
  if (!p) return '';
  return p.floor ? `${p.name} ${p.floor}` : p.name;
}

function docTotal(type, doc) {
  const lines = type === 'order'
    ? (doc.lineItems || []).map((l) => ({ ...l, taxType: 'tax_excl', taxRate: 0.1 }))
    : (doc.lineItems || []);
  return summarize(lines).total;
}

function docHTML(type, doc) {
  const s = loadSettings();
  if (type === 'settlement') return settlementHTML(doc, s);
  if (type === 'estimate') return estimateHTML(doc, s);
  const contractor = load('contractors').find((c) => c.id === doc.contractorId);
  const cs = load('cases').find((c) => c.id === doc.caseId);
  const p = cs ? load('properties').find((x) => x.id === cs.propertyId) : null;
  return orderHTML(doc, s, {
    contractor,
    site: p ? { name: p.floor ? `${p.name} ${p.floor}` : p.name, address: p.address } : null,
    caseNo: cs?.caseNo,
  });
}

function fileNameOf(type, doc) {
  const t = TYPES[type].label;
  if (type === 'order') {
    const c = load('contractors').find((x) => x.id === doc.contractorId);
    return `${t}_${doc.no || ''}_${c?.name || ''}`;
  }
  if (type === 'settlement') return `${t}_${doc.no || ''}_${doc.tenantName || ''}`;
  return `${t}_${doc.no || ''}_${doc.clientName || ''}`;
}

function preview(type, doc) {
  showPreview({ html: docHTML(type, doc), title: `${TYPES[type].label}プレビュー（${doc.no || '未保存'}）`, fileName: fileNameOf(type, doc) });
}

/* ---------- 描画 ---------- */

export function render(container, params) {
  const type = TYPES[params.get('type')] ? params.get('type') : 'settlement';
  const caseId = params.get('caseId') || '';
  const T = TYPES[type];
  const cases = load('cases');
  const filterCase = caseId ? cases.find((c) => c.id === caseId) : null;

  const tabHref = (t) => `#documents?type=${t}${caseId ? `&caseId=${encodeURIComponent(caseId)}` : ''}`;
  const counts = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => {
    const list = load(v.key);
    return [k, caseId ? list.filter((d) => d.caseId === caseId).length : list.length];
  }));

  container.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div>
          <h1 class="page-title">書類</h1>
          <p class="page-desc">精算書・見積書・発注書の作成と印刷</p>
        </div>
        <button type="button" class="btn btn-primary desktop-only" data-act="new">＋ 新規${T.label}</button>
      </div>
      <nav class="tabs" role="tablist" aria-label="書類の種類">
        ${Object.entries(TYPES).map(([k, v]) => `
          <a href="${tabHref(k)}" class="tab ${k === type ? 'active' : ''}" role="tab" aria-selected="${k === type}">
            <span aria-hidden="true">${v.icon}</span>${v.label}<span class="tab-count">${counts[k]}</span>
          </a>`).join('')}
      </nav>
      ${caseId ? `
        <div class="filter-banner">
          <span>🔗 案件 ${esc(filterCase ? filterCase.caseNo : '（削除済み）')} の書類を表示中</span>
          <a class="btn btn-ghost btn-sm" href="#documents?type=${type}" aria-label="絞り込みを解除">✕ 解除</a>
        </div>` : ''}
      <div class="toolbar">
        <div class="search-box">
          <span class="search-icon" aria-hidden="true">🔍</span>
          <input type="search" class="input" id="doc-q" placeholder="番号・物件名・宛先で検索" aria-label="書類を検索" enterkeyhint="search">
        </div>
      </div>
      <div class="card-list" id="doc-list"></div>
    </div>`;

  const listEl = container.querySelector('#doc-list');
  const qEl = container.querySelector('#doc-q');
  qEl.value = ui.q;
  const refresh = () => renderList(listEl, type, caseId);
  qEl.addEventListener('input', debounce(() => { ui.q = qEl.value; refresh(); }, 150));

  container.querySelector('.page-head').addEventListener('click', (e) => {
    if (e.target.closest('[data-act="new"]')) openEditor(type, null, refresh, { caseId });
  });
  listEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.closest('[data-id]')?.dataset.id;
    const doc = id ? load(T.key).find((x) => x.id === id) : null;
    switch (btn.dataset.act) {
      case 'preview': if (doc) preview(type, doc); break;
      case 'print': if (doc) printDocument(docHTML(type, doc), fileNameOf(type, doc)); break;
      case 'edit': openEditor(type, id, refresh); break;
      case 'copy': duplicate(type, id, refresh); break;
      case 'delete': deleteDoc(type, id, refresh); break;
      case 'empty-new': openEditor(type, null, refresh, { caseId }); break;
      case 'clear-filter': ui.q = ''; qEl.value = ''; refresh(); break;
      default: break;
    }
  });
  createFab(container, `新規${T.label}`, () => openEditor(type, null, refresh, { caseId }));
  refresh();

  if (params.get('new') === '1') {
    history.replaceState(null, '', tabHref(type));
    openEditor(type, null, refresh, { caseId });
  }
}

function renderList(listEl, type, caseId) {
  const T = TYPES[type];
  const all = load(T.key);
  const cases = load('cases');
  const props = load('properties');
  const contractors = load('contractors');
  const scoped = caseId ? all.filter((d) => d.caseId === caseId) : all;
  const filtered = scoped
    .filter((d) => {
      const cs = cases.find((c) => c.id === d.caseId);
      const ct = contractors.find((c) => c.id === d.contractorId);
      return matchesQuery(ui.q, d.no, d.propertyName, d.tenantName, d.clientName, d.subject, ct?.name, cs?.caseNo,
        ...(d.lineItems || []).map((l) => l.name));
    })
    .sort((a, b) => String(b.issueDate || '').localeCompare(String(a.issueDate || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  if (!scoped.length) {
    listEl.innerHTML = emptyStateHTML({
      icon: T.icon,
      title: `${T.label}がまだありません`,
      text: caseId ? 'この案件に紐付く書類を作成しましょう。' : '右下の「＋」ボタンから作成できます。',
      action: { label: `＋ ${T.label}を作成`, act: 'empty-new' },
    });
    return;
  }
  if (!filtered.length) {
    listEl.innerHTML = emptyStateHTML({ icon: '🔍', title: '該当する書類がありません', action: { label: '検索をクリア', act: 'clear-filter' } });
    return;
  }

  listEl.innerHTML = filtered.map((d) => {
    const cs = cases.find((c) => c.id === d.caseId);
    let title; let sub;
    if (type === 'settlement') {
      title = d.propertyName || '物件未設定';
      sub = d.tenantName ? `👤 ${esc(d.tenantName)} 様` : '<span class="muted">入居者未設定</span>';
    } else if (type === 'estimate') {
      title = d.subject || d.propertyName || '件名なし';
      sub = d.clientName ? `🏢 ${esc(d.clientName)} 御中` : '<span class="muted">宛先未設定</span>';
    } else {
      const ct = contractors.find((c) => c.id === d.contractorId);
      title = ct?.name ? `${ct.name} 御中` : '業者未設定';
      sub = cs ? `🏠 ${esc(propertyNameOfCase(cs, props) || '物件未設定')}` : '<span class="muted">案件未紐付け</span>';
    }
    const dateLabel = type === 'order' ? '納期' : type === 'estimate' ? '有効期限' : '品目数';
    const dateValue = type === 'order' ? fmtDateSlash(d.dueDate) : type === 'estimate' ? fmtDateSlash(d.validUntil) : `${(d.lineItems || []).length} 件`;
    return `
      <article class="card" data-id="${esc(d.id)}">
        <div class="card-top">
          <span class="card-no">${esc(d.no)}</span>
          ${cs ? `<a class="tag tag-muted" href="#cases?id=${encodeURIComponent(cs.id)}" title="案件を開く">🔗 ${esc(cs.caseNo)}</a>` : ''}
        </div>
        <h3 class="card-title">${esc(title)}</h3>
        <div class="card-sub">${sub}</div>
        <div class="card-amount">${yen(docTotal(type, d))}<small>税込</small></div>
        <dl class="card-dl">
          <div><dt>発行日</dt><dd>${esc(fmtDateSlash(d.issueDate) || '-')}</dd></div>
          <div><dt>${dateLabel}</dt><dd>${esc(dateValue || '-')}</dd></div>
        </dl>
        <div class="card-actions">
          <button type="button" class="btn btn-ghost" data-act="preview">👁 プレビュー</button>
          <button type="button" class="btn btn-ghost" data-act="edit">✏️ 編集</button>
          <button type="button" class="btn btn-ghost btn-icon-only" data-act="print" aria-label="印刷・PDF" title="印刷・PDF">🖨</button>
          <button type="button" class="btn btn-ghost btn-icon-only" data-act="copy" aria-label="複製" title="複製">⧉</button>
          <button type="button" class="btn btn-ghost btn-text-danger btn-icon-only" data-act="delete" aria-label="削除" title="削除">🗑</button>
        </div>
      </article>`;
  }).join('');
}

/* ---------- 操作 ---------- */

async function deleteDoc(type, id, done) {
  const T = TYPES[type];
  const d = load(T.key).find((x) => x.id === id);
  if (!d) return;
  const ok = await confirmDialog(`${T.label}「${d.no}」を削除しますか？\nこの操作は取り消せません。`, {
    title: `${T.label}の削除`, okText: '削除する', danger: true,
  });
  if (!ok) return;
  if (remove(T.key, id)) {
    toast(`${T.label}を削除しました`, 'success');
    done();
  }
}

function duplicate(type, id, done) {
  const T = TYPES[type];
  const list = load(T.key);
  const src = list.find((x) => x.id === id);
  if (!src) return;
  const s = loadSettings();
  const today = todayISO();
  const copy = JSON.parse(JSON.stringify(src));
  delete copy.id;
  delete copy.createdAt;
  delete copy.updatedAt;
  copy.no = nextNumber(s[T.prefixKey] || T.defPrefix, list.map((x) => x.no), today);
  copy.issueDate = today;
  if (type === 'estimate') copy.validUntil = addDays(today, 30);
  const rec = upsert(T.key, copy);
  if (rec) {
    toast(`${rec.no} として複製しました`, 'success');
    done();
    openEditor(type, rec.id, done);
  }
}

/* ---------- 編集モーダル ---------- */

function newLine(type) {
  if (type === 'order') return { name: '', qty: 1, unit: '式', price: 0, memo: '' };
  return { name: '', qty: 1, unit: '式', price: 0, taxType: 'tax_excl', memo: '' };
}

function lineColumns(type) {
  const base = [
    { key: 'name', label: '品名', width: '2fr', list: ITEM_DATALIST_ID, itemMaster: true, cls: 'm-full', placeholder: '例：ハウスクリーニング' },
    { key: 'qty', label: '数量', type: 'number', width: '72px', cls: 'm-third' },
    { key: 'unit', label: '単位', width: '64px', cls: 'm-third', placeholder: '式' },
  ];
  if (type !== 'order') {
    base.push({ key: 'taxType', label: '税区分', type: 'select', width: '88px', cls: 'm-third', options: [{ value: 'tax_excl', label: '税抜' }, { value: 'tax_incl', label: '税込' }] });
  }
  base.push({ key: 'price', label: type === 'order' ? '単価(税抜)' : '単価', type: 'number', width: '112px', cls: type === 'order' ? 'm-third' : 'm-full' });
  base.push({ key: 'memo', label: '備考', width: '1.3fr', cls: 'm-full', placeholder: '負担割合・箇所など' });
  return base;
}

function openEditor(type, id, done, opts = {}) {
  const T = TYPES[type];
  const list = load(T.key);
  const existing = id ? list.find((x) => x.id === id) : null;
  if (id && !existing) { toast('書類が見つかりません', 'error'); return; }
  const s = loadSettings();
  const today = todayISO();
  const cases = load('cases');
  const props = load('properties');
  const contractors = load('contractors');

  const initCase = cases.find((c) => c.id === (existing ? existing.caseId : opts.caseId));
  const doc = existing ? JSON.parse(JSON.stringify(existing)) : {
    caseId: initCase?.id || '',
    no: nextNumber(s[T.prefixKey] || T.defPrefix, list.map((x) => x.no), today),
    issueDate: today,
    lineItems: [newLine(type)],
    notes: '',
    ...(type === 'settlement' ? { propertyName: propertyNameOfCase(initCase, props), tenantName: initCase?.tenantName || '' } : {}),
    ...(type === 'estimate' ? {
      clientName: contractors.find((c) => c.id === initCase?.primeContractorId)?.name || '',
      subject: '', propertyName: propertyNameOfCase(initCase, props), validUntil: addDays(today, 30),
    } : {}),
    ...(type === 'order' ? { contractorId: '', dueDate: initCase?.workEndDate || '' } : {}),
  };

  const formId = `doc-form-${Date.now()}`;
  const caseOptions = optionsHTML(cases, doc.caseId, { placeholder: '（案件に紐付けない）', label: (c) => caseLabel(c, props) });
  const propNames = props.map((p) => (p.floor ? `${p.name} ${p.floor}` : p.name));

  let headFields = '';
  if (type === 'settlement') {
    headFields = `
      ${fieldHTML({ name: 'no', label: '精算書番号', value: doc.no, required: true })}
      ${fieldHTML({ name: 'issueDate', label: '発行日', type: 'date', value: doc.issueDate, required: true })}
      ${fieldHTML({ name: 'propertyName', label: '物件名', value: doc.propertyName, list: `${formId}-props`, required: true, attrs: 'autocomplete="off"' })}
      ${fieldHTML({ name: 'tenantName', label: '入居者名（宛名）', value: doc.tenantName, placeholder: '例：山田 太郎' })}`;
  } else if (type === 'estimate') {
    headFields = `
      ${fieldHTML({ name: 'no', label: '見積番号', value: doc.no, required: true })}
      ${fieldHTML({ name: 'issueDate', label: '見積日', type: 'date', value: doc.issueDate, required: true })}
      ${fieldHTML({ name: 'clientName', label: '宛先', value: doc.clientName, list: `${formId}-clients`, required: true, placeholder: '例：株式会社〇〇不動産', attrs: 'autocomplete="off"' })}
      ${fieldHTML({ name: 'validUntil', label: '有効期限', type: 'date', value: doc.validUntil })}
      ${fieldHTML({ name: 'subject', label: '件名', value: doc.subject, placeholder: '例：302号室 原状回復工事', cls: 'span-2' })}
      ${fieldHTML({ name: 'propertyName', label: '物件名', value: doc.propertyName, list: `${formId}-props`, cls: 'span-2', attrs: 'autocomplete="off"' })}`;
  } else {
    headFields = `
      ${fieldHTML({ name: 'no', label: '発注番号', value: doc.no, required: true })}
      ${fieldHTML({ name: 'contractorId', label: '発注先業者', type: 'select', required: true, options: optionsHTML(contractors, doc.contractorId, { placeholder: contractors.length ? '業者を選択してください' : '業者マスタが未登録です', label: (c) => (c.category ? `${c.name}（${c.category}）` : c.name) }) })}
      ${fieldHTML({ name: 'issueDate', label: '発注日', type: 'date', value: doc.issueDate, required: true })}
      ${fieldHTML({ name: 'dueDate', label: '納期', type: 'date', value: doc.dueDate })}`;
  }

  const m = openModal({
    title: existing ? `${T.label}を編集（${doc.no}）` : `${T.label}の作成`,
    size: 'xl',
    body: `
      ${datalistHTML(`${formId}-props`, propNames)}
      ${datalistHTML(`${formId}-clients`, [...contractors.filter((c) => c.category === '元請').map((c) => c.name), ...contractors.map((c) => c.name)])}
      ${itemsDatalistHTML()}
      <form id="${formId}" class="form" novalidate>
        <section class="form-section">
          <div class="form-section-head"><h3 class="form-section-title">基本情報</h3></div>
          <div class="form-grid">
            ${fieldHTML({ name: 'caseId', label: '紐付ける案件', type: 'select', options: caseOptions, cls: 'span-2' })}
            ${headFields}
          </div>
        </section>
        <section class="form-section">
          <div class="form-section-head">
            <h3 class="form-section-title">明細</h3>
            ${type === 'order' ? '<span class="muted">単価は税抜（消費税10%）で計算します</span>' : ''}
          </div>
          <div data-role="lines"></div>
          <div class="totals-box" data-role="totals"></div>
        </section>
        <section class="form-section">
          <div class="form-section-head"><h3 class="form-section-title">備考</h3></div>
          ${fieldHTML({ name: 'notes', label: '備考（書類に印字されます）', type: 'textarea', value: doc.notes, placeholder: type === 'order' ? '例：作業完了後、写真を送付してください。' : '例：敷金より相殺いたします。' })}
        </section>
      </form>`,
    footer: `
      <button type="button" class="btn btn-ghost" data-act="cancel">キャンセル</button>
      <span class="footer-spacer"></span>
      <button type="button" class="btn btn-outline" data-act="preview">👁 プレビュー</button>
      <button type="submit" class="btn btn-primary" form="${formId}">保存</button>`,
  });
  const form = m.$('form');
  const totalsEl = m.$('[data-role="totals"]');
  const dirty = trackDirty(m);

  const normalizeForTotals = (items) => (type === 'order' ? items.map((l) => ({ ...l, taxType: 'tax_excl', taxRate: 0.1 })) : items);
  const updateTotals = (items) => { totalsEl.innerHTML = totalsBoxHTML(summarize(normalizeForTotals(items))); };
  const editor = createLineEditor(m.$('[data-role="lines"]'), {
    columns: lineColumns(type),
    items: doc.lineItems,
    newItem: () => newLine(type),
    onChange: updateTotals,
  });
  updateTotals(editor.getItems());

  // 案件選択時に物件名・入居者名などを自動入力
  form.querySelector('[name="caseId"]').addEventListener('change', (e) => {
    const c = cases.find((x) => x.id === e.target.value);
    if (!c) return;
    const setIf = (name, value) => {
      const el = form.querySelector(`[name="${name}"]`);
      if (el && value) el.value = value;
    };
    setIf('propertyName', propertyNameOfCase(c, props));
    if (type === 'settlement') setIf('tenantName', c.tenantName);
    if (type === 'estimate') setIf('clientName', contractors.find((x) => x.id === c.primeContractorId)?.name);
    if (type === 'order') {
      const due = form.querySelector('[name="dueDate"]');
      if (due && !due.value && c.workEndDate) due.value = c.workEndDate;
    }
  });

  const collect = () => {
    const v = formValues(form);
    const lineItems = editor.getFilledItems().map((l) => {
      const base = {
        name: String(l.name || '').trim(),
        qty: Number(l.qty) || 0,
        unit: String(l.unit || '').trim(),
        price: Number(l.price) || 0,
        memo: String(l.memo || '').trim(),
      };
      if (type !== 'order') base.taxType = l.taxType === 'tax_incl' ? 'tax_incl' : 'tax_excl';
      return base;
    });
    return { ...doc, ...v, lineItems };
  };

  m.el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'cancel') m.requestClose();
    if (b.dataset.act === 'preview') preview(type, collect());
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!validateRequired(form)) return;
    const rec = collect();
    if (!rec.lineItems.length) {
      toast('明細を1行以上入力してください', 'error');
      return;
    }
    if (load(T.key).some((x) => x.no === rec.no && x.id !== existing?.id)) {
      toast(`同じ${T.label}番号が既に存在します`, 'error');
      return;
    }
    const saved = upsert(T.key, rec);
    if (!saved) return;
    toast(existing ? `${T.label}を更新しました` : `${T.label}を作成しました`, 'success');
    dirty.reset();
    m.close();
    done();
  });
}
