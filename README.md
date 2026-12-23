# html-maker

English | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

A local tool for asking follow-up questions about HTML explanations written by an AI. Open the HTML in your browser, select the part you don't understand, write a comment, and the AI answers under that comment. The HTML and the comments stay in local files. Nothing is uploaded.

## How it works

1. The AI writes an explanation as an HTML file and opens it in your browser with the `open` command.
2. You drag to select text, click the comment button, and write a question or a request. You can comment on as many places as you like.
3. You click the save-and-send button in the sidebar.
4. The AI, which has been running the `wait` command, receives the selected text, the text around it, the nearest heading and your comment. It answers, or edits the HTML, and writes a reply.

The reply appears under your comment, and you can keep asking in the same thread. When the AI overwrites the HTML, the browser reloads it automatically. A green dot in the sidebar header means an AI is currently waiting for your comments.

Comments are stored next to the HTML as `<name>.comments.json`.

It works with any AI agent that can run shell commands (Claude Code, Codex and so on). Chat-only AIs that cannot run commands cannot use it.

## Requirements

- Node.js 18 or later. There are no npm dependencies.
- A browser that supports the CSS Custom Highlight API. Only Chrome has been tested.

## Setup

1. Clone this repository.

   ```bash
   git clone https://github.com/pencilrocketman/html-maker.git
   ```

2. Add the following line to the instruction file your AI reads in every session, such as `~/.claude/CLAUDE.md` for Claude Code or `~/.codex/AGENTS.md` for Codex. Replace the path with the place you cloned to.

   ```text
   When asked to explain something in HTML, before starting, run `node /path/to/html-maker/bin/html-maker.mjs guide` and follow the steps it prints.
   ```

After that, a request such as "explain X in HTML" makes the AI write the HTML, open it in your browser and wait for your comments.

The `guide` command prints the steps for the AI, so the instruction file needs only this one line. The AI saves HTML files to `~/html-maker-pages/` by default. To use another folder, add `--pages`:

```text
node /path/to/html-maker/bin/html-maker.mjs guide --pages ~/notes/pages
```

To try it without an AI, open the sample page:

```bash
node bin/html-maker.mjs open examples/sample.html
```

## Commands

| Command | What it does |
| --- | --- |
| `guide [--pages dir]` | Prints the steps for the AI. `--pages` sets the folder where HTML files are saved |
| `open <file.html>` | Opens the file in the browser with the comment sidebar. Starts the server if it is not running |
| `wait <file.html>` | Waits until you click the save-and-send button, then prints the unanswered comments |
| `comments <file.html>` | Prints the unanswered comments without waiting |
| `reply <file.html> <id>` | Writes a reply to a comment. The text is read from standard input |
| `serve [dir]` | Runs the server in the foreground |
| `stop` | Stops all running servers |

The default port is 4747. If you open an HTML file in a different folder, `open` starts another server on the next free port.

`wait` does not exit until you click the button. If your AI has a time limit for commands, use `--timeout <seconds>` and have it run the command again when it times out.

## Limitations

- The sidebar and the text that `guide` and `wait` print for the AI are in Japanese only.
- The server listens on 127.0.0.1 only and serves only the folder of the HTML file you opened.
- If the AI rewrites the HTML and the selected text no longer exists, the comment loses its highlight and stays only in the sidebar.

## License

[MIT](LICENSE)
