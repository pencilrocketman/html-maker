# html-maker

[English](README.md) | [日本語](README.ja.md) | 简体中文

一个本地工具，方便你对 AI 写的 HTML 讲解继续提问。在浏览器里打开 HTML，选中看不懂的部分并写下评论，AI 会在这条评论下面回复。HTML 和评论都保存在本地文件里，不会上传到任何地方。

## 使用流程

1. AI 把讲解写成一个 HTML 文件，并用 `open` 命令在浏览器里打开。
2. 你拖动鼠标选中正文，点击评论按钮（「コメントする」），写下问题或想让 AI 做的事。
3. 点击发送按钮（「送信」），或按 ⌘+Enter（Ctrl+Enter）。评论会立即发送给 AI。
4. 一直在运行 `wait` 命令的 AI 会收到选中的文字、前后的文字、最近的标题和你的评论。AI 回答问题或修改 HTML，然后写下回复。

回复显示在评论下面，你可以在同一处继续追问。AI 覆盖保存 HTML 后，浏览器会自动重新加载。侧边栏标题左边的圆点为绿色时，表示 AI 正在等待你的评论。

评论保存在 HTML 所在文件夹的 `<名称>.comments.json` 里。

只要是能执行 shell 命令的 AI（Claude Code、Codex 等）都可以使用。不能执行命令、只能聊天的 AI 无法使用。

## 环境要求

- Node.js 18 或更高版本。没有 npm 依赖。
- 支持 CSS Custom Highlight API 的浏览器。目前只在 Chrome 上测试过。

## 安装

1. 克隆本仓库。

   ```bash
   git clone https://github.com/pencilrocketman/html-maker.git
   ```

2. 在 AI 每次会话都会读取的指令文件里（Claude Code 是 `~/.claude/CLAUDE.md`，Codex 是 `~/.codex/AGENTS.md`）加上下面这一行。请把路径换成你克隆到的位置。

   ```text
   当用户要求用 HTML 讲解或说明时，开始之前先运行 `node /path/to/html-maker/bin/html-maker.mjs guide`，并按照输出的步骤操作。
   ```

之后只要对 AI 说“用 HTML 讲解一下 XX”，AI 就会写好 HTML、在浏览器里打开，并等待你的评论。

给 AI 的操作步骤由 `guide` 命令输出，所以指令文件里只需要这一行。AI 默认把 HTML 保存到 `~/html-maker-pages/`。想换成别的文件夹，可以加上 `--pages`：

```text
node /path/to/html-maker/bin/html-maker.mjs guide --pages ~/notes/pages
```

不通过 AI 也可以先试用，打开示例页面即可：

```bash
node bin/html-maker.mjs open examples/sample.html
```

## 命令

| 命令 | 作用 |
| --- | --- |
| `guide [--pages dir]` | 输出给 AI 的操作步骤。`--pages` 指定 HTML 的保存位置 |
| `open <file.html>` | 带着评论侧边栏在浏览器里打开文件。服务器没有运行时会自动启动 |
| `wait <file.html>` | 等到你发送评论，然后输出尚未回复的评论 |
| `comments <file.html>` | 不等待，直接输出尚未回复的评论 |
| `reply <file.html> <ID>` | 给评论写回复。正文从标准输入读取 |
| `serve [dir]` | 在前台运行服务器 |
| `stop` | 停止所有正在运行的服务器 |

默认端口是 4747。打开另一个文件夹里的 HTML 时，`open` 会在下一个空闲端口上再启动一个服务器。

在你发送评论之前，`wait` 不会退出。如果你的 AI 对命令的执行时间有限制，请加上 `--timeout 秒数`，超时后让它再运行一次。

## 限制

- 侧边栏的界面，以及 `guide` 和 `wait` 输出给 AI 的文字，目前只有日语。
- 服务器只监听 127.0.0.1，并且只提供你打开的 HTML 所在文件夹里的文件。
- 如果 AI 改写了 HTML，选中的文字不再存在，这条评论就不再高亮，只保留在侧边栏里。

## 许可证

[MIT](LICENSE)
