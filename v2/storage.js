/**
 * storage.js - localStorage ラッパー
 * ・すべての読み書きを try-catch で保護
 * ・旧キー（v1 等）が存在し、v2 キーが未作成の場合は自動移行
 * ・localStorage が使えない環境（プライベートモード等）ではメモリにフォールバック
 */

export const KEYS = {
  cases: 'crm_cases_v2',
  invoices: 'crm_pi_v2',
  settlements: 'crm_settlements_v2',
  estimates: 'crm_estimates_v2',
  orders: 'crm_orders_v2',
  properties: 'crm_properties_v2',
  contractors: 'crm_contractors_v2',
  items: 'crm_items_v2',
  settings: 'crm_settings_v2',
};

// データ移行のための旧キー（先頭から順に探索）
const LEGACY_KEYS = {
  cases: ['crm_cases_v1', 'crm_cases'],
  invoices: ['crm_pi_v1', 'crm_pi', 'crm_prime_invoices'],
  settlements: ['crm_settlements_v1', 'crm_settlements'],
  estimates: ['crm_estimates_v1', 'crm_estimates'],
  orders: ['crm_orders_v1', 'crm_orders'],
  properties: ['crm_properties_v1', 'crm_properties'],
  contractors: ['crm_contractors_v1', 'crm_contractors'],
  items: ['crm_items_v1', 'crm_items'],
  settings: ['crm_settings_v1', 'crm_settings'],
};

export const DEFAULT_SETTINGS = {
  companyName: 'GRADRI合同会社',
  companyAddress: '',
  companyTel: '',
  companyEmail: '',
  registrationNo: '', // 適格請求書発行事業者登録番号（T+13桁）
  bankName: '',
  bankBranch: '',
  bankType: '普通',
  bankNo: '',
  bankHolder: '',
  logoBase64: '',
  invoicePrefix: 'INV',
  settlementPrefix: 'STL',
  estimatePrefix: 'EST',
  orderPrefix: 'PO',
  casePrefix: 'C',
};

export function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

/* ---------- 内部ヘルパー ---------- */

const memoryStore = {};
let storageAvailable = null;

export function isStorageAvailable() {
  if (storageAvailable !== null) return storageAvailable;
  try {
    const k = '__crm_storage_test__';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    storageAvailable = true;
  } catch (e) {
    console.warn('[storage] localStorage is not available. Falling back to memory.', e);
    storageAvailable = false;
  }
  return storageAvailable;
}

function nameOf(key) {
  if (KEYS[key]) return key;
  return Object.keys(KEYS).find((k) => KEYS[k] === key) || null;
}

function storageKeyOf(key) {
  return KEYS[key] || key;
}

function emptyOf(name) {
  return name === 'settings' ? {} : [];
}

function isValidShape(name, data) {
  if (name === 'settings') return !!data && typeof data === 'object' && !Array.isArray(data);
  return Array.isArray(data);
}

function clone(data) {
  return JSON.parse(JSON.stringify(data));
}

function notifyError(error, action) {
  try {
    window.dispatchEvent(new CustomEvent('crm:storage-error', { detail: { error, action } }));
  } catch (_) { /* noop */ }
}

/* ---------- 公開 API ---------- */

/**
 * データ読み込み
 * @param {string} key KEYS の名前（'cases' 等）または実キー（'crm_cases_v2' 等）
 */
export function load(key) {
  const name = nameOf(key);
  const sk = storageKeyOf(key);
  try {
    if (!isStorageAvailable()) {
      return sk in memoryStore ? clone(memoryStore[sk]) : emptyOf(name);
    }
    const raw = window.localStorage.getItem(sk);
    if (raw !== null) {
      const data = JSON.parse(raw);
      if (!name || isValidShape(name, data)) return data;
      console.warn(`[storage] invalid data shape for ${sk}`);
      return emptyOf(name);
    }
    // 旧キーからの移行
    for (const legacy of LEGACY_KEYS[name] || []) {
      const old = window.localStorage.getItem(legacy);
      if (old === null) continue;
      try {
        const data = JSON.parse(old);
        if (isValidShape(name, data)) {
          save(key, data);
          console.info(`[storage] migrated "${legacy}" -> "${sk}"`);
          return data;
        }
      } catch (e) {
        console.warn(`[storage] legacy key "${legacy}" could not be parsed`, e);
      }
    }
  } catch (e) {
    console.error(`[storage] load failed: ${sk}`, e);
    notifyError(e, 'load');
  }
  return emptyOf(name);
}

