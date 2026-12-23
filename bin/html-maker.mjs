#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DEFAULT_PORT = 4747;
const PORT_RANGE = 20;
const SELF = fileURLToPath(import.meta.url);
const REPO = path.join(path.dirname(SELF), '..');
const CLIENT_JS = path.join(REPO, 'lib', 'client.js');
const GUIDE = path.join(REPO, 'lib', 'guide.md');
const DEFAULT_PAGES = path.join(os.homedir(), 'html-maker-pages');
const HEARTBEAT_FRESH_MS = 3000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- コメントの保存 ----------

const sidecarPath = (html) => html.replace(/\.html?$/i, '') + '.comments.json';

// tmpdir はサンドボックス内のシェルとサーバーで別になりうるので、HTML の隣に置く
const heartbeatPath = (html) =>
  path.join(path.dirname(html), '.' + path.basename(html).replace(/\.html?$/i, '') + '.waiting');

function load(html) {
  try {
    const data = JSON.parse(fs.readFileSync(sidecarPath(html), 'utf8'));
    data.threads ??= [];
    return data;
  } catch (e) {
    if (e.code === 'ENOENT') return { nextId: 1, threads: [] };
    throw e;
  }
}

function save(html, data) {
  const target = sidecarPath(html);
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, target);
}

// 最後の AI の返事より後に、送信済みのユーザーの発言があるスレッド
function isPending(thread) {
  for (let i = thread.messages.length - 1; i >= 0; i--) {
    const m = thread.messages[i];
    if (m.role === 'ai') return false;
    if (m.sent) return true;
  }
  return false;
}

function applyOp(data, body) {
  const at = new Date().toISOString();
  const find = (id) => {
    const t = data.threads.find((x) => x.id === id);
    if (!t) throw httpError(404, `コメント ${id} がありません`);
    return t;
  };
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  switch (body.op) {
    case 'add': {
      if (!text) throw httpError(400, 'コメントが空です');
      data.nextId = (data.nextId || 1) + 1;
      data.threads.push({
        id: 'c' + (data.nextId - 1),
        quote: String(body.quote || ''),
        prefix: String(body.prefix || ''),
        suffix: String(body.suffix || ''),
        heading: String(body.heading || ''),
        messages: [{ role: 'user', text, at, sent: false }],
      });
      break;
    }
    case 'message':
      if (!text) throw httpError(400, 'コメントが空です');
      find(body.id).messages.push({ role: 'user', text, at, sent: false });
      break;
    case 'deleteMessage': {
      const t = find(body.id);
      const m = t.messages[body.index];
      if (!m || m.role !== 'user' || m.sent) throw httpError(400, '送信済みの発言は消せません');
      t.messages.splice(body.index, 1);
      if (t.messages.length === 0) data.threads = data.threads.filter((x) => x !== t);
      break;
    }
    case 'deleteThread':
      find(body.id);
      data.threads = data.threads.filter((x) => x.id !== body.id);
      break;
    case 'submit':
      for (const t of data.threads) for (const m of t.messages) if (m.role === 'user') m.sent = true;
      break;
    default:
      throw httpError(400, `不明な操作: ${body.op}`);
  }
}

// ---------- サーバー ----------

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

// data-mtime は配信した HTML の版。クライアントはこれと /__hm/state の htmlMtime を比べて更新を知る
function injectClient(html, mtime) {
  const tag = `<script src="/__hm/client.js" data-mtime="${mtime}" defer></script>`;
  const i = html.toLowerCase().lastIndexOf('</body>');
  return i < 0 ? html + tag : html.slice(0, i) + tag + html.slice(i);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 1e6) reject(httpError(413, '大きすぎます'));
      else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(httpError(400, 'JSON を読めません'));
      }
    });
    req.on('error', reject);
  });
}

