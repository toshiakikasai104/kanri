/**
 * utils/pdf.js - 帳票HTML生成・プレビュー・印刷（window.print を使用）
 * 印刷ダイアログで「PDFに保存」を選ぶと A4 縦の PDF になる。
 */
import { esc, nl2br, yen, num, fmtQty, fmtDate } from './format.js';
import { summarize, lineAmount, ratePercent, TAX_TYPE_LABEL } from './tax.js';
import { openModal } from './ui.js';

const MIN_ROWS = 10;

/* ---------- 共通パーツ ---------- */

function companyBlockHTML(s) {
  return `
    <div class="doc-company">
      ${s.logoBase64 ? `<img class="doc-logo" src="${s.logoBase64}" alt="">` : ''}
      <div class="doc-company-name">${esc(s.companyName || '')}</div>
      ${s.companyAddress ? `<div>${nl2br(s.companyAddress)}</div>` : ''}
      ${s.companyTel ? `<div>TEL：${esc(s.companyTel)}</div>` : ''}
      ${s.companyEmail ? `<div>${esc(s.companyEmail)}</div>` : ''}
      ${s.registrationNo ? `<div>登録番号：${esc(s.registrationNo)}</div>` : ''}
    </div>`;
}

function padRows(count, cols) {
  let h = '';
  for (let i = count; i < MIN_ROWS; i++) h += `<tr class="doc-empty-row">${'<td>&nbsp;</td>'.repeat(cols)}</tr>`;
  return h;
}

function taxBreakHTML(sum) {
  const rows = sum.byRate.length ? sum.byRate : [{ rate: 0.1, excl: 0, tax: 0 }];
  return `
    <table class="doc-taxbreak">
      <thead><tr><th>税率区分</th><th>対象金額(税抜)</th><th>消費税</th></tr></thead>
      <tbody>${rows
        .map((r) => `<tr><td>${ratePercent(r.rate)}対象${r.rate === 0.08 ? '※' : ''}</td><td class="num">${yen(r.excl)}</td><td class="num">${yen(r.tax)}</td></tr>`)
        .join('')}</tbody>
    </table>`;
}

function totalsHTML(sum) {
  return `
    <table class="doc-totals">
      <tr><th>小計(税抜)</th><td>${yen(sum.subtotal)}</td></tr>
      <tr><th>消費税</th><td>${yen(sum.tax)}</td></tr>
      <tr class="doc-grand"><th>合計</th><td>${yen(sum.total)}</td></tr>
    </table>`;
}

/**
 * 帳票の外枠（Misoca スタイル）
 */
