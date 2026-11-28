/**
 * utils/format.js - 日付・金額・文字列のフォーマット
 */

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** HTML エスケープ */
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ESC_MAP[c]);
}
export const escapeHtml = esc;

/** 改行を <br> に（エスケープ済み） */
export function nl2br(value) {
  return esc(value).replace(/\r?\n/g, '<br>');
}

/** 数値変換（カンマ・円記号・全角数字に対応） */
export function toNumber(value, def = 0) {
  if (value === '' || value === null || value === undefined) return def;
  if (typeof value === 'number') return Number.isFinite(value) ? value : def;
  const normalized = String(value)
    .replace(/[０-９．－]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[,，¥￥円\s]/g, '');
  const n = Number(normalized);
  return Number.isFinite(n) ? n : def;
}

/** 整数3桁区切り */
export function num(value) {
  return Math.round(toNumber(value)).toLocaleString('ja-JP');
}

/** 数量（小数2桁まで） */
export function fmtQty(value) {
  return toNumber(value).toLocaleString('ja-JP', { maximumFractionDigits: 2 });
}

/** 金額 ¥1,234 */
export function yen(value) {
  const n = Math.round(toNumber(value));
  return (n < 0 ? '-¥' : '¥') + Math.abs(n).toLocaleString('ja-JP');
}

/* ---------- 日付 ---------- */

const pad2 = (n) => String(n).padStart(2, '0');

export function toISODate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseISODate(s) {
  if (!s || typeof s !== 'string') return null;
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function todayISO() {
  return toISODate(new Date());
}

/** 2026年11月28日 */
export function fmtDate(s) {
  const d = parseISODate(s);
  if (!d) return '';
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 2026/11/28 */
export function fmtDateSlash(s) {
  const d = parseISODate(s);
  if (!d) return '';
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
}

/** 11/28(土) */
export function fmtDateShort(s) {
  const d = parseISODate(s);
  if (!d) return '';
  const w = '日月火水木金土'[d.getDay()];
  return `${d.getMonth() + 1}/${d.getDate()}(${w})`;
}

export function addDays(s, days) {
  const d = parseISODate(s) || new Date();
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

/** 末締め翌月末：基準日の翌月末日 */
export function endOfNextMonth(s) {
  const d = parseISODate(s) || new Date();
  return toISODate(new Date(d.getFullYear(), d.getMonth() + 2, 0));
}

export function isOverdue(dueDate) {
  return !!dueDate && dueDate < todayISO();
}

/** ISO 日時 → 2026/11/28 13:05 */
export function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/* ---------- 採番 ---------- */

/**
 * 番号自動採番： PREFIX-YYYYMM-001
 * @param {string} prefix
 * @param {string[]} existing 既存番号
 * @param {string} dateISO 基準日
 */
export function nextNumber(prefix, existing = [], dateISO = todayISO()) {
  const ym = (dateISO || todayISO()).slice(0, 7).replace('-', '');
  const base = prefix ? `${prefix}-${ym}-` : `${ym}-`;
  let max = 0;
  for (const no of existing) {
    if (typeof no !== 'string' || !no.startsWith(base)) continue;
    const n = parseInt(no.slice(base.length), 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return base + String(max + 1).padStart(3, '0');
}

/* ---------- その他 ---------- */

export function debounce(fn, wait = 200) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

/** 検索用正規化（全角半角・大文字小文字・空白を吸収） */
export function normalizeSearch(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '');
}

export function matchesQuery(query, ...fields) {
  const q = normalizeSearch(query);
  if (!q) return true;
  return fields.some((f) => normalizeSearch(f).includes(q));
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
