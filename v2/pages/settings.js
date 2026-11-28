/**
 * pages/settings.js - 設定（自社情報・振込先・ロゴ・採番・データ管理）
 */
import {
  load, save, loadSettings, saveSettings, exportAll, importAll, clearAll, storageUsage, genId,
} from '../storage.js';
import { todayISO, addDays, endOfNextMonth, formatBytes } from '../utils/format.js';
import { confirmDialog, toast, formValues, optionsHTML, fieldHTML } from '../utils/ui.js';

const LOGO_MAX_W = 600;
const LOGO_MAX_H = 240;

/** ルーター経由で再描画（イベントリスナーの重複登録を防ぐ） */
function rerender() {
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function render(container) {
  const s = loadSettings();
  let logo = s.logoBase64 || '';

  container.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div>
          <h1 class="page-title">設定</h1>
          <p class="page-desc">帳票に印字される自社情報・振込先などを設定します</p>
        </div>
      </div>
      <form id="settings-form" class="form" novalidate>
        <section class="panel">
          <h2 class="panel-title">🏢 自社情報</h2>
          <div class="form-grid">
            ${fieldHTML({ name: 'companyName', label: '自社名', value: s.companyName, required: true, cls: 'span-2' })}
            ${fieldHTML({ name: 'companyAddress', label: '住所', type: 'textarea', value: s.companyAddress, placeholder: '〒000-0000\n東京都…', cls: 'span-2' })}
            ${fieldHTML({ name: 'companyTel', label: '電話番号', type: 'tel', value: s.companyTel })}
            ${fieldHTML({ name: 'companyEmail', label: 'メールアドレス', type: 'email', value: s.companyEmail })}
            ${fieldHTML({ name: 'registrationNo', label: '適格請求書発行事業者 登録番号', value: s.registrationNo, placeholder: 'T1234567890123', hint: 'インボイス制度の登録番号（請求書等に印字）', cls: 'span-2' })}
          </div>
        </section>

        <section class="panel">
          <h2 class="panel-title">🖼 ロゴ画像</h2>
          <div class="logo-preview" id="logo-preview"></div>
          <div class="btn-row">
            <label class="btn btn-outline" for="logo-file">画像を選択</label>
            <input type="file" id="logo-file" accept="image/png,image/jpeg,image/webp,image/svg+xml" class="sr-only">
            <button type="button" class="btn btn-ghost btn-text-danger" data-act="logo-clear">ロゴを削除</button>
          </div>
          <p class="field-hint">PNG / JPEG / WebP / SVG。自動で縮小して保存します（最大 ${LOGO_MAX_W}×${LOGO_MAX_H}px）。</p>
        </section>

        <section class="panel">
          <h2 class="panel-title">🏦 振込先（請求書の初期値）</h2>
          <div class="form-grid">
            ${fieldHTML({ name: 'bankName', label: '銀行名', value: s.bankName })}
            ${fieldHTML({ name: 'bankBranch', label: '支店名', value: s.bankBranch })}
            ${fieldHTML({ name: 'bankType', label: '口座種別', type: 'select', options: optionsHTML(['普通', '当座', '貯蓄'], s.bankType || '普通') })}
            ${fieldHTML({ name: 'bankNo', label: '口座番号', value: s.bankNo, attrs: 'inputmode="numeric"' })}
            ${fieldHTML({ name: 'bankHolder', label: '口座名義（カナ）', value: s.bankHolder, cls: 'span-2' })}
          </div>
        </section>

        <section class="panel">
          <h2 class="panel-title">🔢 番号の採番</h2>
          <p class="field-hint" style="margin-bottom:10px">番号は「プレフィックス-年月-連番」で自動採番されます（例：INV-202611-001）。</p>
          <div class="form-grid">
            ${fieldHTML({ name: 'invoicePrefix', label: '請求書', value: s.invoicePrefix })}
            ${fieldHTML({ name: 'settlementPrefix', label: '精算書', value: s.settlementPrefix })}
            ${fieldHTML({ name: 'estimatePrefix', label: '見積書', value: s.estimatePrefix })}
            ${fieldHTML({ name: 'orderPrefix', label: '発注書', value: s.orderPrefix })}
            ${fieldHTML({ name: 'casePrefix', label: '案件', value: s.casePrefix })}
          </div>
        </section>

        <div class="sticky-save"><button type="submit" class="btn btn-primary">💾 設定を保存</button></div>
      </form>

      <section class="panel" style="margin-top:16px">
        <h2 class="panel-title">💽 データ管理</h2>
        <div class="kv-list" id="data-stats" style="margin-bottom:14px"></div>
        <div class="btn-row" style="margin-bottom:8px">
          <button type="button" class="btn btn-outline" data-act="export">⬇ バックアップ（JSON）</button>
          <label class="btn btn-outline" for="import-file">⬆ バックアップから復元</label>
          <input type="file" id="import-file" accept="application/json,.json" class="sr-only">
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-ghost" data-act="sample">🧪 サンプルデータを追加</button>
          <button type="button" class="btn btn-ghost btn-text-danger" data-act="clear">⚠ 全データを削除</button>
        </div>
        <p class="field-hint" style="margin-top:10px">データはこのブラウザの localStorage に保存されています。機種変更・ブラウザのデータ削除に備えて定期的にバックアップしてください。</p>
      </section>
    </div>`;

  const form = container.querySelector('#settings-form');
  const previewEl = container.querySelector('#logo-preview');
  const statsEl = container.querySelector('#data-stats');

  const renderLogo = () => {
    previewEl.innerHTML = logo ? `<img src="${logo}" alt="ロゴプレビュー">` : '<span>ロゴ未設定</span>';
  };
  const renderStats = () => {
    const labels = { cases: '案件', invoices: '請求書', settlements: '精算書', estimates: '見積書', orders: '発注書', properties: '物件', contractors: '業者', items: '品目' };
    statsEl.innerHTML = Object.entries(labels)
      .map(([k, l]) => `<div><span>${l}</span><b>${load(k).length} 件</b></div>`)
      .join('') + `<div><span>使用容量（概算）</span><b>${formatBytes(storageUsage())}</b></div>`;
  };
  renderLogo();
  renderStats();

  container.querySelector('#logo-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast('画像ファイルを選択してください', 'error'); return; }
    if (file.size > 10 * 1024 * 1024) { toast('10MB以下の画像を選択してください', 'error'); return; }
    try {
      logo = await resizeImage(file);
      renderLogo();
      toast('ロゴを読み込みました。「設定を保存」で確定します', 'info');
    } catch (err) {
      console.error(err);
      toast('画像を読み込めませんでした', 'error');
    }
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = formValues(form);
    if (!v.companyName) {
      toast('自社名を入力してください', 'error');
      form.querySelector('[name="companyName"]').focus();
      return;
    }
    if (v.registrationNo && !/^T\d{13}$/.test(v.registrationNo)) {
      toast('登録番号は「T + 13桁の数字」で入力してください', 'warning', 3500);
    }
    if (saveSettings({ ...loadSettings(), ...v, logoBase64: logo })) {
      toast('設定を保存しました', 'success');
      renderStats();
    }
  });

  container.querySelector('.page').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    switch (b.dataset.act) {
      case 'logo-clear':
        if (!logo) break;
        logo = '';
        renderLogo();
        toast('ロゴを外しました。「設定を保存」で確定します', 'info');
        break;
      case 'export': doExport(); break;
      case 'sample': {
        const ok = await confirmDialog('動作確認用のサンプルデータ（物件・業者・品目・案件・請求書など）を追加します。既存データは削除されません。', { title: 'サンプルデータ', okText: '追加する' });
        if (!ok) break;
        addSampleData();
        toast('サンプルデータを追加しました', 'success');
        renderStats();
        break;
      }
      case 'clear': {
        const ok = await confirmDialog('すべての案件・書類・マスタ・設定を削除します。\nこの操作は取り消せません。事前にバックアップを取ることをおすすめします。', { title: '全データ削除', okText: '削除に進む', danger: true });
        if (!ok) break;
        const ok2 = await confirmDialog('本当に全データを削除しますか？', { title: '最終確認', okText: 'すべて削除', danger: true });
        if (!ok2) break;
        clearAll();
        window.dispatchEvent(new CustomEvent('crm:settings-changed'));
        toast('全データを削除しました', 'success');
        rerender();
        break;
      }
      default: break;
    }
  });

  container.querySelector('#import-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const obj = JSON.parse(text);
      const ok = await confirmDialog(`バックアップ（${obj.exportedAt ? new Date(obj.exportedAt).toLocaleString('ja-JP') : '日時不明'}）から復元します。\n含まれるデータで現在のデータが上書きされます。よろしいですか？`, { title: 'データの復元', okText: '復元する', danger: true });
      if (!ok) return;
      const n = importAll(obj);
      window.dispatchEvent(new CustomEvent('crm:settings-changed'));
      toast(`${n} 種類のデータを復元しました`, 'success');
      rerender();
    } catch (err) {
      console.error(err);
      toast(err instanceof SyntaxError ? 'JSONファイルを読み込めませんでした' : (err.message || '復元に失敗しました'), 'error', 4000);
    }
  });
}

function doExport() {
  try {
    const data = exportAll();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gradri-crm-backup-${todayISO().replace(/-/g, '')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('バックアップをダウンロードしました', 'success');
  } catch (e) {
    console.error(e);
    toast('バックアップの作成に失敗しました', 'error');
  }
}

/** 画像を縮小して DataURL 化（SVG はそのまま） */
function resizeImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const dataUrl = reader.result;
      if (file.type === 'image/svg+xml') { resolve(dataUrl); return; }
      const img = new Image();
      img.onerror = () => reject(new Error('image decode failed'));
      img.onload = () => {
        const scale = Math.min(1, LOGO_MAX_W / img.width, LOGO_MAX_H / img.height);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
        resolve(canvas.toDataURL(type, 0.9));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

/** 動作確認用サンプルデータ */
function addSampleData() {
  const now = new Date().toISOString();
  const today = todayISO();
  const ym = today.slice(0, 7).replace('-', '');
  const tag = genId().slice(-4).toUpperCase();
  const mk = (o) => ({ id: genId(), createdAt: now, updatedAt: now, ...o });

  const p1 = mk({ name: 'グランハイツ渋谷', address: '東京都渋谷区神南1-2-3', floor: '3F 302号室', type: 'マンション', memo: '鍵：管理会社にて保管' });
  const p2 = mk({ name: 'メゾン世田谷', address: '東京都世田谷区三軒茶屋2-4-6', floor: '1F 101号室', type: 'アパート', memo: '' });
  const c1 = mk({ name: '株式会社サンプル不動産', category: '元請', tel: '03-1234-5678', email: 'info@example.com', contact: '田中', memo: '末締め翌月末払い' });
  const c2 = mk({ name: '有限会社ミライ内装', category: '内装', tel: '090-1111-2222', email: '', contact: '鈴木', memo: 'クロス・CF対応' });
  const c3 = mk({ name: 'クリーンワークス', category: 'クリーニング', tel: '080-3333-4444', email: '', contact: '高橋', memo: '' });
  const items = [
    mk({ name: 'クロス張替（量産品）', unit: '㎡', price: 1100, taxType: 'tax_excl' }),
    mk({ name: 'クッションフロア張替', unit: '㎡', price: 3800, taxType: 'tax_excl' }),
    mk({ name: 'ハウスクリーニング（1K）', unit: '式', price: 28000, taxType: 'tax_excl' }),
    mk({ name: 'エアコンクリーニング', unit: '台', price: 9000, taxType: 'tax_excl' }),
    mk({ name: '鍵交換', unit: '式', price: 16500, taxType: 'tax_incl' }),
  ];
  const k1 = mk({ caseNo: `C-${ym}-S${tag}1`, status: '作業中', propertyId: p1.id, tenantName: '山田 太郎', moveOutDate: addDays(today, -5), workStartDate: addDays(today, -2), workEndDate: addDays(today, 3), primeContractorId: c1.id, memo: '立会い済み。喫煙によるヤニ汚れあり。' });
  const k2 = mk({ caseNo: `C-${ym}-S${tag}2`, status: '受付中', propertyId: p2.id, tenantName: '佐藤 花子', moveOutDate: addDays(today, 10), workStartDate: '', workEndDate: '', primeContractorId: c1.id, memo: '' });
  const inv = mk({
    invoiceNo: `INV-${ym}-S${tag}`, status: '送付済', clientName: c1.name, clientAddress: '〒150-0000\n東京都渋谷区渋谷1-1-1', issueDate: today, dueDate: endOfNextMonth(today),
    subject: '原状回復工事代金', lineItems: [
      { name: 'クロス張替（量産品）', property: `${p1.name} ${p1.floor}`, qty: 32, unit: '㎡', price: 1100, taxType: 'tax_excl', taxRate: 0.1 },
      { name: 'ハウスクリーニング（1K）', property: `${p1.name} ${p1.floor}`, qty: 1, unit: '式', price: 28000, taxType: 'tax_excl', taxRate: 0.1 },
    ],
    bankName: 'サンプル銀行', bankBranch: '渋谷支店', bankType: '普通', bankNo: '1234567', bankHolder: 'ｸﾞﾗﾄﾞﾘ(ﾄﾞ', notes: '',
  });
  const stl = mk({
    caseId: k1.id, no: `STL-${ym}-S${tag}`, propertyName: `${p1.name} ${p1.floor}`, tenantName: k1.tenantName, issueDate: today,
    lineItems: [
      { name: 'クロス張替（量産品）', qty: 12, unit: '㎡', price: 1100, taxType: 'tax_excl', memo: '借主負担 喫煙汚損' },
      { name: '鍵交換', qty: 1, unit: '式', price: 16500, taxType: 'tax_incl', memo: '' },
    ],
    notes: '敷金より相殺いたします。',
  });
  const ord = mk({
    caseId: k1.id, no: `PO-${ym}-S${tag}`, contractorId: c2.id, issueDate: today, dueDate: k1.workEndDate,
    lineItems: [{ name: 'クロス張替（量産品）', qty: 32, unit: '㎡', price: 800, memo: '全室' }],
    notes: '作業完了後、施工写真を送付してください。',
  });

  const add = (key, recs) => save(key, [...recs, ...load(key)]);
  add('properties', [p1, p2]);
  add('contractors', [c1, c2, c3]);
  add('items', items);
  add('cases', [k1, k2]);
  add('invoices', [inv]);
  add('settlements', [stl]);
  add('orders', [ord]);
}

export function destroy() { /* no-op */ }
