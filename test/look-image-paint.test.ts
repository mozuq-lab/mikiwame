// look の image: true：伏せる文字と、文字を読み取れない所を、塗ってから返す

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MAIL, RED, bothWays, colorsOf, html, startSites, stopSites, svg } from './helpers/shot-site.ts';

before(startSites);
after(stopSites);

/** 伏せる文字の、画面での出方。どれも赤い字で出る */
const FORMS: Record<string, string> = {
  'ふつうの文': `<p style="${RED}">連絡先: ${MAIL}</p>`,
  '途中で要素が分かれた文': `<p style="${RED}"><b>taro.</b><i>yamada</i><span>@example</span>.com</p>`,
  '改行の入った文': `<p style="${RED}">連絡先は\n   ${MAIL}\n です</p>`,
  '入力欄の値': `<input size="40" style="${RED}" value="${MAIL}">`,
  '入力欄の例': `<style>#ph::placeholder{${RED};opacity:1}</style><input id="ph" size="40" placeholder="${MAIL}">`,
  '長い文の欄': `<textarea cols="40" style="${RED}">${MAIL}</textarea>`,
  'プルダウン': `<select style="${RED}"><option>別のもの</option><option selected>${MAIL}</option></select>`,
  '並んだ選択肢': `<select size="3" style="${RED}"><option>${MAIL}</option></select>`,
  'ボタン': `<button style="${RED}">${MAIL}</button> <input type="button" style="${RED}" value="${MAIL}">`,
  '疑似要素': `<style>#af::after{content:"${MAIL}"}</style><p id="af" style="${RED}"></p>`,
  '疑似要素の attr': `<style>#at::before{content:attr(data-mail)}</style><p id="at" data-mail="${MAIL}" style="${RED}"></p>`,
  '疑似要素とつながる文': `<style>#jo::after{content:"@example.com"}</style><p><span id="jo" style="${RED}">taro.yamada</span></p>`,
  '開いた Shadow DOM': `<div id="host"></div><script>host.attachShadow({mode:'open'}).innerHTML='<p style="${RED}">${MAIL}</p>'</script>`,
  '差し込まれた文': `<div id="slotted"><span style="${RED}">${MAIL}</span></div><script>slotted.attachShadow({mode:'open'}).innerHTML='<p><slot></slot></p>'</script>`,
  '図の中の文': `<svg width="400" height="40"><text y="25" fill="rgb(255,0,0)">${MAIL}</text></svg>`,
  '切り詰めた文': `<p style="${RED};width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${MAIL}</p>`,
  '下に固定した帯': `<p style="${RED};position:fixed;bottom:0;margin:0">${MAIL}</p>`,
  '傾けた文': `<p style="${RED};display:inline-block;margin:80px;transform:rotate(20deg)">${MAIL}</p>`,
  'display:contents': `<p><span style="${RED};display:contents">${MAIL}</span></p>`,
  'hidden なのに出ている': `<p hidden style="${RED};display:block">${MAIL}</p>`,
  '隠れた親の、見える子': `<div style="visibility:hidden"><p style="visibility:visible;${RED}">${MAIL}</p></div>`,
  '読めなかった画像の代わりの文': `<img src="/missing.png" width="400" height="60" style="${RED}" alt="${MAIL}">`,
  'ダイアログ': `<dialog id="dlg" style="${RED}">${MAIL}</dialog><script>dlg.showModal()</script>`,
  '大きい字': `<p style="${RED};font-size:60px;line-height:.6;margin:40px 0">${MAIL}</p>`,
  '拡大した親の中': `<div style="transform:scale(1.7);transform-origin:0 0;height:60px"><p style="${RED}">${MAIL}</p></div>`,
  '行頭の印': `<style>.mk::marker{content:"${MAIL} ";${RED}}</style><ul style="padding-left:400px"><li class="mk">項目</li></ul>`,
  '行頭の印の種類': `<ul style='padding-left:400px;list-style-type:"${MAIL} ";${RED}'><li><span style="color:#000">項目</span></li></ul>`,
  '選択肢の組の名前': `<select size="4" style="${RED}"><optgroup label="${MAIL}"><option style="color:#000">項目</option></optgroup></select>`,
  '図の部品の使い回し': `<svg width="0" height="0"><symbol id="sy"><text y="25" fill="rgb(255,0,0)">${MAIL}</text></symbol></svg><svg width="400" height="40"><use href="#sy"/></svg>`,
  '開いた折りたたみ': `<details open><summary>連絡先</summary><p style="${RED}">${MAIL}</p></details>`,
};
/** 文字を読み取れない所 */
const OPAQUE: Record<string, string> = {
  '画像': `<img src="${svg(300, 60)}">`,
  'canvas': `<canvas id="cv" width="300" height="60"></canvas><script>const g=cv.getContext('2d');g.fillStyle='rgb(255,0,0)';g.fillRect(0,0,300,60)</script>`,
  '埋め込みの枠': `<iframe width="300" height="60" srcdoc="<body style='margin:0;background:rgb(255,0,0)'>"></iframe>`,
};

test('伏せる指定に合う文字は、画面にどう出ていても、塗ってから返す', async (t) => {
  await bothWays(async (shoot) => {
    for (const [name, form] of Object.entries(FORMS)) {
      await t.test(name, async () => {
        const { bare, masked, text } = await shoot(html(`${form}<p style="color:rgb(0,0,255)">関係のない文</p>`));
        // 伏せる設定がなければ写る（赤い字が本当に出ていることの確かめ）
        assert.ok((await colorsOf(bare)).red > 20, '設定がなければ、そのまま写る');
        const c = await colorsOf(masked);
        assert.equal(c.red, 0, '伏せる文字が残っている');
        assert.ok(c.painted > 100, '塗ってある');
        if (name !== 'ダイアログ') assert.ok(c.blue > 20, '関係のない文は残す');
        assert.match(text, /塗った所/);
        assert.ok(!text.includes(MAIL));
      });
    }
  });
});

test('文字を読み取れない所（画像・canvas・埋め込みの枠）は、伏せる設定があるときだけ塗る', async (t) => {
  await bothWays(async (shoot) => {
    for (const [name, part] of Object.entries(OPAQUE)) {
      await t.test(name, async () => {
        const { bare, masked } = await shoot(html(part));
        assert.ok((await colorsOf(bare)).red > 10_000);
        assert.equal((await colorsOf(masked)).red, 0);
      });
    }
  });
});
