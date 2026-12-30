// こもれび雑貨店のクライアント側スクリプト
(() => {
  const variant = document.body.dataset.variant || 'a';
  const bugs = document.body.dataset.bugs === '1';
  const cookie = (name) => document.cookie.split('; ').find((c) => c.startsWith(name + '='))?.split('=')[1];

  const yen = (n) => `¥${n.toLocaleString('ja-JP')}`;

  const toast = (text) => {
    const el = document.getElementById('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.classList.remove('show'), 2500);
  };

  // Cookie同意ダイアログ
  document.querySelectorAll('[data-consent-value]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.cookie = `consent=${btn.dataset.consentValue}; path=/; max-age=31536000`;
      document.querySelector('[data-consent]')?.remove();
    });
  });

  // カートに追加
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-add-to-cart]');
    if (!btn) return;
    const id = Number(btn.dataset.addToCart);
    let qty = 1;
    let color;
    if (btn.hasAttribute('data-from-form')) {
      const form = btn.closest('form');
      qty = Number(form.querySelector('[name=qty]').value) || 1;
      color = form.querySelector('[name=color]:checked')?.value;
    }
    btn.disabled = true;
    const res = await fetch('/api/cart', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, qty, color }),
    });
    const data = await res.json();
    btn.disabled = false;
    document.querySelectorAll('.cart-count').forEach((el) => (el.textContent = data.count));
    toast(`「${data.name}」をカートに追加しました`);
  });

  // お気に入り
  document.querySelectorAll('[data-favorite]').forEach((btn) => {
    const off = btn.textContent;
    btn.addEventListener('click', () => {
      const on = btn.getAttribute('aria-pressed') !== 'true';
      btn.setAttribute('aria-pressed', String(on));
      btn.textContent = on ? btn.dataset.labelOn : off;
      toast(on ? 'お気に入りに追加しました' : 'お気に入りから外しました');
    });
  });

  // タブ
  document.querySelectorAll('[role=tablist]').forEach((list) => {
    list.querySelectorAll('[role=tab]').forEach((tab) => {
      tab.addEventListener('click', () => {
        list.querySelectorAll('[role=tab]').forEach((t) => {
          const selected = t === tab;
          t.setAttribute('aria-selected', String(selected));
          document.getElementById(t.getAttribute('aria-controls')).hidden = !selected;
        });
      });
    });
  });

  // 注文手続き：支払い方法・配送方法に応じて、入力欄と支払い合計を切り替える
  const checkout = document.querySelector('form.checkout');
  if (checkout) {
    const sync = () => {
      const pay = checkout.querySelector('[name=payment]:checked')?.value;
      const del = checkout.querySelector('[name=delivery]:checked')?.value;
      checkout.querySelector('.when-card').hidden = pay !== 'card';
      checkout.querySelector('.when-scheduled').hidden = del !== 'scheduled';
      const fee = [...checkout.querySelectorAll('[data-fee]:checked')].reduce((n, r) => n + Number(r.dataset.fee), 0);
      const sum = checkout.querySelector('[data-pay-total]');
      checkout.querySelector('[data-fee-total]').textContent = yen(fee);
      sum.textContent = yen(Number(sum.dataset.payTotal) + fee);
    };
    checkout.addEventListener('change', sync);
    sync();
  }

  // 商品詳細ページのメルマガ登録ポップアップ（初回表示から少し遅れて出る）
  if (location.pathname.startsWith('/products/') && !sessionStorage.getItem('nl-dismissed') && cookie('demo_nopopup') !== '1') {
    setTimeout(() => {
      if (document.querySelector('[data-consent]')) return; // Cookie同意が先
      const wrap = document.createElement('div');
      wrap.className = 'overlay';
      wrap.innerHTML = `
        <div role="dialog" aria-modal="true" aria-labelledby="nl-title" class="dialog" data-qa="nl-dialog">
          <button class="close" data-nl-close data-qa="nl-close"${variant === 'a' ? '' : ''}>${variant === 'a' ? '閉じる' : '×'}</button>
          <h2 id="nl-title">メルマガ登録で10%OFFクーポン</h2>
          <p>新商品やセールの情報をお届けします。</p>
          <label for="nl-email">メールアドレス</label>
          <input id="nl-email" type="email" data-qa="nl-email">
          <button class="primary" data-nl-subscribe data-qa="nl-subscribe">${variant === 'a' ? '登録する' : '受け取る'}</button>
        </div>`;
      document.body.appendChild(wrap);
      const done = (msg) => {
        sessionStorage.setItem('nl-dismissed', '1');
        wrap.remove();
        if (msg) toast(msg);
      };
      wrap.querySelector('[data-nl-close]').addEventListener('click', () => done());
      wrap.querySelector('[data-nl-subscribe]').addEventListener('click', () => done('クーポンをメールでお送りしました'));
    }, 700);
  }

  // 商品管理：公開スイッチと削除確認ダイアログ
  document.querySelectorAll('[role=switch]').forEach((sw) => {
    sw.addEventListener('click', () => sw.setAttribute('aria-checked', String(sw.getAttribute('aria-checked') !== 'true')));
  });
  const delDialog = document.querySelector('[data-delete-dialog]');
  if (delDialog) {
    let target = null;
    document.querySelectorAll('[data-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        target = btn;
        delDialog.querySelector('#del-desc').textContent = `「${btn.dataset.name}」を本当に削除しますか？`;
        delDialog.hidden = false;
      });
    });
    delDialog.querySelector('[data-delete-cancel]').addEventListener('click', () => (delDialog.hidden = true));
    delDialog.querySelector('[data-delete-confirm]').addEventListener('click', () => {
      delDialog.hidden = true;
      target.closest('tr').remove();
      toast(`「${target.dataset.name}」を削除しました`);
    });
    if (bugs) {
      // 仕込みバグ：管理画面でJavaScriptエラーが出る
      setTimeout(() => {
        const stats = undefined;
        document.title = stats.total;
      }, 0);
    }
  }
})();
