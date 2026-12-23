(() => {
  if (window.__hm) return;
  window.__hm = true;

  const FILE = location.pathname;
  const CONTEXT = 60;
  const WIDTH = 360;
  const POLL_MS = 1500;

  const call = async (name, body) => {
    const res = await fetch(
      `/__hm/${name}?file=${encodeURIComponent(FILE)}`,
      body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    );
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  };

  const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (v === true) el.setAttribute(k, '');
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    el.append(...kids.flat().filter((x) => x != null && x !== false));
    return el;
  };

  // ---------- 本文のテキストと位置 ----------

  function buildIndex() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        n.parentElement && !n.parentElement.closest('script,style,noscript,template')
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT,
    });
    const nodes = [];
    let text = '';
    for (let n; (n = walker.nextNode()); ) {
      nodes.push({ node: n, start: text.length });
      text += n.data;
    }
    return { nodes, text };
  }

  function rangeOffsets(range, idx) {
    let s = -1;
    let e = -1;
    for (const { node, start } of idx.nodes) {
      if (!range.intersectsNode(node)) continue;
      const a = node === range.startContainer ? range.startOffset : 0;
      const b = node === range.endContainer ? range.endOffset : node.length;
      if (b <= a) continue;
      if (s < 0) s = start + a;
      e = start + b;
    }
    if (s < 0) return null;
    const raw = idx.text.slice(s, e);
    s += raw.length - raw.trimStart().length;
    e -= raw.length - raw.trimEnd().length;
    return e > s ? [s, e] : null;
  }

  function toRange(idx, s, e) {
    const range = document.createRange();
    const startAt = idx.nodes.find((n) => n.start + n.node.length > s);
    const endAt = idx.nodes.find((n) => n.start + n.node.length >= e);
    if (!startAt || !endAt) return null;
    range.setStart(startAt.node, s - startAt.start);
    range.setEnd(endAt.node, e - endAt.start);
    return range;
  }

  const commonTail = (a, b) => {
    let n = 0;
    while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
    return n;
  };
  const commonHead = (a, b) => {
    let n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n++;
    return n;
  };

  // 同じ文言が何度も出るページでは、保存しておいた前後の文がいちばん合う場所を選ぶ
  function locate(idx, t) {
    if (!t.quote) return null;
    let best = -1;
    let bestScore = -1;
    for (let i = idx.text.indexOf(t.quote); i >= 0; i = idx.text.indexOf(t.quote, i + 1)) {
      const end = i + t.quote.length;
      const score =
        commonTail(idx.text.slice(Math.max(0, i - t.prefix.length), i), t.prefix) +
        commonHead(idx.text.slice(end, end + t.suffix.length), t.suffix);
      if (score > bestScore) {
        best = i;
        bestScore = score;
      }
    }
    return best < 0 ? null : [best, best + t.quote.length];
  }

  function headingBefore(node) {
    let found = '';
    for (const el of document.body.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      if (el.contains(node) || el.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) {
        found = el.textContent.trim();
      } else break;
    }
    return found;
  }

  // ---------- 状態 ----------

  let state = { threads: [], listening: false };
  let stateKey = '';
  let loadedMtime = null;
  let stale = false;
  let index = buildIndex();
  const located = new Map();
  let activeId = null;
  let composer = null;
  const replyDrafts = {};
  let collapsed = false;
  let pendingSel = null;
  let busy = false;
  let errorText = '';

  const hasDraft = () => Boolean(composer?.text.trim()) || Object.values(replyDrafts).some((v) => v.trim());
  const unsentCount = () =>
    state.threads.reduce((n, t) => n + t.messages.filter((m) => m.role === 'user' && !m.sent).length, 0) +
    (composer?.text.trim() ? 1 : 0) +
    Object.values(replyDrafts).filter((v) => v.trim()).length;
  const waitingCount = () =>
    state.threads.filter((t) => {
      for (let i = t.messages.length - 1; i >= 0; i--) {
        if (t.messages[i].role === 'ai') return false;
        if (t.messages[i].sent) return true;
      }
      return false;
    }).length;

  // ---------- 表示 ----------

  const pageStyle = h('style');
  pageStyle.textContent = `
    ::highlight(hm-comment) { background: #ffe680; color: #111; }
    ::highlight(hm-active) { background: #ffb347; color: #111; }
  `;
  document.head.append(pageStyle);

  const host = h('div', { id: 'hm-host' });
  const root = host.attachShadow({ mode: 'open' });
  document.documentElement.append(host);

  const style = h('style');
  style.textContent = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif; }
    .side { position: fixed; top: 0; right: 0; bottom: 0; width: ${WIDTH}px; background: #fafaf8; color: #222;
      border-left: 1px solid #d8d6d0; display: flex; flex-direction: column; font-size: 13px; line-height: 1.6; z-index: 2147483646; }
    .head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #e4e2dc; }
    .head b { font-size: 14px; flex: 1; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #bbb; flex: none; }
    .dot.on { background: #2e9e5b; }
    .status { padding: 6px 12px; color: #666; font-size: 12px; border-bottom: 1px solid #e4e2dc; }
    .banner { padding: 8px 12px; background: #fff4d6; border-bottom: 1px solid #ecd9a0; font-size: 12px; }
    .error { padding: 8px 12px; background: #fde4e1; color: #8a1c12; font-size: 12px; }
    .list { flex: 1; overflow-y: auto; padding: 10px 12px; display: flex; flex-direction: column; gap: 10px; }
    .empty { color: #777; padding: 12px 4px; }
    .card { background: #fff; border: 1px solid #dddad3; border-radius: 8px; padding: 10px; }
    .card.active { border-color: #e0962c; box-shadow: 0 0 0 2px #ffdca8; }
    .quote { border-left: 3px solid #f0c24a; padding-left: 8px; color: #555; font-size: 12px; cursor: pointer;
      display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; margin-bottom: 8px; }
    .quote.lost { border-left-color: #c8c8c8; cursor: default; }
    .note { color: #999; font-size: 11px; margin-bottom: 6px; }
    .msg { white-space: pre-wrap; overflow-wrap: anywhere; padding: 6px 8px; border-radius: 6px; margin-top: 6px; position: relative; }
    .msg.user { background: #f1f0ec; }
    .msg.ai { background: #e9f1fb; }
    .who { display: block; font-size: 11px; color: #777; }
    .who .tag { color: #b06a00; margin-left: 6px; }
    textarea { width: 100%; min-height: 34px; resize: vertical; border: 1px solid #cfccc4; border-radius: 6px; padding: 6px 8px;
      font-size: 13px; line-height: 1.5; margin-top: 8px; background: #fff; color: #222; }
    textarea:focus { outline: 2px solid #8ab4f0; outline-offset: -1px; }
    .row { display: flex; gap: 6px; justify-content: flex-end; margin-top: 6px; }
    button { font-size: 12px; border: 1px solid #c9c6be; background: #fff; color: #222; border-radius: 6px; padding: 4px 10px; cursor: pointer; }
    button:hover { background: #f1f0ec; }
    button.link { border: none; background: none; color: #888; padding: 2px 4px; }
    button.x { position: absolute; top: 2px; right: 2px; border: none; background: none; color: #999; padding: 2px 6px; }
    .foot { padding: 10px 12px; border-top: 1px solid #e4e2dc; display: flex; flex-direction: column; gap: 6px; }
    button.send { background: #1f5fd0; color: #fff; border-color: #1f5fd0; font-size: 14px; padding: 9px; font-weight: 600; }
    button.send:hover { background: #1a51b3; }
    button.send:disabled { background: #b9c3d6; border-color: #b9c3d6; cursor: default; }
    .tab { position: fixed; top: 12px; right: 0; background: #1f5fd0; color: #fff; border: none; border-radius: 8px 0 0 8px;
      padding: 8px 10px; font-size: 13px; z-index: 2147483646; }
    .tab:hover { background: #1a51b3; }
    .float { position: absolute; background: #222; color: #fff; border: none; border-radius: 6px; padding: 6px 12px; font-size: 13px;
      box-shadow: 0 2px 8px rgba(0,0,0,.3); z-index: 2147483647; }
    .float:hover { background: #000; }
  `;
  const mount = h('div');
  const floatBtn = h(
    'button',
    {
      class: 'float',
      hidden: true,
      // ボタンを押した時点で選択が外れないようにする
      onmousedown: (e) => e.preventDefault(),
      onclick: () => startComposer(),
    },
    'コメントする',
  );
  root.append(style, mount, floatBtn);

  function paint() {
    index = buildIndex();
    located.clear();
    const normal = [];
    const active = [];
    for (const t of state.threads) {
      const loc = locate(index, t);
      if (!loc) continue;
      located.set(t.id, loc);
      const range = toRange(index, ...loc);
      if (range) (t.id === activeId ? active : normal).push(range);
    }
    if (composer?.loc) {
      const range = toRange(index, ...composer.loc);
      if (range) active.push(range);
    }
    if (window.Highlight && CSS.highlights) {
      CSS.highlights.set('hm-comment', new Highlight(...normal));
      CSS.highlights.set('hm-active', new Highlight(...active));
    }
  }

  function scrollToThread(id) {
    const loc = located.get(id);
    const rect = loc && toRange(index, ...loc)?.getBoundingClientRect();
    if (rect) window.scrollTo({ top: rect.top + window.scrollY - window.innerHeight / 3, behavior: 'smooth' });
  }

  function updateFoot() {
    const btn = root.querySelector('.send');
    if (!btn) return;
    const n = unsentCount();
    btn.disabled = busy || n === 0;
    btn.textContent = n ? `保存してAIに送る（${n}件）` : '保存してAIに送る';
  }

  function threadCard(t) {
    const here = located.has(t.id);
    const card = h('div', { class: 'card' + (t.id === activeId ? ' active' : ''), 'data-id': t.id });
    if (t.quote) {
      card.append(
        h(
          'div',
          {
            class: 'quote' + (here ? '' : ' lost'),
            onclick: () => {
              activeId = t.id;
              render();
              paint();
              scrollToThread(t.id);
            },
          },
          t.quote.replace(/\s+/g, ' '),
        ),
      );
      if (!here) card.append(h('div', { class: 'note' }, 'この箇所は今のページには見つかりません'));
    } else {
      card.append(h('div', { class: 'note' }, 'ページ全体へのコメント'));
    }
    t.messages.forEach((m, i) => {
      const unsent = m.role === 'user' && !m.sent;
      card.append(
        h(
          'div',
          { class: 'msg ' + m.role },
          h('span', { class: 'who' }, m.role === 'ai' ? 'AI' : 'あなた', unsent && h('span', { class: 'tag' }, '未送信')),
          m.text,
          unsent &&
            h('button', { class: 'x', title: '消す', onclick: () => op({ op: 'deleteMessage', id: t.id, index: i }) }, '×'),
        ),
      );
    });
    card.append(
      h('textarea', {
        rows: 1,
        placeholder: '続けて書く…',
        'data-key': 'reply-' + t.id,
        oninput: (e) => {
          replyDrafts[t.id] = e.target.value;
          updateFoot();
        },
      }),
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            class: 'link',
            onclick: () => {
              if (confirm('このコメントをやり取りごと削除しますか？')) op({ op: 'deleteThread', id: t.id });
            },
          },
          '削除',
        ),
      ),
    );
    card.querySelector('textarea').value = replyDrafts[t.id] || '';
    return card;
  }

  function composerCard() {
    const submit = async () => {
      if (await flushComposer()) render();
    };
    const card = h(
      'div',
      { class: 'card active' },
      composer.quote
        ? h('div', { class: 'quote' }, composer.quote.replace(/\s+/g, ' '))
        : h('div', { class: 'note' }, 'ページ全体へのコメント'),
      h('textarea', {
        rows: 3,
        placeholder: '質問や頼みたいことを書く（⌘+Enter で追加）',
        'data-key': 'composer',
        oninput: (e) => {
          composer.text = e.target.value;
          updateFoot();
        },
        onkeydown: (e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit();
        },
      }),
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            onclick: () => {
              composer = null;
              render();
              paint();
            },
          },
          'やめる',
        ),
        h('button', { onclick: submit }, '追加'),
      ),
    );
    card.querySelector('textarea').value = composer.text;
    return card;
  }

  function render() {
    document.documentElement.style.marginRight = collapsed ? '' : WIDTH + 'px';

    const focused = root.activeElement;
    const focusKey = focused?.dataset?.key;
    const caret = focusKey ? [focused.selectionStart, focused.selectionEnd] : null;

    if (collapsed) {
      const n = state.threads.length;
      mount.replaceChildren(
        h(
          'button',
          {
            class: 'tab',
            onclick: () => {
              collapsed = false;
              render();
            },
          },
          n ? `コメント ${n}` : 'コメント',
        ),
      );
      return;
    }

    const order = (t) => located.get(t.id)?.[0] ?? Infinity;
    const threads = [...state.threads].sort((a, b) => order(a) - order(b));
    const waiting = waitingCount();

    mount.replaceChildren(
      h(
        'div',
        { class: 'side' },
        h(
          'div',
          { class: 'head' },
          h('span', { class: 'dot' + (state.listening ? ' on' : '') }),
          h('b', {}, 'コメント'),
          h(
            'button',
            {
              onclick: () => {
                composer = { quote: '', prefix: '', suffix: '', heading: '', text: '', loc: null };
                render();
                root.querySelector('[data-key="composer"]')?.focus();
              },
            },
            'ページ全体に',
          ),
          h(
            'button',
            {
              title: '閉じる',
              onclick: () => {
                collapsed = true;
                render();
              },
            },
            '›',
          ),
        ),
        h(
          'div',
          { class: 'status' },
          state.listening ? 'AIが待機しています。' : 'AIは待機していません。',
          waiting ? ` 返事待ち ${waiting}件。` : '',
        ),
        stale &&
          h(
            'div',
            { class: 'banner' },
            'HTMLが更新されました。 ',
            h('button', { onclick: () => location.reload() }, '読み直す'),
          ),
        errorText && h('div', { class: 'error' }, errorText),
        h(
          'div',
          { class: 'list' },
          composer && composerCard(),
          threads.map(threadCard),
          !composer &&
            threads.length === 0 &&
            h('div', { class: 'empty' }, '本文をドラッグで選択すると、その箇所にコメントを書けます。'),
        ),
        h('div', { class: 'foot' }, h('button', { class: 'send', onclick: sendAll }, '保存してAIに送る')),
      ),
    );
    updateFoot();

    if (focusKey) {
      const el = root.querySelector(`[data-key="${focusKey}"]`);
      if (el) {
        el.focus();
        el.setSelectionRange(...caret);
      }
    }
  }

  // ---------- 操作 ----------

  function accept(next) {
    if (loadedMtime === null) loadedMtime = next.htmlMtime;
    else if (next.htmlMtime !== loadedMtime) {
      // 書きかけを失わないよう、下書きがあるあいだは自動で読み直さない
      if (!hasDraft()) return location.reload();
      stale = true;
    }
    const key = JSON.stringify([next.threads, next.listening, stale]);
    state = next;
    if (key !== stateKey) {
      stateKey = key;
      paint();
      render();
    }
  }

  async function op(body) {
    try {
      accept(await call('op', body));
      errorText = '';
      return true;
    } catch (e) {
      errorText = '保存できませんでした: ' + e.message;
      render();
      return false;
    }
  }

  async function flushComposer() {
    if (!composer) return true;
    const text = composer.text.trim();
    if (!text) return true;
    const { quote, prefix, suffix, heading } = composer;
    const saved = composer;
    composer = null;
    if (await op({ op: 'add', quote, prefix, suffix, heading, text })) return true;
    composer = saved;
    return false;
  }

  async function sendAll() {
    if (busy) return;
    busy = true;
    updateFoot();
    try {
      if (!(await flushComposer())) return;
      for (const [id, text] of Object.entries(replyDrafts)) {
        if (!text.trim()) continue;
        if (!(await op({ op: 'message', id, text }))) return;
        delete replyDrafts[id];
      }
      await op({ op: 'submit' });
    } finally {
      busy = false;
      render();
      paint();
    }
  }

  function startComposer() {
    if (!pendingSel) return;
    const [s, e] = pendingSel.offsets;
    composer = {
      quote: index.text.slice(s, e),
      prefix: index.text.slice(Math.max(0, s - CONTEXT), s),
      suffix: index.text.slice(e, e + CONTEXT),
      heading: pendingSel.heading,
      text: '',
      loc: [s, e],
    };
    pendingSel = null;
    floatBtn.hidden = true;
    collapsed = false;
    activeId = null;
    getSelection().removeAllRanges();
    render();
    paint();
    root.querySelector('[data-key="composer"]')?.focus();
  }

  document.addEventListener('mouseup', (ev) => {
    if (ev.target === host) return;
    setTimeout(() => {
      const sel = getSelection();
      if (!sel.rangeCount || sel.isCollapsed) return;
      const range = sel.getRangeAt(0);
      if (!document.body.contains(range.commonAncestorContainer)) return;
      index = buildIndex();
      const offsets = rangeOffsets(range, index);
      if (!offsets) return;
      pendingSel = { offsets, heading: headingBefore(range.startContainer) };
      const rects = range.getClientRects();
      const last = rects[rects.length - 1] || range.getBoundingClientRect();
      const maxLeft = window.innerWidth - (collapsed ? 0 : WIDTH) - 120;
      floatBtn.style.left = Math.max(8, Math.min(last.right, maxLeft)) + window.scrollX + 'px';
      floatBtn.style.top = last.bottom + 6 + window.scrollY + 'px';
      floatBtn.hidden = false;
    }, 0);
  });

  document.addEventListener('selectionchange', () => {
    if (getSelection().isCollapsed) {
      floatBtn.hidden = true;
      pendingSel = null;
    }
  });

  document.addEventListener('click', (ev) => {
    if (ev.target === host || !getSelection().isCollapsed) return;
    let node;
    let offset;
    if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(ev.clientX, ev.clientY);
      node = pos?.offsetNode;
      offset = pos?.offset;
    } else {
      const r = document.caretRangeFromPoint?.(ev.clientX, ev.clientY);
      node = r?.startContainer;
      offset = r?.startOffset;
    }
    const entry = index.nodes.find((n) => n.node === node);
    if (!entry) return;
    const at = entry.start + offset;
    const hit = [...located].find(([, [s, e]]) => at >= s && at <= e);
    if (!hit) return;
    activeId = hit[0];
    collapsed = false;
    render();
    paint();
    root.querySelector(`.card[data-id="${activeId}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });

  async function poll() {
    try {
      accept(await call('state'));
      if (errorText.startsWith('サーバー')) {
        errorText = '';
        render();
      }
    } catch {
      if (!errorText) {
        errorText = 'サーバーに接続できません。';
        render();
      }
    }
    setTimeout(poll, POLL_MS);
  }

  render();
  poll();
})();
