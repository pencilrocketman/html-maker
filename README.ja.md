# html-maker

[English](README.md) | 日本語 | [简体中文](README.zh-CN.md)

AIが書いた説明用のHTMLに、追加の質問をしやすくするローカルのツールです。HTMLをブラウザで開き、分からない箇所を選択してコメントを書くと、AIがそのコメントの下に返事を書きます。HTMLもコメントもローカルのファイルに置き、どこにもアップロードしません。

## 流れ

1. AIが説明をHTMLファイルに書き、`open` コマンドでブラウザに開く
2. 本文をドラッグで選択して「コメントする」を押し、質問や頼みたいことを書く
3. 「送信」を押すか、⌘+Enter（Ctrl+Enter）を押す。コメントはその場でAIに送られます
4. `wait` コマンドで待っていたAIが、選択された文、その前後の文、直近の見出し、コメントを受け取る。AIは答えるかHTMLを直して、返事を書く

返事はコメントの下に表示され、同じ場所で続けて質問できます。AIがHTMLを上書き保存すると、ブラウザは自動で読み直します。サイドバーの「コメント」の左の丸が緑のあいだは、AIがコメントを待っています。

コメントはHTMLと同じフォルダの `<名前>.comments.json` に保存されます。

シェルのコマンドを実行できるAI（Claude Code、Codex など）なら使えます。コマンドを実行できないチャットだけのAIでは使えません。

## 必要なもの

- Node.js 18 以上。npm の依存パッケージはありません
- CSS Custom Highlight API に対応したブラウザ。動作を確かめたのは Chrome だけです

## 導入

1. このリポジトリを clone する

   ```bash
   git clone https://github.com/pencilrocketman/html-maker.git
   ```

2. AIが毎回読む指示ファイル（Claude Code なら `~/.claude/CLAUDE.md`、Codex なら `~/.codex/AGENTS.md`）に次の1行を書く。パスは clone した場所に合わせて書き換えてください

   ```text
   HTML での解説や説明を頼まれたときは、作業を始める前に `node /path/to/html-maker/bin/html-maker.mjs guide` を実行し、出力された手順に従う。
   ```

これで「〇〇をHTMLで解説して」と頼むと、AIがHTMLを書いてブラウザに開き、コメントを待つようになります。

AI向けの手順は `guide` コマンドが出力するので、指示ファイルに書くのはこの1行だけです。AIはHTMLを既定で `~/html-maker-pages/` に保存します。別のフォルダにするには `--pages` を付けます。

```text
node /path/to/html-maker/bin/html-maker.mjs guide --pages ~/notes/pages
```

AIを使わずに試すには、サンプルのページを開きます。

```bash
node bin/html-maker.mjs open examples/sample.html
```

## コマンド

| コマンド | 動作 |
| --- | --- |
| `guide [--pages dir]` | AI向けの手順を出力する。`--pages` でHTMLの保存先を指定する |
| `open <file.html>` | コメント用のサイドバーを付けてブラウザに開く。サーバーが動いていなければ起動する |
| `wait <file.html>` | コメントが送信されるまで待ち、未対応のコメントを出力する |
| `comments <file.html>` | 未対応のコメントを待たずに出力する |
| `reply <file.html> <ID>` | コメントに返事を書く。本文は標準入力から読む |
| `serve [dir]` | サーバーを前面で動かす |
| `stop` | 動いているサーバーをすべて止める |

既定のポートは 4747 です。別のフォルダのHTMLを開くと、`open` は次の空いているポートでサーバーをもう1つ起動します。

`wait` はコメントが送信されるまで終了しません。コマンドの実行時間に上限があるAIでは `--timeout 秒` を付け、時間切れになったらもう一度実行させます。

## 制限

- サイドバーの表示と、`guide` と `wait` がAI向けに出力する文は日本語だけです
- サーバーは 127.0.0.1 だけで待ち受け、開いたHTMLのフォルダの中だけを配信します
- AIがHTMLを書き換えて選択した文がなくなると、そのコメントはハイライトされず、サイドバーにだけ残ります

## ライセンス

[MIT](LICENSE)