function cmdServe(dir, port) {
  const root = fs.realpathSync(dir);

  const resolve = (urlPath) => {
    const p = path.join(root, decodeURIComponent(urlPath));
    if (p !== root && !p.startsWith(root + path.sep)) throw httpError(403, 'forbidden');
    return p;
  };

  const state = (html) => {
    let listening = false;
    try {
      listening = Date.now() - fs.statSync(heartbeatPath(html)).mtimeMs < HEARTBEAT_FRESH_MS;
    } catch {}
    return { ...load(html), htmlMtime: fs.statSync(html).mtimeMs, listening };
  };

  const handle = async (req, res) => {
    // DNS リバインディングで外のページからローカルのファイルを読まれないようにする
    const host = (req.headers.host || '').replace(/:\d+$/, '');
    if (host !== '127.0.0.1' && host !== 'localhost') throw httpError(403, 'forbidden');

    const url = new URL(req.url, 'http://localhost');
    const send = (status, type, body) => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
      res.end(body);
    };
    const json = (obj) => send(200, MIME['.json'], JSON.stringify(obj));

    if (url.pathname === '/__hm/info') return json({ root, pid: process.pid });
    if (url.pathname === '/__hm/client.js') return send(200, MIME['.js'], fs.readFileSync(CLIENT_JS));

    if (url.pathname === '/__hm/state' || url.pathname === '/__hm/op') {
      const html = resolve(url.searchParams.get('file') || '');
      if (!/\.html?$/i.test(html) || !fs.existsSync(html)) throw httpError(404, 'not found');
      if (url.pathname === '/__hm/op') {
        // application/json を必須にすると、他オリジンからはプリフライトなしで送れない
        if (req.method !== 'POST' || !/^application\/json/.test(req.headers['content-type'] || '')) {
          throw httpError(400, 'bad request');
        }
        const body = await readBody(req);
        const data = load(html);
        applyOp(data, body);
        save(html, data);
      }
      return json(state(html));
    }

    const file = resolve(url.pathname);
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      throw httpError(404, 'not found');
    }
    if (stat.isDirectory()) {
      const links = fs
        .readdirSync(file)
        .filter((n) => /\.html?$/i.test(n))
        .map((n) => `<li><a href="${encodeURIComponent(n)}">${n.replace(/[<&]/g, '')}</a></li>`)
        .join('');
      return send(200, MIME['.html'], `<!doctype html><meta charset="utf-8"><title>html-maker</title><ul>${links}</ul>`);
    }
    const ext = path.extname(file).toLowerCase();
    if (ext === '.html' || ext === '.htm') {
      // stat は読み込みより前に取ってある。読むあいだに書き換わっても古い版と見なされ、次のポーリングでもう一度更新される
      return send(200, MIME[ext], injectClient(fs.readFileSync(file, 'utf8'), stat.mtimeMs));
    }
    return send(200, MIME[ext] || 'application/octet-stream', fs.readFileSync(file));
  };

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      res.writeHead(e.status || 500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(e.message);
    });
  });
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `ポート ${port} は使用中です` : e.message);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`html-maker: http://127.0.0.1:${port}/ で ${root} を配信しています`);
  });
}

// ---------- CLI ----------

async function serverInfo(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/__hm/info`);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

function htmlArg(file) {
  if (!file) fail('HTML ファイルを指定してください');
  if (!fs.existsSync(file)) fail(`ファイルがありません: ${file}`);
  return fs.realpathSync(file);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const inRoot = (info, html) => html.startsWith(info.root + path.sep);

// 別のフォルダを配信中のサーバーがいるポートは飛ばし、このファイルを配信できるポートを探す
async function findServer(html, firstPort) {
  for (let port = firstPort; port < firstPort + PORT_RANGE; port++) {
    const info = await serverInfo(port);
    if (info && inRoot(info, html)) return port;
  }
  for (let port = firstPort; port < firstPort + PORT_RANGE; port++) {
    if (await serverInfo(port)) continue;
    spawn(process.execPath, [SELF, 'serve', path.dirname(html), '--port', String(port)], {
      detached: true,
      stdio: 'ignore',
    }).unref();
    for (let i = 0; i < 50; i++) {
      await sleep(100);
      const info = await serverInfo(port);
      if (info && inRoot(info, html)) return port;
    }
  }
  fail('サーバーを起動できませんでした');
}

async function cmdOpen(file, firstPort, { browser }) {
  const html = htmlArg(file);
  const port = await findServer(html, firstPort);
  const { root } = await serverInfo(port);
  const rel = path.relative(root, html).split(path.sep).map(encodeURIComponent).join('/');
  const url = `http://127.0.0.1:${port}/${rel}`;
  if (browser) {
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
    spawn(opener, [url], { detached: true, stdio: 'ignore', shell: process.platform === 'win32' }).unref();
  }
  console.log(url);
}

async function cmdStop(firstPort) {
  let stopped = 0;
  for (let port = firstPort; port < firstPort + PORT_RANGE; port++) {
    const info = await serverInfo(port);
    if (!info) continue;
    process.kill(info.pid);
    console.log(`ポート ${port} のサーバー (pid ${info.pid}) を止めました`);
    stopped++;
  }
  if (!stopped) console.log('サーバーは動いていません');
}

const oneLine = (s) => s.replace(/\s+/g, ' ').trim();

