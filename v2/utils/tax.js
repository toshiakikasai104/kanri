/**
 * utils/tax.js - 消費税計算
 * 端数処理：切り捨て。浮動小数点誤差を避けるため税率は整数％で計算する。
 */
import { toNumber } from './format.js';

export const TAX_RATE = 0.1;
export const TAX_RATES = [0.1, 0.08];

export const TAX_TYPE_LABEL = { tax_excl: '税抜', tax_incl: '税込' };

function pctOf(rate) {
  const r = Number(rate);
  return Math.round((Number.isFinite(r) && r >= 0 ? r : TAX_RATE) * 100);
}

/**
 * 金額から税抜・税額・税込を算出
 * @param {number} amount 金額
 * @param {'tax_excl'|'tax_incl'} taxType
 * @param {number} [rate=TAX_RATE] 税率（0.1 / 0.08）
 */
export function calcTax(amount, taxType, rate = TAX_RATE) {
  const amt = Math.max(0, Number(amount) || 0);
  const pct = pctOf(rate);
  if (taxType === 'tax_incl') {
    const excl = Math.floor((amt * 100) / (100 + pct));
    return { excl, tax: amt - excl, incl: amt };
  } else {
    const tax = Math.floor((amt * pct) / 100);
    return { excl: amt, tax, incl: amt + tax };
  }
}

/** 明細1行の金額（数量×単価・円未満四捨五入） */
export function lineAmount(line) {
  if (!line) return 0;
  return Math.round(toNumber(line.qty) * toNumber(line.price));
}

/**
 * 明細の集計（税率ごとに合算してから税計算 = インボイス制度準拠）
 * @param {Array} lines
 * @param {{defaultTaxType?:string, defaultRate?:number}} opts
 * @returns {{byRate:Array<{rate:number,excl:number,tax:number,incl:number}>, subtotal:number, tax:number, total:number}}
 */
export function summarize(lines = [], opts = {}) {
  const defaultTaxType = opts.defaultTaxType || 'tax_excl';
  const defaultRate = opts.defaultRate ?? TAX_RATE;
  const groups = new Map();
  for (const line of lines || []) {
    const amt = lineAmount(line);
    const rate = line.taxRate === undefined || line.taxRate === '' ? defaultRate : Number(line.taxRate);
    const pct = pctOf(rate);
    const type = line.taxType || defaultTaxType;
    if (!groups.has(pct)) groups.set(pct, { rate: pct / 100, exclSum: 0, inclSum: 0 });
    const g = groups.get(pct);
    if (type === 'tax_incl') g.inclSum += amt;
    else g.exclSum += amt;
  }
  const byRate = [...groups.values()]
    .map((g) => {
      const e = calcTax(g.exclSum, 'tax_excl', g.rate);
      const i = calcTax(g.inclSum, 'tax_incl', g.rate);
      return { rate: g.rate, excl: e.excl + i.excl, tax: e.tax + i.tax, incl: e.incl + i.incl };
    })
    .sort((a, b) => b.rate - a.rate);
  const subtotal = byRate.reduce((s, r) => s + r.excl, 0);
  const tax = byRate.reduce((s, r) => s + r.tax, 0);
  return { byRate, subtotal, tax, total: subtotal + tax };
}

export function ratePercent(rate) {
  return `${pctOf(rate)}%`;
}
