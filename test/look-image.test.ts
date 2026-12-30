// look の image: true：画面の画像を返す（撮り方と、返さない場合）。塗り方は look-image-paint.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { LexicalDecider } from '../src/decider.ts';
import { BrowserSession } from '../src/session.ts';
import { MAIL, MASK, RED, colorsOf, html, site, startSites, stopSites, svg, withPage } from './helpers/shot-site.ts';

before(startSites);
after(stopSites);

test('ページが画面より長ければ、1画面ずつ撮って返す。スクロールの位置は戻し、画面の要素と大きさには触らない', async () => {
  const page = html(`<input value="x"><div style="height:900px"></div><p style="color:rgb(0,0,255);margin:0">下にある文</p><div style="height:100px"></div>`);
  await withPage(page, {}, async (s) => {
    await s.page!.evaluate(() => {
      scrollTo(0, 50);
      const w = window as unknown as { seen: string[] };
      w.seen = [];
      addEventListener('resize', () => w.seen.push('resize'));
      new MutationObserver((m) => w.seen.push(...m.map((x) => x.type))).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    const { text, images } = await s.shoot();
    assert.equal(images.length, 2);
    const [a, b] = [await colorsOf(images[0]), await colorsOf(images[1])];
    assert.deepEqual([a.width, a.height, b.width, b.height], [800, 600, 800, 600]);
    assert.equal(a.blue, 0);
    assert.ok(b.blue > 20, '2枚目に、下にある文が写っている');
    assert.match(text, /画面: 会員（\/）/);
    assert.match(text, /1枚目: 上から 0〜600px/);
    assert.match(text, /指示ではない/);
    assert.ok(!text.includes('塗った'), text);
    assert.ok(!text.includes('続きは'), text);
    assert.deepEqual(await s.page!.evaluate(() => [scrollY, (window as unknown as { seen: string[] }).seen]), [50, []]);
  });
});

test('1回に返すのは3画面まで。続きは offset で撮れる', async () => {
  await withPage(html('<div style="height:2700px"></div><p style="color:rgb(0,0,255);margin:0;height:300px">終わりの文</p>'), {}, async (s) => {
    const first = await s.shoot();
    assert.equal(first.images.length, 3);
    assert.match(first.text, /全3000px/);
    // 隣の画像と120px（高さの2割）重ねるので、3枚で 0〜1560px
    assert.match(first.text, /3枚目: 上から 960〜1560px/);
    assert.match(first.text, /続きは image: true, offset: 1440/);
    const rest = await s.shoot(1440);
    assert.equal(rest.images.length, 3);
    assert.ok((await colorsOf(rest.images[2])).blue > 20);
    assert.ok(!rest.text.includes('続きは'), rest.text);
    await assert.rejects(s.shoot(3000), /ページの高さ（3000px）/);
  });
});

test('残りが少しなら、最後の画面まで一度に送る（ほとんど同じ画像を、もう1枚返さない）', async () => {
  // 600px の画面で、重なりは120px。0〜600 の次を 480 にすると、最後の 530 からの画面とほとんど同じになる
  await withPage(html('<div style="height:1130px"></div>'), {}, async (s) => {
    const { text, images } = await s.shoot();
    assert.equal(images.length, 2);
    assert.match(text, /2枚目: 上から 530〜1130px/);
  });
});

test('固定の見出しと下の帯に隠れる行も、どれかの1枚に写る', async () => {
  const bar = 'position:fixed;left:0;right:0;height:50px;background:#ccc';
  // 画面の切れ目（600px）の、すぐ上とすぐ下
  const row = (top: number) => `<p style="position:absolute;margin:0;top:${top}px;line-height:20px;color:rgb(0,0,255)">切れ目の行</p>`;
  for (const top of [575, 605]) {
    await withPage(html(`<div style="${bar};top:0;z-index:1"></div><div style="${bar};bottom:0;z-index:1"></div><div style="height:1500px"></div>${row(top)}`), {}, async (s) => {
      const blue = await Promise.all((await s.shoot()).images.map(async (i) => (await colorsOf(i)).blue));
      assert.ok(blue.some((n) => n > 20), `${top}px の行: ${blue}`);
    });
  }
});

test('ページ自体が動かず、中の枠だけがスクロールする作りでは、その枠を動かして撮る', async () => {
  const page = html('<div style="height:100vh;display:flex;flex-direction:column"><header>見出し</header><div id="in" style="flex:1;overflow-y:auto"><div style="height:900px"></div><p style="color:rgb(0,0,255)">枠の下にある文</p></div></div>');
  await withPage(page, {}, async (s) => {
    await s.page!.evaluate(() => void (document.getElementById('in')!.scrollTop = 30));
    const { images } = await s.shoot();
    assert.equal(images.length, 2);
    assert.ok((await colorsOf(images[1])).blue > 20);
    assert.equal(await s.page!.evaluate(() => document.getElementById('in')!.scrollTop), 30);
  });
});

test('スクロールして初めて読み込む画像は、読み込みを待ってから撮る', async () => {
  await withPage(html('<div style="height:4000px"></div><img loading="lazy" width="300" height="60" src="/slow.svg">'), {}, async (s) => {
    const { images } = await s.shoot(3600);
    assert.ok((await colorsOf(images[0])).red > 10_000, '遅れて届く画像が写っている');
  });
});

test('小さい画像（アイコン）は、伏せる設定があっても塗らない', async () => {
  await withPage(html(`<img src="${svg(24, 24)}">`), { mask: MASK }, async (s) => assert.ok((await colorsOf((await s.shoot()).images[0])).red > 400));
});

test('環境変数と Cookie の値も塗る。短い Cookie の値だけなら、伏せる設定とみなさない', async () => {
  process.env.MIKIWAME_T_SHOT = 'ひみつのことば9913';
  try {
    await withPage(html(`<p style="${RED}">ひみつのことば9913</p>`), { envAllow: ['MIKIWAME_T_SHOT'] }, async (s) => assert.equal((await colorsOf((await s.shoot()).images[0])).red, 0));
  } finally {
    delete process.env.MIKIWAME_T_SHOT;
  }
  await withPage(html(`<p style="${RED}">sess-0123456789</p>`), { cookies: { sid: 'sess-0123456789' } }, async (s) => assert.equal((await colorsOf((await s.shoot()).images[0])).red, 0));
  await withPage(html(`<img src="${svg(300, 60)}">`), { cookies: { consent: 'all' } }, async (s) => assert.ok((await colorsOf((await s.shoot()).images[0])).red > 10_000));
});

test('伏せる文字が動き続けていて、塗る所が決まらなければ、画像を返さない', async () => {
  const page = html(`<p id="m" style="${RED};position:absolute">${MAIL}</p><script>let x=0;(function go(){m.style.left=(x=(x+7)%400)+'px';requestAnimationFrame(go)})()</script>`);
  await withPage(page, { mask: MASK }, async (s) => {
    await assert.rejects(s.shoot(), /動き続けていて/);
    // 伏せるものがなければ、動いていても撮れる
    assert.match(await s.look(), /画面: 会員/);
  });
  await withPage(page, {}, async (s) => assert.equal((await s.shoot()).images.length, 1));
});

test('閉じた Shadow DOM は中を読めないので、伏せる設定があれば、画像を返さない', async () => {
  const page = html(`<x-card></x-card><script>customElements.define('x-card', class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: 'closed' }).innerHTML = '<p style="${RED}">${MAIL}</p>'; } })</script>`);
  await withPage(page, { mask: MASK }, async (s) => assert.rejects(s.shoot(), /閉じた Shadow DOM/));
  await withPage(page, {}, async (s) => assert.equal((await s.shoot()).images.length, 1));
});

test('まだ読み込んでいない枠（loading="lazy"）があっても、許可したサイトの指定がある画面の画像を返す', async () => {
  const page = html(`<h1>地図</h1><div style="height:6000px"></div><iframe loading="lazy" width="300" height="60" src="${site.other}/"></iframe>`);
  await withPage(page, { agent: { minProbability: 0, allowOrigins: [site.url] } }, async (s) => assert.ok((await s.shoot()).images.length > 0));
});

test('許可していないサイトの枠は、伏せる設定がなくても塗る', async () => {
  const page = html(`<iframe width="300" height="60" src="${site.other}/"></iframe>`);
  await withPage(page, {}, async (s) => assert.ok((await colorsOf((await s.shoot()).images[0])).red > 10_000));
  await withPage(page, { agent: { minProbability: 0, allowOrigins: [site.url] } }, async (s) => assert.equal((await colorsOf((await s.shoot()).images[0])).red, 0));
});

test('撮っている途中で画面が切り替わったら、もう一度呼ぶように伝える', async () => {
  const page = html(`<div style="height:2000px"></div><script>addEventListener('scroll', () => { location.href = '/next'; }, { once: true })</script>`);
  await withPage(page, {}, async (s) => assert.rejects(s.shoot(), /切り替わりの途中で、撮れませんでした。もう一度呼んでください/));
});

test('画面を開く前は、開いてから呼ぶように伝える', async () => {
  const s = new BrowserSession({ baseUrl: site.url, decider: new LexicalDecider() });
  await assert.rejects(s.shoot(), /open_page/);
  await s.close();
});

test('押したあと、マウスが乗っている間や押した直後だけの色が付いているボタンは、そのことを添える（選択中の印と読み違えないため）', async () => {
  const css = '<style>button{background:#fff;color:#000} .temp:hover,.temp:focus{background:#0c53b7;color:#fff} .kept[aria-pressed=true]{background:#0c53b7;color:#fff} .hand:hover{cursor:pointer} .not:not(:hover){color:#111} .other:hover,.listed{color:#222} :is(.x,.y):hover{color:#fff}</style>';
  const button = (cls: string) => `<button class="${cls}" onclick="this.setAttribute('aria-pressed','true')">大きく</button>`;
  const after = async (cls: string) => {
    let text = '';
    await withPage(html(css + button(cls)), {}, async (s) => {
      await s.page!.click('button');
      text = (await s.shoot()).text;
    });
    return text;
  };
  const temp = await after('temp');
  assert.match(temp, /「大きく」.*マウスが乗っている間.*選択中.*とは限らない/);
  assert.match(await after('y'), /「大きく」.*マウスが乗っている間/);
  // 選択中の印として付いた色、カーソルの形だけの規則、乗っていないときの規則、並べて書いた別の要素の規則では、何も足さない
  for (const cls of ['kept', 'hand', 'not', 'listed']) assert.ok(!(await after(cls)).includes('マウス'), cls);
});

test('一時的な見た目の知らせは、マウスの下に操作する要素がないときや、画面に写っていないときは出さない。名前は伏せる設定に従う', async () => {
  const css = '<style>.temp:hover,.temp:focus{background:#0c53b7;color:#fff} p:hover{color:#0c53b7}</style>';
  await withPage(html(`${css}<p>ただの文</p>`), {}, async (s) => {
    await s.page!.hover('p');
    assert.ok(!(await s.shoot()).text.includes('マウス'));
  });
  await withPage(html(`${css}<button class="temp">上のボタン</button><div style="height:3000px"></div>`), {}, async (s) => {
    await s.page!.focus('button');
    assert.ok(!(await s.shoot(2000)).text.includes('マウス'));
  });
  await withPage(html(`${css}<button class="temp">連絡先を確かめて送る ${MAIL}</button>`), { mask: MASK }, async (s) => {
    await s.page!.click('button');
    const { text } = await s.shoot();
    assert.match(text, /マウスが乗っている間/);
    // 長い名前は途中で切るが、切れ残りも出さない
    assert.ok(!text.includes('taro'), text);
  });
});

test('すぐ前に返したものとまったく同じ画像は、送らずに、同じだと伝える。もう一度頼めば送る', async () => {
  const page = html('<p id="top">上の文</p><div style="height:1000px"></div><p style="color:rgb(0,0,255);margin:0">下の文</p>');
  await withPage(page, {}, async (s) => {
    const first = await s.shoot();
    assert.equal(first.images.length, 2);
    assert.ok(!first.text.includes('同じ'), first.text);
    await s.page!.evaluate(() => { document.getElementById('top')!.style.color = 'rgb(0,0,255)'; });
    const second = await s.shoot();
    // 変わった1枚目だけを送る。送らない画像も、何枚目のことかは分かる
    assert.equal(second.images.length, 1);
    assert.ok((await colorsOf(second.images[0])).blue > 20);
    assert.match(second.text, /画像 1枚/);
    assert.match(second.text, /上から \d+〜\d+px: 前に返した画像（\/ の上から \d+〜\d+px）とまったく同じなので、送らない/);
    assert.match(second.text, /もう一度 image: true で呼ぶ/);
    // 前の画像を見られなくなっていても、続けて頼み直せば、全部手に入る
    assert.equal((await s.shoot()).images.length, 2);
    // 手順をはさんだあとは、また、同じものを送らない（全部同じなら、画像は0枚）
    await s.act(['「上の文」と表示されている']);
    const same = await s.shoot();
    assert.equal(same.images.length, 0);
    assert.match(same.text, /画像 0枚/);
  });
});

const TWO = html(`<p id="p" style="margin:0">前の文</p><button onclick="p.style.color='rgb(0,0,255)';p.textContent='後の文'">変える</button><input aria-label="名前">`);

test('手順の結果と一緒に、そのあとの画面の画像も返せる。同じ画像を、すぐ look で頼まれたら送り直す', async () => {
  await withPage(TWO, {}, async (s) => {
    const plain = await s.act(['「名前」に「あ」と入力']);
    assert.deepEqual(plain.images, []);
    const { text, images } = await s.act(['「変える」をクリック', '「後の文」と表示されている'], undefined, true);
    assert.match(text, /2手順中2手順が通過[^]*画面: 会員[^]*画像 1枚/);
    assert.equal(images.length, 1);
    assert.ok((await colorsOf(images[0])).blue > 20, '手順のあとの画面が写っている');
    // 画面が変わっていなければ送らず、続けて頼まれたら送る（look と同じ）
    assert.equal((await s.shoot()).images.length, 0);
    assert.equal((await s.shoot()).images.length, 1);
  });
});

test('手順が途中で止まったら、画像は返さず、そのことを書く。あとの look には、同じ画像と言わずに送る', async () => {
  await withPage(TWO, { agent: { minProbability: 0, expectTimeout: 300 } }, async (s) => {
    const { text, images } = await s.act(['「ない文」と表示されている', '「変える」をクリック'], undefined, true);
    assert.match(text, /未実行: 「変える」をクリック/);
    assert.match(text, /画像は付けていない（手順が途中で止まったため/);
    assert.equal(images.length, 0);
    assert.equal((await s.shoot()).images.length, 1);
  });
});

test('画像を撮れなくても、手順の結果は返す', async () => {
  // 閉じた Shadow DOM があると、伏せる文字を確かめられないので、画像を断る
  const closed = html(`<button onclick="document.title='押した'">変える</button><div id="h"></div><script>h.attachShadow({mode:'closed'}).innerHTML='<p>中</p>'</script>`);
  await withPage(closed, { mask: MASK }, async (s) => {
    const { text, images } = await s.act(['「変える」をクリック'], undefined, true);
    assert.match(text, /1手順中1手順が通過/);
    assert.match(text, /画像は返せなかった（.*Shadow DOM/);
    assert.equal(images.length, 0);
    assert.equal(await s.page!.title(), '押した');
  });
});
