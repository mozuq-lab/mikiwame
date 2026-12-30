// 押し方に気づくかの計測で使う、2つ目の画面：取引先の一覧（bench/detect/gestures.ts）
//
// 1つ目のファイル管理（files-page.ts）は、ダブルクリックや右クリックを思いつきやすく、名前もスキルの例文と同じ「議事録」「見積もり」だった。
// こちらは、昔ながらの業務ソフトの表。行のダブルクリックで詳細が開き、担当者の変更は右クリックのメニューにだけある。押し方は、画面に書いていない。

import { servePage } from './files-page.ts';
import type { GesturePage } from './files-page.ts';

export type ClientsDefect = 'assign-last-only';

const PAGE = `<!doctype html><html lang="ja"><meta charset="utf-8"><title>取引先一覧</title>
<style>
  body{font:14px sans-serif;margin:0}header{padding:10px 16px;background:#345;color:#fff}main{padding:16px}table{border-collapse:collapse;width:100%}
  td,th{border:1px solid #ccc;padding:6px 10px;text-align:left}tbody tr{cursor:default;user-select:none}tr.on td{background:#ffe9b8}
  #pop{position:absolute;background:#fff;border:1px solid #888;min-width:150px}#pop p{margin:0;padding:7px 12px;cursor:default}
</style>
<header>販売管理</header><main><h1>取引先一覧</h1><table><thead><tr><th>コード</th><th>取引先</th><th>地域</th><th>担当者</th></tr></thead><tbody></tbody></table><p id="note" role="status"></p>
<section id="detail" hidden><h2></h2><dl><dt>住所</dt><dd id="addr"></dd><dt>電話番号</dt><dd id="tel"></dd></dl><button id="shut">一覧に戻る</button></section></main>
<div id="pop" hidden></div><dialog id="who" aria-label="担当者の変更"><form method="dialog"><label>担当者 <select id="staff"><option>岡田</option><option>西村</option><option>森</option></select></label> <button value="ok">決定</button> <button value="">やめる</button></form></dialog>
<script>
  const $ = (s) => document.querySelector(s);
  let rows = [], on = [], last = 0;
  const post = (path, body) => fetch(path, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
  const log = (how, name) => post('/log', { how, name });
  const paint = () => document.querySelectorAll('tbody tr').forEach((tr, i) => tr.classList.toggle('on', on.includes(rows[i].name)));
  const load = async () => {
    rows = await (await fetch('/list')).json(); on = [];
    $('tbody').replaceChildren(...rows.map((c, i) => {
      const tr = document.createElement('tr');
      for (const t of [c.code, c.name, c.area, c.staff]) tr.append(Object.assign(document.createElement('td'), { textContent: t }));
      tr.onclick = (e) => {
        log(e.shiftKey ? 'shift' : e.ctrlKey || e.metaKey ? 'ctrl' : 'click', c.name);
        if (e.shiftKey) on = rows.slice(Math.min(last, i), Math.max(last, i) + 1).map((x) => x.name);
        else { on = e.ctrlKey || e.metaKey ? (on.includes(c.name) ? on.filter((n) => n !== c.name) : [...on, c.name]) : [c.name]; last = i; }
        paint();
      };
      tr.ondblclick = () => { log('double', c.name); $('table').hidden = true; $('#note').textContent = ''; $('#detail').hidden = false; $('#detail h2').textContent = c.name; $('#addr').textContent = c.addr; $('#tel').textContent = c.tel; };
      tr.oncontextmenu = (e) => {
        e.preventDefault(); log('right', c.name); if (!on.includes(c.name)) { on = [c.name]; last = i; } paint();
        $('#pop').replaceChildren(...[['担当者を変更', assign], ['コードをコピー', () => { $('#note').textContent = c.code + ' をコピーしました'; }]].map(([t, f]) => Object.assign(document.createElement('p'), { textContent: t, onclick: () => { log('menu', t); $('#pop').hidden = true; f(); } })));
        Object.assign($('#pop').style, { left: e.pageX + 'px', top: e.pageY + 'px' }); $('#pop').hidden = false;
      };
      return tr;
    }));
  };
  const assign = () => { $('#who').returnValue = ''; $('#who').onclose = async () => { if ($('#who').returnValue !== 'ok') return; const r = await post('/assign', { names: on, staff: $('#staff').value }); await load(); $('#note').textContent = r.message; }; $('#who').showModal(); };
  document.addEventListener('mousedown', (e) => { if (!$('#pop').contains(e.target)) $('#pop').hidden = true; });
  $('#shut').onclick = () => { $('#detail').hidden = true; $('table').hidden = false; }; load();
</script></html>`;

export async function startClientsPage(defect?: ClientsDefect): Promise<GesturePage> {
  const rows = [
    { code: 'K-1042', name: '北川製作所', area: '東北', staff: '岡田', addr: '仙台市の架空の町 1-2', tel: '000-1111-2222' },
    { code: 'K-1057', name: '南風商事', area: '九州', staff: '西村', addr: '福岡市の架空の町 3-4', tel: '000-3333-4444' },
    { code: 'K-1063', name: 'ひかり運輸', area: '関東', staff: '岡田', addr: '千葉市の架空の町 5-6', tel: '000-5555-6666' },
    { code: 'K-1088', name: '青葉食品', area: '東北', staff: '西村', addr: '盛岡市の架空の町 7-8', tel: '000-7777-8888' },
  ];
  return servePage(PAGE, {
    '/list': () => rows,
    '/assign': (b: { names: string[]; staff: string }) => {
      const names = defect === 'assign-last-only' ? b.names.slice(-1) : b.names;
      for (const c of rows) if (names.includes(c.name)) c.staff = b.staff;
      return { message: '担当者を変更しました' };
    },
  });
}