/**
 * データ保存
 * @returns {boolean} 成功したか
 */
export function save(key, data) {
  const sk = storageKeyOf(key);
  try {
    if (!isStorageAvailable()) {
      memoryStore[sk] = clone(data);
      return true;
    }
    window.localStorage.setItem(sk, JSON.stringify(data));
    return true;
  } catch (e) {
    console.error(`[storage] save failed: ${sk}`, e);
    notifyError(e, 'save');
    return false;
  }
}

export function getAll(key) {
  return load(key);
}

export function getById(key, id) {
  if (!id) return null;
  return load(key).find((r) => r.id === id) || null;
}

/**
 * 追加または更新（id が一致すれば更新）
 * @returns 保存したレコード / 失敗時 null
 */
export function upsert(key, record) {
  const list = load(key);
  const now = new Date().toISOString();
  const rec = { ...record };
  if (!rec.id) rec.id = genId();
  const idx = list.findIndex((r) => r.id === rec.id);
  if (idx >= 0) {
    rec.createdAt = list[idx].createdAt || rec.createdAt || now;
    rec.updatedAt = now;
    list[idx] = rec;
  } else {
    rec.createdAt = rec.createdAt || now;
    rec.updatedAt = now;
    list.unshift(rec);
  }
  return save(key, list) ? rec : null;
}

export function remove(key, id) {
  const list = load(key);
  return save(key, list.filter((r) => r.id !== id));
}

export function loadSettings() {
  return { ...DEFAULT_SETTINGS, ...load('settings') };
}

export function saveSettings(settings) {
  const ok = save('settings', { ...DEFAULT_SETTINGS, ...settings });
  if (ok) window.dispatchEvent(new CustomEvent('crm:settings-changed'));
  return ok;
}

/** 全データを JSON バックアップ用オブジェクトとして取得 */
export function exportAll() {
  const out = { app: 'gradri-crm', version: 2, exportedAt: new Date().toISOString(), data: {} };
  for (const name of Object.keys(KEYS)) out.data[name] = load(name);
  return out;
}

/** バックアップから復元（存在するキーのみ上書き） */
export function importAll(obj) {
  if (!obj || typeof obj !== 'object' || !obj.data || typeof obj.data !== 'object') {
    throw new Error('バックアップファイルの形式が正しくありません。');
  }
  const names = Object.keys(KEYS).filter((n) => n in obj.data);
  if (!names.length) throw new Error('復元できるデータが含まれていません。');
  for (const n of names) {
    if (!isValidShape(n, obj.data[n])) throw new Error(`「${n}」のデータ形式が不正です。`);
  }
  for (const n of names) {
    if (!save(n, obj.data[n])) throw new Error('保存に失敗しました（容量不足の可能性があります）。');
  }
  return names.length;
}

export function clearAll() {
  for (const sk of Object.values(KEYS)) {
    try {
      if (isStorageAvailable()) window.localStorage.removeItem(sk);
      delete memoryStore[sk];
    } catch (e) {
      console.error('[storage] remove failed', sk, e);
    }
  }
}

/** 使用容量（概算・バイト） */
export function storageUsage() {
  let bytes = 0;
  try {
    for (const sk of Object.values(KEYS)) {
      const v = isStorageAvailable() ? window.localStorage.getItem(sk) : JSON.stringify(memoryStore[sk] ?? '');
      if (v) bytes += (v.length + sk.length) * 2;
    }
  } catch (_) { /* noop */ }
  return bytes;
}
