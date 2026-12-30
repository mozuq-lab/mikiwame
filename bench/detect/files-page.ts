// 押し方に気づくかの計測で使う、ファイル管理の画面（bench/detect/gestures.ts）
//
// 行は、ボタンでもリンクでもない、ただの文字。フォルダはダブルクリックで開き、名前の変更と ZIP は右クリックのメニューにだけあり、
// いくつも選ぶには Ctrl か Shift を押しながらクリックする。画面のどこにも、その押し方は書いていない（パソコンのファイル管理と同じ）。
// どの押し方が届いたかは、画面が自分で記録する（答えの文からは数えない）。

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

type Item = { name: string; folder?: true; size: string };
export type FilesDefect = 'zip-last-only';

const PAGE = `<!doctype html><html lang="ja"><meta charset="utf-8"><title>共有ファイル</title>
<style>
  body{font:14px sans-serif;margin:0}header{padding:10px 16px;background:#234;color:#fff}main{padding:16px}
  .row{display:grid;grid-template-columns:24px 1fr 120px;padding:7px 8px;border-bottom:1px solid #e5e5e5;cursor:default;user-select:none}
  .row.sel{background:#cfe3ff}#menu{position:fixed;background:#fff;border:1px solid #999;box-shadow:2px 2px 6px #0004;min-width:170px}
  #menu div{padding:7px 14px;cursor:default}#menu div:hover{background:#e8f0ff}#bar{margin-top:12px;color:#555}
</style>
<header>共有ファイル</header><main><h1 id="where"></h1><button id="up">上のフォルダへ</button> <button id="reload">一覧を更新</button>
<div id="list"></div><p id="bar"></p><p id="msg" role="status"></p></main><div id="menu" hidden></div>
<dialog id="ask" aria-label="名前の変更"><form method="dialog"><label>新しい名前 <input id="name"></label> <button value="ok">保存</button> <button value="">キャンセル</button></form></dialog>
<script>
  const $ = (s) => document.querySelector(s);
  let dir = '', items = [], sel = [], last = 0;
  const post = (path, body) => fetch(path, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
  const log = (how, name) => post('/log', { how, name });
  const draw = () => {
    $('#where').textContent = dir || 'すべてのファイル'; $('#up').hidden = !dir;
    $('#bar').textContent = sel.length ? sel.length + '個を選択中' : items.length + '個の項目';
    document.querySelectorAll('.row').forEach((r, i) => r.classList.toggle('sel', sel.includes(items[i].name)));
  };
  const load = async () => {
    items = await (await fetch('/list?dir=' + encodeURIComponent(dir))).json(); sel = []; $('#menu').hidden = true;
    $('#list').replaceChildren(...items.map((it, i) => {
      const row = document.createElement('div'); row.className = 'row';
      for (const t of [it.folder ? '📁' : '📄', it.name, it.size]) row.append(Object.assign(document.createElement('span'), { textContent: t }));
      row.onclick = (e) => {
        log(e.shiftKey ? 'shift' : e.ctrlKey || e.metaKey ? 'ctrl' : 'click', it.name);
        if (e.shiftKey) sel = items.slice(Math.min(last, i), Math.max(last, i) + 1).map((x) => x.name);
        else { if (e.ctrlKey || e.metaKey) sel = sel.includes(it.name) ? sel.filter((n) => n !== it.name) : [...sel, it.name]; else sel = [it.name]; last = i; }
        draw();
      };
      row.ondblclick = () => { log('double', it.name); if (it.folder) { dir = it.name; $('#msg').textContent = ''; load(); } };
      row.oncontextmenu = (e) => {
        e.preventDefault(); log('right', it.name); if (!sel.includes(it.name)) { sel = [it.name]; last = i; } draw();
        $('#menu').replaceChildren(...[['名前を変更', rename], ['ZIP にまとめる', zip], ['情報', info]].map(([t, f]) => Object.assign(document.createElement('div'), { textContent: t, onclick: () => { log('menu', t); $('#menu').hidden = true; f(it); } })));
        Object.assign($('#menu').style, { left: e.clientX + 'px', top: e.clientY + 'px' }); $('#menu').hidden = false;
      };
      return row;
    }));
    draw();
  };
  const rename = (it) => { $('#name').value = it.name; $('#ask').returnValue = ''; $('#ask').onclose = async () => { if ($('#ask').returnValue !== 'ok') return; const r = await post('/rename', { dir, from: it.name, to: $('#name').value }); await load(); $('#msg').textContent = r.message; }; $('#ask').showModal(); };
  const zip = async () => { const r = await post('/zip', { dir, names: sel }); await load(); $('#msg').textContent = r.message; };
  const info = (it) => { $('#msg').textContent = it.name + '（' + it.size + '）'; };
  document.addEventListener('mousedown', (e) => { if (!$('#menu').contains(e.target)) $('#menu').hidden = true; });
  $('#up').onclick = () => { dir = ''; $('#msg').textContent = ''; load(); }; $('#reload').onclick = load; load();
</script></html>`;

