/**
 * pages/invoices.js - 元請請求書（Misoca スタイル）
 */
import { load, save, upsert, remove, loadSettings } from '../storage.js';
import {
  esc, yen, fmtDateSlash, todayISO, endOfNextMonth, nextNumber, debounce, matchesQuery, isOverdue,
} from '../utils/format.js';
import { summarize, ratePercent } from '../utils/tax.js';
import {
  openModal, confirmDialog, toast, createFab, bindStatusBadges, statusBadgeHTML, emptyStateHTML,
  formValues, optionsHTML, fieldHTML, validateRequired, trackDirty, datalistHTML,
} from '../utils/ui.js';
import { createLineEditor, itemsDatalistHTML, ITEM_DATALIST_ID } from '../utils/lineEditor.js';
import { invoiceHTML, showPreview, printDocument } from '../utils/pdf.js';

export const INVOICE_STATUSES = ['未送付', '送付済', '入金済', '未回収'];
const STATUS_CLASS = { 未送付: 'st-gray', 送付済: 'st-blue', 入金済: 'st-green', 未回収: 'st-red' };

const ui = { filter: 'all', q: '' };

function invoiceTotal(inv) {
  return summarize(inv.lineItems || []).total;
}

function isLate(inv) {
  return (inv.status === '送付済' || inv.status === '未回収' || inv.status === '未送付') && isOverdue(inv.dueDate);
}

export function totalsBoxHTML(sum) {
  const rows = sum.byRate.length ? sum.byRate : [{ rate: 0.1, excl: 0, tax: 0 }];
  return `
    ${rows.map((r) => `<div class="totals-row sub"><span>${ratePercent(r.rate)}対象 ${yen(r.excl)}</span><span>消費税 ${yen(r.tax)}</span></div>`).join('')}
    <div class="totals-row"><span>小計（税抜）</span><span>${yen(sum.subtotal)}</span></div>
    <div class="totals-row"><span>消費税</span><span>${yen(sum.tax)}</span></div>
    <div class="totals-row grand"><span>合計（税込）</span><span>${yen(sum.total)}</span></div>`;
}

/* ---------- 描画 ---------- */