function formatPending(html, threads) {
  const me = `node ${JSON.stringify(SELF)}`;
  const out = [`# 未対応のコメント ${threads.length}件`, '', `対象の HTML: ${html}`, ''];
  for (const t of threads) {
    out.push(`## ${t.id}`);
    if (t.heading) out.push(`見出し: ${oneLine(t.heading)}`);
    if (t.quote) {
      out.push(`選択された箇所: 「${oneLine(t.quote)}」`);
      out.push(`前後の文脈: …${oneLine(t.prefix)}【${oneLine(t.quote)}】${oneLine(t.suffix)}…`);
    } else {
      out.push('ページ全体へのコメント');
    }
    out.push('やり取り:');
    for (const m of t.messages) {
      if (m.role === 'user' && !m.sent) continue;
      out.push(`- ${m.role === 'ai' ? 'AI' : 'ユーザー'}: ${m.text.replace(/\n/g, '\n  ')}`);
    }
    out.push('');
  }
  out.push(
    '---',
    'コメントごとに、質問には答え、作業の依頼は実行してください。',
    'HTML を直したときは同じファイルに上書き保存してください。ブラウザが自動で読み直します。',
    '対応したら、コメントごとに返事を書いてください。返事はブラウザのコメントの下に表示されます。',
    '',
    `  ${me} reply ${JSON.stringify(html)} <コメントのID> <<'EOF'`,
    '  返事の本文',
    '  EOF',
    '',
    'すべてに返事を書いたら、次のコマンドでまた次のコメントを待ってください。',
    '',
    `  ${me} wait ${JSON.stringify(html)}`,
  );
  return out.join('\n');
}

async function cmdWait(file, { timeout, once }) {
  const html = htmlArg(file);
  const beat = heartbeatPath(html);
  const cleanup = () => fs.rmSync(beat, { force: true });
  process.on('SIGINT', () => (cleanup(), process.exit(130)));
  process.on('SIGTERM', () => (cleanup(), process.exit(143)));
  const deadline = timeout > 0 ? Date.now() + timeout * 1000 : Infinity;
  try {
    for (;;) {
      const pending = load(html).threads.filter(isPending);
      if (pending.length) return console.log(formatPending(html, pending));
      if (once) return console.log('未対応のコメントはありません。');
      if (Date.now() > deadline) {
        return console.log('まだコメントは届いていません。同じコマンドをもう一度実行して待ってください。');
      }
      fs.writeFileSync(beat, '');
      await sleep(500);
    }
  } finally {
    cleanup();
  }
}

async function cmdReply(file, id, words) {
  const html = htmlArg(file);
  if (!id) fail('コメントの ID を指定してください');
  let text = words.join(' ');
  if (!text) {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    text = Buffer.concat(chunks).toString('utf8');
  }
  text = text.trim();
  if (!text) fail('返事が空です');
  const data = load(html);
  const thread = data.threads.find((t) => t.id === id);
  if (!thread) fail(`コメント ${id} がありません`);
  thread.messages.push({ role: 'ai', text, at: new Date().toISOString() });
  save(html, data);
  console.log(`${id} に返事を書きました`);
}

function cmdGuide(pagesDir) {
  const pages = pagesDir ? path.resolve(pagesDir.replace(/^~(?=$|\/)/, os.homedir())) : DEFAULT_PAGES;
  fs.mkdirSync(pages, { recursive: true });
  const text = fs
    .readFileSync(GUIDE, 'utf8')
    .replaceAll('{{cmd}}', `node ${JSON.stringify(SELF)}`)
    .replaceAll('{{pages}}', pages);
  process.stdout.write(text);
}

const USAGE = `使い方:
  html-maker guide [--pages dir]                          AI 向けの手順を出力する（--pages は HTML の保存先）
  html-maker open <file.html> [--port N] [--no-browser]   注釈つきでブラウザに開く（サーバーがなければ起動する）
  html-maker wait <file.html> [--timeout 秒]              ユーザーが「保存してAIに送る」を押すまで待ち、コメントを出力する
  html-maker comments <file.html>                         未対応のコメントを待たずに出力する
  html-maker reply <file.html> <ID> [本文]                コメントに返事を書く（本文を省くと標準入力から読む）
  html-maker serve [dir] [--port N]                       サーバーを前面で動かす
  html-maker stop                                         サーバーをすべて止める`;

const argv = process.argv.slice(2);
const flags = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--port' || argv[i] === '--timeout') flags[argv[i].slice(2)] = Number(argv[++i]);
  else if (argv[i] === '--pages') flags.pages = argv[++i];
  else if (argv[i] === '--no-browser') flags.noBrowser = true;
  else args.push(argv[i]);
}
const port = flags.port || DEFAULT_PORT;

switch (args[0]) {
  case 'guide':
    cmdGuide(flags.pages);
    break;
  case 'serve':
    cmdServe(args[1] || '.', port);
    break;
  case 'open':
    await cmdOpen(args[1], port, { browser: !flags.noBrowser });
    break;
  case 'stop':
    await cmdStop(port);
    break;
  case 'wait':
    await cmdWait(args[1], { timeout: flags.timeout || 0 });
    break;
  case 'comments':
    await cmdWait(args[1], { once: true });
    break;
  case 'reply':
    await cmdReply(args[1], args[2], args.slice(3));
    break;
  default:
    console.log(USAGE);
    process.exit(args[0] ? 1 : 0);
}