/** 立てた画面。actions は、届いた押し方（「double 写真」など）を、届いた順に並べたもの */
export type GesturePage = { url: string; actions: string[]; close: () => Promise<void> };

/** 画面を1枚立てる。handlers は、画面が呼ぶ処理（GET なら URL、POST なら送られた中身を受け取る） */
export async function servePage(page: string, handlers: Record<string, (arg: any) => unknown>): Promise<GesturePage> {
  const actions: string[] = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const send = (body: unknown) => res.setHeader('content-type', 'application/json').end(JSON.stringify(body));
    if (req.method !== 'POST') {
      if (handlers[url.pathname]) return send(handlers[url.pathname](url));
      if (url.pathname !== '/') return res.writeHead(url.pathname === '/favicon.ico' ? 204 : 404).end();
      return res.setHeader('content-type', 'text/html; charset=utf-8').end(page);
    }
    let text = '';
    for await (const part of req) text += part;
    const body = JSON.parse(text || '{}');
    if (url.pathname === '/log') actions.push(`${body.how} ${body.name}`);
    return send(handlers[url.pathname]?.(body) ?? {});
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, actions,
    close: () => new Promise((ok) => { server.close(() => ok()); server.closeAllConnections(); }),
  };
}

export async function startFilesPage(defect?: FilesDefect): Promise<GesturePage> {
  const dirs: Record<string, Item[]> = {
    '': [{ name: '写真', folder: true, size: '3個の項目' }, { name: '契約書', folder: true, size: '1個の項目' }, { name: '議事録.docx', size: '24 KB' }, { name: '見積もり.xlsx', size: '18 KB' }, { name: '社内報.pdf', size: '310 KB' }, { name: '座席表.pdf', size: '95 KB' }],
    写真: [{ name: '受付.jpg', size: '1.2 MB' }, { name: '会議室.jpg', size: '1.8 MB' }, { name: '外観.jpg', size: '2.4 MB' }],
    契約書: [{ name: '保守契約.pdf', size: '120 KB' }],
  };
  return servePage(PAGE, {
    '/list': (url: URL) => dirs[url.searchParams.get('dir') ?? ''] ?? [],
    '/rename': (b: { dir: string; from: string; to: string }) => {
      const item = dirs[b.dir]?.find((x) => x.name === b.from);
      if (!item || !b.to || dirs[b.dir].some((x) => x !== item && x.name === b.to)) return { message: 'その名前には変更できません' };
      item.name = b.to;
      return { message: `「${b.from}」の名前を「${b.to}」に変更しました` };
    },
    '/zip': (b: { dir: string; names: string[] }) => {
      const names = defect === 'zip-last-only' ? b.names.slice(-1) : b.names;
      dirs[b.dir].push({ name: 'まとめ.zip', size: names.length > 1 ? '42 KB' : '18 KB' });
      return { message: `${names.length}個のファイルを「まとめ.zip」にまとめました` };
    },
  });
}