export function render(container) {
  container.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div>
          <h1 class="page-title">元請請求書</h1>
          <p class="page-desc">元請会社への請求書を作成・管理します</p>
        </div>
        <button type="button" class="btn btn-primary desktop-only" data-act="new">＋ 新規請求書</button>
      </div>
      <div class="stats" id="inv-stats"></div>
      <div class="toolbar">
        <div class="search-box">
          <span class="search-icon" aria-hidden="true">🔍</span>
          <input type="search" class="input" id="inv-q" placeholder="請求先・件名・請求番号で検索" aria-label="請求書を検索" enterkeyhint="search">
        </div>
      </div>
      <div class="chips" id="inv-chips" role="tablist" aria-label="ステータスで絞り込み"></div>
      <div class="card-list" id="inv-list"></div>
    </div>`;

  const listEl = container.querySelector('#inv-list');
  const chipsEl = container.querySelector('#inv-chips');
  const statsEl = container.querySelector('#inv-stats');
  const qEl = container.querySelector('#inv-q');
  qEl.value = ui.q;
  const refresh = () => renderList(listEl, chipsEl, statsEl);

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
    const inv = id ? load('invoices').find((x) => x.id === id) : null;
    switch (btn.dataset.act) {
      case 'preview': if (inv) previewInvoice(inv); break;
      case 'print': if (inv) printDocument(invoiceHTML(inv, loadSettings()), `請求書_${inv.invoiceNo}_${inv.clientName}`); break;
      case 'edit': openEditor(id, refresh); break;
      case 'copy': duplicate(id, refresh); break;
      case 'delete': deleteInvoice(id, refresh); break;
      case 'empty-new': openEditor(null, refresh); break;
      case 'clear-filter': ui.filter = 'all'; ui.q = ''; qEl.value = ''; refresh(); break;
      default: break;
    }
  });
  bindStatusBadges(listEl, (id, dir) => stepStatus(id, dir, refresh));
  createFab(container, '新規請求書', () => openEditor(null, refresh));
  refresh();
}

function renderList(listEl, chipsEl, statsEl) {
  const all = load('invoices');
  const searched = all.filter((i) => matchesQuery(ui.q, i.invoiceNo, i.clientName, i.subject,
    ...(i.lineItems || []).map((l) => `${l.name} ${l.property}`)));

  // 集計
  const unpaid = searched.filter((i) => i.status !== '入金済');
  const paid = searched.filter((i) => i.status === '入金済');
  const late = searched.filter(isLate);
  const sumOf = (list) => list.reduce((s, i) => s + invoiceTotal(i), 0);
  statsEl.innerHTML = `
    <div class="stat"><div class="stat-label">請求総額</div><div class="stat-value c-primary">${yen(sumOf(searched))}</div></div>
    <div class="stat"><div class="stat-label">未入金</div><div class="stat-value">${yen(sumOf(unpaid))}</div></div>
    <div class="stat"><div class="stat-label">入金済</div><div class="stat-value c-success">${yen(sumOf(paid))}</div></div>
    <div class="stat"><div class="stat-label">期限超過</div><div class="stat-value ${late.length ? 'c-danger' : ''}">${late.length} 件</div></div>`;

  const counts = { all: searched.length };
  INVOICE_STATUSES.forEach((s) => { counts[s] = searched.filter((i) => i.status === s).length; });
  chipsEl.innerHTML = ['all', ...INVOICE_STATUSES].map((s) => `
    <button type="button" class="chip ${ui.filter === s ? 'active' : ''}" data-filter="${esc(s)}" role="tab" aria-selected="${ui.filter === s}">
      ${s === 'all' ? 'すべて' : esc(s)}<span class="chip-count">${counts[s]}</span>
    </button>`).join('');

  const filtered = searched
    .filter((i) => ui.filter === 'all' || i.status === ui.filter)
    .sort((a, b) => String(b.issueDate || '').localeCompare(String(a.issueDate || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  if (!all.length) {
    listEl.innerHTML = emptyStateHTML({
      icon: '📄', title: '請求書がまだありません',
      text: '元請会社への請求書を作成して、PDFで送付できます。',
      action: { label: '＋ 請求書を作成', act: 'empty-new' },
    });
    return;
  }
  if (!filtered.length) {
    listEl.innerHTML = emptyStateHTML({
      icon: '🔍', title: '該当する請求書がありません',
      text: '検索条件やステータスの絞り込みを変更してください。',
      action: { label: '条件をクリア', act: 'clear-filter' },
    });
    return;
  }

  listEl.innerHTML = filtered.map((i) => {
    const late = isLate(i);
    const lines = (i.lineItems || []).filter((l) => l.name);
    return `
      <article class="card ${late ? 'is-alert' : ''}" data-id="${esc(i.id)}">
        <div class="card-top">
          <span class="card-no">${esc(i.invoiceNo)}</span>
          ${statusBadgeHTML(i.id, i.status, STATUS_CLASS[i.status] || 'st-gray')}
        </div>
        <h3 class="card-title">${esc(i.clientName || '請求先未設定')} <span class="muted">御中</span></h3>
        <div class="card-sub">${esc(i.subject || (lines[0] ? lines[0].name + (lines.length > 1 ? ` ほか${lines.length - 1}件` : '') : '（件名なし）'))}</div>
        <div class="card-amount">${yen(invoiceTotal(i))}<small>税込</small></div>
        <dl class="card-dl">
          <div><dt>発行日</dt><dd>${esc(fmtDateSlash(i.issueDate) || '-')}</dd></div>
          <div><dt>支払期限</dt><dd>${esc(fmtDateSlash(i.dueDate) || '-')} ${late ? '<span class="tag tag-danger">期限超過</span>' : ''}</dd></div>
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

function stepStatus(id, dir, done) {
  const list = load('invoices');
  const inv = list.find((x) => x.id === id);
  if (!inv) return;
  const i = Math.max(0, INVOICE_STATUSES.indexOf(inv.status));
  inv.status = INVOICE_STATUSES[(i + dir + INVOICE_STATUSES.length) % INVOICE_STATUSES.length];
  inv.updatedAt = new Date().toISOString();
  if (!save('invoices', list)) return;
  done();
  toast(`${inv.invoiceNo}：${inv.status} に変更しました`, 'success', 1600);
}

async function deleteInvoice(id, done) {
  const inv = load('invoices').find((x) => x.id === id);
  if (!inv) return;
  const ok = await confirmDialog(`請求書「${inv.invoiceNo}」（${inv.clientName || '請求先未設定'}）を削除しますか？\nこの操作は取り消せません。`, {
    title: '請求書の削除', okText: '削除する', danger: true,
  });
  if (!ok) return;
  if (remove('invoices', id)) {
    toast('請求書を削除しました', 'success');
    done();
  }
}

function duplicate(id, done) {
  const list = load('invoices');
  const src = list.find((x) => x.id === id);
  if (!src) return;
  const s = loadSettings();
  const today = todayISO();
  const copy = {
    ...JSON.parse(JSON.stringify(src)),
    id: undefined,
    createdAt: undefined,
    updatedAt: undefined,
    invoiceNo: nextNumber(s.invoicePrefix, list.map((x) => x.invoiceNo), today),
    status: '未送付',
    issueDate: today,
    dueDate: endOfNextMonth(today),
  };
  delete copy.id;
  const rec = upsert('invoices', copy);
  if (rec) {
    toast(`${rec.invoiceNo} として複製しました`, 'success');
    done();
    openEditor(rec.id, done);
  }
}

function previewInvoice(inv) {
  showPreview({
    html: invoiceHTML(inv, loadSettings()),
    title: `請求書プレビュー（${inv.invoiceNo || '未保存'}）`,
    fileName: `請求書_${inv.invoiceNo || ''}_${inv.clientName || ''}`,
  });
}

/* ---------- 編集モーダル ---------- */

function newLine(taxType = 'tax_excl') {
  return { name: '', property: '', qty: 1, unit: '式', price: 0, taxType, taxRate: 0.1 };
}

function openEditor(id, done) {
  const list = load('invoices');
  const existing = id ? list.find((x) => x.id === id) : null;
  if (id && !existing) { toast('請求書が見つかりません', 'error'); return; }
  const s = loadSettings();
  const today = todayISO();
  const inv = existing ? JSON.parse(JSON.stringify(existing)) : {
    invoiceNo: nextNumber(s.invoicePrefix, list.map((x) => x.invoiceNo), today),
    status: '未送付',
    clientName: '',
    clientAddress: '',
    issueDate: today,
    dueDate: endOfNextMonth(today),
    subject: '',
    lineItems: [newLine()],
    bankName: s.bankName,
    bankBranch: s.bankBranch,
    bankType: s.bankType,
    bankNo: s.bankNo,
    bankHolder: s.bankHolder,
    notes: '',
  };
  let taxMode = (inv.lineItems || []).length && inv.lineItems.every((l) => l.taxType === 'tax_incl') ? 'tax_incl' : 'tax_excl';

  const contractors = load('contractors');
  const clientNames = [
    ...contractors.filter((c) => c.category === '元請').map((c) => c.name),
    ...list.map((x) => x.clientName),
    ...contractors.map((c) => c.name),
  ];
  const props = load('properties');
  const cases = load('cases');
  const propNames = [...props.map((p) => (p.floor ? `${p.name} ${p.floor}` : p.name))];
  const formId = `inv-form-${Date.now()}`;

  const m = openModal({
    title: existing ? `請求書を編集（${inv.invoiceNo}）` : '請求書の作成',
    size: 'xl',
    body: `
      ${datalistHTML(`${formId}-clients`, clientNames)}
      ${datalistHTML(`${formId}-props`, propNames)}
      ${itemsDatalistHTML()}
      <form id="${formId}" class="form" novalidate>
        <section class="form-section">
          <div class="form-section-head"><h3 class="form-section-title">請求先・基本情報</h3></div>
          <div class="form-grid">
            ${fieldHTML({ name: 'clientName', label: '請求先会社名', value: inv.clientName, required: true, list: `${formId}-clients`, placeholder: '例：株式会社〇〇不動産', attrs: 'autocomplete="off"' })}
            ${fieldHTML({ name: 'status', label: 'ステータス', type: 'select', options: optionsHTML(INVOICE_STATUSES, inv.status) })}
            ${fieldHTML({ name: 'clientAddress', label: '請求先住所', type: 'textarea', value: inv.clientAddress, placeholder: '〒000-0000 東京都…', cls: 'span-2' })}
            ${fieldHTML({ name: 'subject', label: '件名', value: inv.subject, placeholder: '例：11月分 原状回復工事代金', cls: 'span-2' })}
            ${fieldHTML({ name: 'invoiceNo', label: '請求番号', value: inv.invoiceNo, required: true })}
            ${fieldHTML({ name: 'issueDate', label: '発行日', type: 'date', value: inv.issueDate, required: true })}
            <div class="field span-2">
              <label class="field-label" for="${formId}-due">支払期限</label>
              <div class="field-inline">
                <input id="${formId}-due" type="date" name="dueDate" class="input" value="${esc(inv.dueDate)}">
                <button type="button" class="btn btn-outline" data-act="eom">末締め翌月末</button>
              </div>
            </div>
          </div>
        </section>

        <section class="form-section">
          <div class="form-section-head">
            <h3 class="form-section-title">明細</h3>
            <div class="seg" role="group" aria-label="単価の税区分">
              <button type="button" data-mode="tax_excl" class="${taxMode === 'tax_excl' ? 'active' : ''}">税抜</button>
              <button type="button" data-mode="tax_incl" class="${taxMode === 'tax_incl' ? 'active' : ''}">税込</button>
            </div>
          </div>
          ${cases.length ? `<div class="field-inline" style="margin-bottom:10px">
            <select class="input" data-role="case-pick" aria-label="案件から明細を追加">
              ${optionsHTML(cases, '', { placeholder: '案件の物件名を明細に追加…', label: (c) => `${c.caseNo} ${props.find((p) => p.id === c.propertyId)?.name || ''} ${c.tenantName || ''}` })}
            </select>
          </div>` : ''}
          <div data-role="lines"></div>
          <div class="totals-box" data-role="totals"></div>
        </section>

        <section class="form-section">
          <div class="form-section-head">
            <h3 class="form-section-title">振込先</h3>
            <button type="button" class="btn btn-outline btn-sm" data-act="bank-from-settings">設定から読み込む</button>
          </div>
          <div class="form-grid">
            ${fieldHTML({ name: 'bankName', label: '銀行名', value: inv.bankName, placeholder: '例：〇〇銀行' })}
            ${fieldHTML({ name: 'bankBranch', label: '支店名', value: inv.bankBranch, placeholder: '例：渋谷支店' })}
            ${fieldHTML({ name: 'bankType', label: '口座種別', type: 'select', options: optionsHTML(['普通', '当座', '貯蓄'], inv.bankType || '普通') })}
            ${fieldHTML({ name: 'bankNo', label: '口座番号', value: inv.bankNo, attrs: 'inputmode="numeric"' })}
            ${fieldHTML({ name: 'bankHolder', label: '口座名義', value: inv.bankHolder, placeholder: '例：ｸﾞﾗﾄﾞﾘ(ﾄﾞ', cls: 'span-2' })}
          </div>
        </section>

        <section class="form-section">
          <div class="form-section-head"><h3 class="form-section-title">備考</h3></div>
          ${fieldHTML({ name: 'notes', label: '備考（請求書に印字されます）', type: 'textarea', value: inv.notes, placeholder: '例：お振込手数料は貴社にてご負担ください。' })}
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

  const updateTotals = (items) => { totalsEl.innerHTML = totalsBoxHTML(summarize(items)); };
  const editor = createLineEditor(m.$('[data-role="lines"]'), {
    columns: [
      { key: 'name', label: '品名', width: '2.2fr', list: ITEM_DATALIST_ID, itemMaster: true, cls: 'm-full', placeholder: '例：クロス張替' },
      { key: 'property', label: '物件名', width: '1.5fr', list: `${formId}-props`, cls: 'm-full', placeholder: '物件名（任意）' },
      { key: 'qty', label: '数量', type: 'number', width: '72px', cls: 'm-third' },
      { key: 'unit', label: '単位', width: '64px', cls: 'm-third', placeholder: '式' },
      { key: 'taxRate', label: '税率', type: 'select', numeric: true, width: '92px', cls: 'm-third', options: [{ value: 0.1, label: '10%' }, { value: 0.08, label: '8%(軽)' }] },
      { key: 'price', label: '単価', type: 'number', width: '112px', cls: 'm-full' },
    ],
    items: inv.lineItems,
    newItem: () => newLine(taxMode),
    onChange: updateTotals,
    amountLabel: '金額',
  });
  updateTotals(editor.getItems());

  // 請求先選択時：過去の請求書から住所を補完
  form.querySelector('[name="clientName"]').addEventListener('change', (e) => {
    const addrEl = form.querySelector('[name="clientAddress"]');
    if (addrEl.value.trim()) return;
    const prev = load('invoices').find((x) => x.clientName === e.target.value.trim() && x.clientAddress);
    if (prev) addrEl.value = prev.clientAddress;
  });

  // 案件から物件名付きの明細を追加
  m.$('[data-role="case-pick"]')?.addEventListener('change', (e) => {
    const c = cases.find((x) => x.id === e.target.value);
    e.target.value = '';
    if (!c) return;
    const p = props.find((x) => x.id === c.propertyId);
    const propName = p ? (p.floor ? `${p.name} ${p.floor}` : p.name) : '';
    const items = editor.getItems().filter((l) => String(l.name || '').trim() || Number(l.price));
    items.push({ ...newLine(taxMode), name: '原状回復工事', property: propName });
    editor.setItems(items);
    dirty.markDirty();
    toast('明細を追加しました。単価を入力してください', 'info');
  });

  const collect = () => {
    const v = formValues(form);
    return {
      ...(existing || {}),
      ...inv,
      ...v,
      lineItems: editor.getFilledItems().map((l) => ({
        name: String(l.name || '').trim(),
        property: String(l.property || '').trim(),
        qty: Number(l.qty) || 0,
        unit: String(l.unit || '').trim(),
        price: Number(l.price) || 0,
        taxType: taxMode,
        taxRate: Number(l.taxRate) === 0.08 ? 0.08 : 0.1,
      })),
    };
  };

  m.el.addEventListener('click', async (e) => {
    const modeBtn = e.target.closest('[data-mode]');
    if (modeBtn) {
      const next = modeBtn.dataset.mode;
      if (next === taxMode) return;
      if (next === 'tax_incl') {
        const ok = await confirmDialog('単価を「税込」として扱います。\n入力済みの単価は税込金額として再計算されます。よろしいですか？', {
          title: '税込に切り替え', okText: '税込にする',
        });
        if (!ok) return;
      }
      taxMode = next;
      m.$$('[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === taxMode));
      editor.updateAll({ taxType: taxMode });
      dirty.markDirty();
      toast(`単価を${taxMode === 'tax_incl' ? '税込' : '税抜'}で計算します`, 'info', 1600);
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    switch (b.dataset.act) {
      case 'cancel': m.requestClose(); break;
      case 'eom': {
        const issue = form.querySelector('[name="issueDate"]').value || todayISO();
        form.querySelector('[name="dueDate"]').value = endOfNextMonth(issue);
        dirty.markDirty();
        toast('支払期限を翌月末に設定しました', 'info', 1400);
        break;
      }
      case 'bank-from-settings': {
        const st = loadSettings();
        if (!st.bankName && !st.bankNo) { toast('設定画面で振込先が未登録です', 'warning'); break; }
        ['bankName', 'bankBranch', 'bankType', 'bankNo', 'bankHolder'].forEach((k) => {
          form.querySelector(`[name="${k}"]`).value = st[k] || '';
        });
        dirty.markDirty();
        toast('振込先を読み込みました', 'success', 1400);
        break;
      }
      case 'preview': previewInvoice(collect()); break;
      default: break;
    }
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!validateRequired(form)) return;
    const rec = collect();
    if (!rec.lineItems.length) {
      toast('明細を1行以上入力してください', 'error');
      return;
    }
    if (rec.dueDate && rec.issueDate && rec.dueDate < rec.issueDate) {
      toast('支払期限が発行日より前になっています', 'error');
      return;
    }
    if (load('invoices').some((x) => x.invoiceNo === rec.invoiceNo && x.id !== existing?.id)) {
      toast('同じ請求番号が既に存在します', 'error');
      return;
    }
    const saved = upsert('invoices', rec);
    if (!saved) return;
    toast(existing ? '請求書を更新しました' : '請求書を作成しました', 'success');
    dirty.reset();
    m.close();
    done();
  });
}
