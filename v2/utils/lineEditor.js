/**
 * utils/lineEditor.js - 明細行エディタ（請求書・精算書・見積書・発注書で共通利用）
 * ・行追加／削除
 * ・品目マスタ（datalist）からの単位・単価の自動補完
 * ・デスクトップ：テーブル風グリッド / モバイル：カード型の積み上げ表示
 */
import { esc, toNumber, num } from './format.js';
import { lineAmount } from './tax.js';
import { load } from '../storage.js';

export const ITEM_DATALIST_ID = 'dl-master-items';

/** 品目マスタの datalist HTML */
export function itemsDatalistHTML() {
  const items = load('items');
  return `<datalist id="${ITEM_DATALIST_ID}">${items
    .map((i) => `<option value="${esc(i.name)}">${esc(i.unit || '')} ${esc(num(i.price))}円</option>`)
    .join('')}</datalist>`;
}

/**
 * @param {HTMLElement} root
 * @param {object} cfg
 * @param {Array<{key:string,label:string,type?:'text'|'number'|'select',options?:Array<{value:any,label:string}>,width?:string,list?:string,placeholder?:string,cls?:string,numeric?:boolean,itemMaster?:boolean}>} cfg.columns
 * @param {Array} cfg.items 初期明細
 * @param {Function} cfg.newItem 空行生成
 * @param {Function} [cfg.onChange] 変更時コールバック(items)
 * @param {string} [cfg.amountLabel]
 */
export function createLineEditor(root, { columns, items = [], newItem, onChange, amountLabel = '金額' }) {
  let rows = (items && items.length ? items : [newItem()]).map((r) => ({ ...newItem(), ...r }));
  const template = columns.map((c) => c.width || '1fr').concat(['104px', '44px']).join(' ');
  const masterCol = columns.find((c) => c.itemMaster);
  const hasTaxTypeCol = columns.some((c) => c.key === 'taxType');

  function cellHTML(col, row) {
    const v = row[col.key];
    const label = `<span class="line-label">${esc(col.label)}</span>`;
    let input;
    if (col.type === 'select') {
      input = `<select class="input" data-key="${col.key}" aria-label="${esc(col.label)}">${col.options
        .map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${esc(o.label)}</option>`)
        .join('')}</select>`;
    } else if (col.type === 'number') {
      input = `<input class="input ta-r" type="text" inputmode="decimal" data-key="${col.key}" value="${esc(v ?? '')}" placeholder="${esc(col.placeholder || '0')}" aria-label="${esc(col.label)}" autocomplete="off">`;
    } else {
      input = `<input class="input" type="text" data-key="${col.key}" value="${esc(v ?? '')}" ${col.list ? `list="${esc(col.list)}"` : ''} placeholder="${esc(col.placeholder || '')}" aria-label="${esc(col.label)}" autocomplete="off">`;
    }
    return `<div class="line-cell ${col.cls || ''}">${label}${input}</div>`;
  }

  function rowHTML(row, i) {
    return `<div class="line-row" data-row="${i}">
      <span class="line-no">${i + 1}</span>
      ${columns.map((c) => cellHTML(c, row)).join('')}
      <div class="line-cell line-amount"><span class="line-label">${esc(amountLabel)}</span><span class="amount-val">${num(lineAmount(row))}</span></div>
      <div class="line-cell line-del"><button type="button" class="icon-btn icon-btn-danger" data-del="${i}" aria-label="${i + 1}行目を削除" title="行を削除">🗑</button></div>
    </div>`;
  }

  function render() {
    root.innerHTML = `
      <div class="line-editor" style="--line-cols:${template}">
        <div class="line-head" aria-hidden="true">
          ${columns.map((c) => `<div class="${c.type === 'number' ? 'ta-r' : ''}">${esc(c.label)}</div>`).join('')}
          <div class="ta-r">${esc(amountLabel)}</div><div></div>
        </div>
        <div class="line-body">${rows.map(rowHTML).join('')}</div>
      </div>
      <div class="line-actions"><button type="button" class="btn btn-outline btn-block-sm" data-add>＋ 行を追加</button></div>`;
  }

  function normalize(key, value) {
    const col = columns.find((c) => c.key === key);
    if (!col) return value;
    if (col.type === 'number' || col.numeric) return toNumber(value, 0);
    return value;
  }

  function emit() {
    onChange?.(getItems());
  }

  function applyMaster(rowEl, i, force) {
    if (!masterCol) return;
    const name = String(rows[i][masterCol.key] || '').trim();
    if (!name) return;
    const item = load('items').find((x) => x.name === name);
    if (!item) return;
    if (!force && !(toNumber(rows[i].price) === 0 || rows[i]._autofilled)) return;
    rows[i].unit = item.unit || rows[i].unit;
    rows[i].price = toNumber(item.price);
    if (hasTaxTypeCol && item.taxType) rows[i].taxType = item.taxType;
    rows[i]._autofilled = true;
    ['unit', 'price', 'taxType'].forEach((k) => {
      const el = rowEl.querySelector(`[data-key="${k}"]`);
      if (el) el.value = rows[i][k];
    });
    rowEl.querySelector('.amount-val').textContent = num(lineAmount(rows[i]));
  }

  function handleField(e) {
    const el = e.target;
    if (!el.dataset || !el.dataset.key) return;
    const rowEl = el.closest('[data-row]');
    if (!rowEl || !root.contains(rowEl)) return;
    const i = Number(rowEl.dataset.row);
    if (!rows[i]) return;
    const key = el.dataset.key;
    rows[i][key] = normalize(key, el.value);
    if (key === 'price' || key === 'unit') rows[i]._autofilled = false;
    if (masterCol && key === masterCol.key) applyMaster(rowEl, i, false);
    rowEl.querySelector('.amount-val').textContent = num(lineAmount(rows[i]));
    emit();
  }

  root.addEventListener('input', handleField);
  root.addEventListener('change', handleField);

  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-add]')) {
      rows.push(newItem());
      render();
      emit();
      const last = root.querySelector('.line-row:last-child input, .line-row:last-child select');
      last?.focus();
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      const i = Number(del.dataset.del);
      if (rows.length <= 1) rows = [newItem()];
      else rows.splice(i, 1);
      render();
      emit();
    }
  });

  function getItems() {
    return rows.map(({ _autofilled, ...r }) => ({ ...r }));
  }

  render();

  return {
    getItems,
    /** 空行（品名なし・金額0）を除外した明細 */
    getFilledItems() {
      return getItems().filter((r) => String(r.name || '').trim() || lineAmount(r) !== 0);
    },
    updateAll(patch) {
      rows.forEach((r) => Object.assign(r, patch));
      render();
      emit();
    },
    setItems(items) {
      rows = (items && items.length ? items : [newItem()]).map((r) => ({ ...newItem(), ...r }));
      render();
      emit();
    },
  };
}