function docShell(o, s) {
  return `
  <div class="doc-page">
    <div class="doc-band"><h1>${o.title}</h1></div>
    <div class="doc-head">
      <div class="doc-to">
        <div class="doc-recipient">${esc(o.recipient || '　')}<span class="doc-honor">${esc(o.honor || '')}</span></div>
        ${o.recipientSub ? `<div class="doc-recipient-sub">${o.recipientSub}</div>` : ''}
        ${o.subject ? `<div class="doc-subject"><span class="doc-subject-label">件名</span><span>${esc(o.subject)}</span></div>` : ''}
        <p class="doc-lead">${esc(o.lead)}</p>
      </div>
      <div class="doc-from">
        <table class="doc-kv">${o.meta
          .filter(([, v]) => v)
          .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`)
          .join('')}</table>
        ${companyBlockHTML(s)}
      </div>
    </div>
    <div class="doc-amount">
      <div class="doc-amount-label">${esc(o.amountLabel)}</div>
      <div class="doc-amount-value">${yen(o.sum.total)}<small>（税込）</small></div>
    </div>
    ${o.amountSide ? `<div class="doc-amount-side">${o.amountSide}</div>` : ''}
    <table class="doc-items">
      <thead><tr>${o.head.map((h) => `<th class="${h.cls || ''}" style="${h.w ? `width:${h.w}` : ''}">${esc(h.label)}</th>`).join('')}</tr></thead>
      <tbody>${o.rows}${padRows(o.rowCount, o.head.length)}</tbody>
    </table>
    <div class="doc-bottom">
      <div class="doc-bottom-left">
        ${taxBreakHTML(o.sum)}
        ${o.sum.byRate.some((r) => r.rate === 0.08) ? '<p class="doc-footnote">※は軽減税率対象</p>' : ''}
      </div>
      <div class="doc-bottom-right">${totalsHTML(o.sum)}</div>
    </div>
    ${o.after || ''}
    ${o.notes ? `<div class="doc-notes"><div class="doc-notes-label">備考</div><div class="doc-notes-body">${nl2br(o.notes)}</div></div>` : ''}
  </div>`;
}

function filled(lines) {
  return (lines || []).filter((l) => String(l.name || '').trim() || lineAmount(l) !== 0);
}

/* ---------- 請求書 ---------- */

export function invoiceHTML(inv, s) {
  const lines = filled(inv.lineItems);
  const incl = lines.length > 0 && lines.every((l) => l.taxType === 'tax_incl');
  const t = incl ? '税込' : '税抜';
  const sum = summarize(lines);
  const rows = lines.map((l) => `
    <tr>
      <td>${esc(l.name)}${l.property ? `<div class="doc-sub">${esc(l.property)}</div>` : ''}</td>
      <td class="num">${fmtQty(l.qty)}</td>
      <td class="ctr">${esc(l.unit)}</td>
      <td class="num">${num(l.price)}</td>
      <td class="ctr">${ratePercent(l.taxRate ?? 0.1)}${Number(l.taxRate) === 0.08 ? '※' : ''}</td>
      <td class="num">${num(lineAmount(l))}</td>
    </tr>`).join('');
  const hasBank = inv.bankName || inv.bankNo;
  const bank = hasBank ? `
    <table class="doc-bank">
      <thead><tr><th colspan="2">お振込先</th></tr></thead>
      <tbody>
        <tr><th>金融機関</th><td>${esc(inv.bankName)}　${esc(inv.bankBranch)}</td></tr>
        <tr><th>口座</th><td>${esc(inv.bankType)}　${esc(inv.bankNo)}</td></tr>
        <tr><th>口座名義</th><td>${esc(inv.bankHolder)}</td></tr>
      </tbody>
    </table>
    <p class="doc-footnote">恐れ入りますが、振込手数料は貴社にてご負担ください。</p>` : '';
  return docShell({
    title: '請 求 書',
    recipient: inv.clientName,
    honor: '御中',
    recipientSub: inv.clientAddress ? nl2br(inv.clientAddress) : '',
    subject: inv.subject,
    lead: '下記の通りご請求申し上げます。',
    meta: [['請求日', fmtDate(inv.issueDate)], ['請求番号', inv.invoiceNo]],
    amountLabel: 'ご請求金額',
    amountSide: inv.dueDate ? `お支払期限：<b>${esc(fmtDate(inv.dueDate))}</b>` : '',
    head: [
      { label: '品名' },
      { label: '数量', cls: 'num', w: '11%' },
      { label: '単位', cls: 'ctr', w: '8%' },
      { label: `単価(${t})`, cls: 'num', w: '14%' },
      { label: '税率', cls: 'ctr', w: '8%' },
      { label: `金額(${t})`, cls: 'num', w: '15%' },
    ],
    rows,
    rowCount: lines.length,
    sum,
    after: bank,
    notes: inv.notes,
  }, s);
}

/* ---------- 精算書 ---------- */

function taxTypeLinesRows(lines) {
  return lines.map((l) => `
    <tr>
      <td>${esc(l.name)}</td>
      <td class="num">${fmtQty(l.qty)}</td>
      <td class="ctr">${esc(l.unit)}</td>
      <td class="num">${num(l.price)}</td>
      <td class="ctr">${TAX_TYPE_LABEL[l.taxType] || '税抜'}</td>
      <td class="num">${num(lineAmount(l))}</td>
      <td class="doc-memo">${esc(l.memo || '')}</td>
    </tr>`).join('');
}

const TAXTYPE_HEAD = [
  { label: '品名' },
  { label: '数量', cls: 'num', w: '9%' },
  { label: '単位', cls: 'ctr', w: '7%' },
  { label: '単価', cls: 'num', w: '12%' },
  { label: '税区分', cls: 'ctr', w: '8%' },
  { label: '金額', cls: 'num', w: '13%' },
  { label: '備考', w: '20%' },
];

export function settlementHTML(doc, s) {
  const lines = filled(doc.lineItems);
  return docShell({
    title: '精 算 書',
    recipient: doc.tenantName,
    honor: '様',
    recipientSub: doc.propertyName ? `物件：${esc(doc.propertyName)}` : '',
    lead: '退去に伴う原状回復費用を下記の通りご精算申し上げます。',
    meta: [['発行日', fmtDate(doc.issueDate)], ['精算書番号', doc.no]],
    amountLabel: 'ご精算金額',
    head: TAXTYPE_HEAD,
    rows: taxTypeLinesRows(lines),
    rowCount: lines.length,
    sum: summarize(lines),
    notes: doc.notes,
  }, s);
}

/* ---------- 見積書 ---------- */

export function estimateHTML(doc, s) {
  const lines = filled(doc.lineItems);
  return docShell({
    title: '御 見 積 書',
    recipient: doc.clientName,
    honor: doc.clientName ? '御中' : '',
    recipientSub: doc.propertyName ? `物件：${esc(doc.propertyName)}` : '',
    subject: doc.subject,
    lead: '下記の通りお見積り申し上げます。',
    meta: [['見積日', fmtDate(doc.issueDate)], ['見積番号', doc.no], ['有効期限', fmtDate(doc.validUntil)]],
    amountLabel: '御見積金額',
    head: TAXTYPE_HEAD,
    rows: taxTypeLinesRows(lines),
    rowCount: lines.length,
    sum: summarize(lines),
    notes: doc.notes,
  }, s);
}

/* ---------- 発注書 ---------- */

/**
 * @param {object} doc
 * @param {object} s settings
 * @param {{contractor?:object, site?:{name:string,address:string}, caseNo?:string}} ctx
 */
export function orderHTML(doc, s, ctx = {}) {
  const lines = filled(doc.lineItems).map((l) => ({ ...l, taxType: 'tax_excl', taxRate: 0.1 }));
  const c = ctx.contractor || {};
  const rows = lines.map((l) => `
    <tr>
      <td>${esc(l.name)}</td>
      <td class="num">${fmtQty(l.qty)}</td>
      <td class="ctr">${esc(l.unit)}</td>
      <td class="num">${num(l.price)}</td>
      <td class="num">${num(lineAmount(l))}</td>
      <td class="doc-memo">${esc(l.memo || '')}</td>
    </tr>`).join('');
  const site = ctx.site && (ctx.site.name || ctx.site.address)
    ? `<table class="doc-bank doc-site"><tbody>
        <tr><th>現場</th><td>${esc(ctx.site.name || '')}${ctx.caseNo ? `（案件 ${esc(ctx.caseNo)}）` : ''}</td></tr>
        ${ctx.site.address ? `<tr><th>所在地</th><td>${esc(ctx.site.address)}</td></tr>` : ''}
      </tbody></table>` : '';
  const sub = [c.contact ? `ご担当：${esc(c.contact)} 様` : '', c.tel ? `TEL：${esc(c.tel)}` : ''].filter(Boolean).join('　');
  return docShell({
    title: '発 注 書',
    recipient: c.name || '（業者未設定）',
    honor: '御中',
    recipientSub: sub,
    lead: '下記の通り発注いたします。',
    meta: [['発注日', fmtDate(doc.issueDate)], ['発注番号', doc.no]],
    amountLabel: '発注金額',
    amountSide: doc.dueDate ? `納期：<b>${esc(fmtDate(doc.dueDate))}</b>` : '',
    head: [
      { label: '品名' },
      { label: '数量', cls: 'num', w: '10%' },
      { label: '単位', cls: 'ctr', w: '8%' },
      { label: '単価(税抜)', cls: 'num', w: '13%' },
      { label: '金額(税抜)', cls: 'num', w: '14%' },
      { label: '備考', w: '22%' },
    ],
    rows,
    rowCount: lines.length,
    sum: summarize(lines),
    after: site,
    notes: doc.notes,
  }, s);
}

/* ---------- 印刷 ---------- */

function waitImages(root) {
  const imgs = [...root.querySelectorAll('img')];
  return Promise.all(imgs.map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
}

/**
 * 帳票HTMLを印刷（PDF保存）
 * @param {string} html
 * @param {string} [title] PDFの既定ファイル名になる
 */
export async function printDocument(html, title = '') {
  let root = document.getElementById('print-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'print-root';
    document.body.appendChild(root);
  }
  root.innerHTML = html;
  const prevTitle = document.title;
  if (title) document.title = title.replace(/[\\/:*?"<>|]/g, '_');
  document.body.classList.add('is-printing');
  const cleanup = () => {
    document.body.classList.remove('is-printing');
    document.title = prevTitle;
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  try {
    await waitImages(root);
    await new Promise((r) => setTimeout(r, 60));
    window.print();
  } catch (e) {
    console.error('[pdf] print failed', e);
    cleanup();
    throw e;
  }
}

/**
 * A4 プレビューモーダル（画面幅に合わせて縮小表示）
 */
export function showPreview({ html, title = 'プレビュー', fileName = '' }) {
  const m = openModal({
    title,
    size: 'preview',
    body: `
      <div class="preview-scroller">
        <div class="preview-sizer"><div class="preview-inner">${html}</div></div>
      </div>
      <p class="preview-hint">印刷ダイアログで送信先を「PDFに保存」にするとPDFファイルになります。</p>`,
    footer: `
      <button type="button" class="btn btn-ghost" data-act="close">閉じる</button>
      <button type="button" class="btn btn-primary" data-act="print">🖨 印刷 / PDF保存</button>`,
    onClose: () => ro?.disconnect(),
  });
  const scroller = m.$('.preview-scroller');
  const sizer = m.$('.preview-sizer');
  const inner = m.$('.preview-inner');
  const fit = () => {
    const page = inner.firstElementChild;
    if (!page) return;
    const w = page.offsetWidth;
    const h = page.offsetHeight;
    const avail = scroller.clientWidth - 16;
    const scale = Math.min(1, avail / w);
    inner.style.transform = `scale(${scale})`;
    sizer.style.width = `${w * scale}px`;
    sizer.style.height = `${h * scale}px`;
  };
  let ro = null;
  if ('ResizeObserver' in window) {
    ro = new ResizeObserver(fit);
    ro.observe(scroller);
  }
  waitImages(inner).then(fit);
  requestAnimationFrame(fit);
  m.el.querySelector('.modal-footer').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'close') m.close();
    if (b.dataset.act === 'print') printDocument(html, fileName || title);
  });
  return m;
}
