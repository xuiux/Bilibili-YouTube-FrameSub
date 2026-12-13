# Bilibili & YouTube 逐帧播放、AI 字幕下载与长图拼合

> **v1.6.0** · Tampermonkey 用户脚本 · 同时适配 **Bilibili** 与 **YouTube** · MIT License

把「逐帧看画面」「按台词截长图」「把字幕导出来」这三件在视频学习、剪辑取材、笔记整理里最费手的事，收进一个悬浮面板里做完。

脚本不依赖任何第三方库，不注入外部资源，ZIP 打包与长图拼合都是手写的（`crc32` + `STORE` + Canvas），体积和内存都是自己说了算。

---

## 更新日志

### v1.6.0（2026-12-14）

- **悬浮球改为贴边半隐藏**：平时只露一半（类似沉浸式翻译），悬停或展开面板时滑出；拖到屏幕左右边缘会自动吸附停靠，**停靠侧与纵向位置都会记住**，面板也跟着在同一侧展开。
- **新增预览缩放条**：长图截图区支持 `50% ~ 300%` 缩放，步进 25%，可一键还原 100%。缩放以底部为锚点，折叠模式下的字幕条放大后不会被切掉上沿。
- **新增「一键下载」ZIP 打包（零依赖）**：
  - **长图截图**页：把所有截图**原图**打包为 `视频标题_截图_N张.zip`，条目名为 `序号_时间戳_字幕片段.png`，适合导入 PS / 剪辑软件自行拼长图。
  - **字幕快截**页：截完选中台词直接打包下载，省掉「先截完、再点一次导出」这一步。
  - 打包走无压缩（STORE）通道——PNG 本身已压缩，打包速度最快且没有额外内存峰值。
- **字幕列表性能与交互优化**：搜索防抖 150ms、列表事件委托、滚动增量渲染（每批 80 条）、`content-visibility` 跳过视口外的行；每条台词前显示**可点击的时间戳**，点一下即跳到该句中点。
- **字幕快截更稳**：开截前自动清理上一批截图（避免新旧画面混进同一张长图）、逐张直接插入 DOM 不再整表重绘、进度直接显示在按钮上、结束后主动释放画布内存。

### v1.5.0

- 面板拆成「长图截图 / 字幕快截 / 字幕下载」三个独立入口；双节点滑块字幕折叠；720p 字幕批量截图；SRT / ASS / MD / TXT 导出。

---

## 核心功能

### 1. 多倍率逐帧播放

- `Shift + ← / →`：单帧后退 / 前进（1 帧）
- `Ctrl + ← / →`（macOS 可用 `Cmd`）：快速微调（5 帧）
- `Shift + Ctrl + ← / →`：整秒跳转（1 秒）
- 播放器控制栏内置**帧率气泡**（`24 / 25 / 30 / 60 fps`）与「微调时自动暂停」开关；在评论区、弹幕框等输入状态下自动屏蔽快捷键，不会和打字打架。
- 连续按键有 45ms 节流，长按左右方向键不会把播放器拖崩。

### 2. 长图截图与双节点字幕折叠

- `Shift + S` 或点击播放器控制栏「截图」，即可截取当前帧。
- **正序排列**：最早的截图在最上方，新截图向下追加，符合长截图的阅读习惯。
- **保留字幕（折叠长图）**：双节点范围滑块实时预览裁剪效果——
  - **左节点**：控制除首图以外所有图片的**顶部**裁剪高度。
  - **右节点**：控制所有图片的**底部**裁剪高度（首图不裁顶部，只裁底部）。
  - 两个节点的位置会持久化，下次打开还是你调好的值。
- **预览缩放**：`50% ~ 300%`，步进 25%，可一键还原；缩放与折叠可同时生效，方便对准字幕条。
- 底部支持「**拼合长图**」下载、「**复制长图**」到剪贴板、以及「**一键下载**」原图 ZIP。

### 3. AI / CC 字幕快截（720p 批量截图）

- 自动拉取 B 站（AI 字幕需登录态）或 YouTube（`json3`）的字幕轨道，支持轨道切换与关键词搜索。
- 勾选单句，或按住 `Shift` 连选一段区间；点击时间戳可先跳过去看一眼。
- 自动按每句台词的**中点时间戳**跳转并截取 `720p` 画面，按顺序归入长图列表，截完即可直接拼长图或打包 ZIP。
- 提供「无硬字幕时绘制 AI 字幕到画面」开关，给没有内嵌字幕的视频做台词长图用；绘制时带描边、自动折行、按视频高度自适应字号。

### 4. 独立字幕下载（SRT / ASS / MD / TXT）

与截图流程完全分离的第三个面板，支持文本预览后一键导出：

- `TXT`：纯净逐行文本，适合丢给 AI 做总结、或者做词频分析。
- `MD`：带视频标题、链接、字幕轨道与时间轴的 Markdown 笔记，直接进 Obsidian。
- `SRT`：标准时间轴字幕，通用的离线播放器 / 压制工具都能吃。
- `ASS`：带样式头（雅黑 54px、描边阴影、1920×1080），可直接压片。

### 5. 贴边悬浮球与性能设计

- 右下角（或左侧）**贴边半隐藏的 SVG 悬浮球**，带截图计数角标；点击展开 / 收起面板，拖动可换边并记住位置。
- **原图与缩略图分离**：面板里只渲染 360px 的 WebP 缩略图，全分辨率 Blob 不挂 DOM；删除 / 清空时主动 `revokeObjectURL` 并清空 `src`，不会越用越卡。
- **长图串行解码**：拼合时一张一张解码绘制，避免几十张 1080p 同时解码造成的瞬时内存峰值。
- 字幕列表滚动增量渲染 + `content-visibility`，几千条字幕也不卡。

---

## 快捷键

| 操作 | 快捷键 |
| --- | --- |
| 单帧后退 / 前进 | `Shift + ← / →` |
| 5 帧微调 | `Ctrl + ← / →`（macOS：`Cmd`） |
| 整秒跳转 | `Shift + Ctrl + ← / →` |
| 截取当前帧 | `Shift + S` |
| 字幕连选区间 | `Shift + 点击台词` |
| 跳到某句台词 | 点击列表里的时间戳 |

> 在输入框、文本域、下拉框、可编辑区域内，以上快捷键全部自动让位。

---

## 安装与使用

1. 在浏览器中安装 [Tampermonkey](https://www.tampermonkey.net/) 扩展（Violentmonkey 亦可）。
2. 点击[此处直接安装脚本](https://raw.githubusercontent.com/xuiux/Bilibili-YouTube-FrameSub/main/bilibili_frame_and_screenshot_user.js)，在 Tampermonkey 提示时确认安装。
3. 打开任意 Bilibili 或 YouTube 视频页面，播放器控制栏会出现「`30fps`」和「截图」两个按钮，屏幕右缘会出现悬浮球。
4. 首次在 B 站拉取字幕时，若 Tampermonkey 提示跨域请求 `aisubtitle.hdslb.com`，请点击「**总是允许**」，否则字幕拿不到。

**升级方式**：直接把新版本覆盖安装即可（`@name` 与 `@namespace` 未变，Tampermonkey 会认成同一个脚本，配置项全部保留）。

---

## 使用技巧

- **做台词长图**：开「无硬字幕时绘制 AI 字幕到画面」→ 字幕快截里搜索关键词选中几段 → 批量截取 → 打开「保留字幕（折叠其余图片）」调两个滑块对准字幕条 → 拼合长图。
- **只想要图，想自己拼**：调好裁剪范围后点「一键下载」，拿到的是全分辨率原图 ZIP，文件名带时间和台词片段，排序和长图一致。
- **想自己排字幕**：字幕下载页导出 `SRT` 或 `ASS`，直接丢进播放器或压制流程。
- **悬浮球挡视线**：拖到左边缘，它会自动吸附并记住位置。

---

## 常见问题

**Q：B 站拉不到字幕？**
A：AI 字幕接口需要登录态，请先登录 B 站；另外确认首次跨域请求已点「总是允许」。部分视频本身没有字幕轨道，接口会直接返回空。

**Q：截图是黑的 / 空白？**
A：跨域视频源受 Canvas 污染限制时会截出空白。B 站与 YouTube 官方播放页正常；部分嵌入页或第三方播放器不行。

**Q：截图很多会不会卡？**
A：面板只渲染缩略图，原图存在内存 Blob 里；建议拼完长图后点「清空截图」，会主动释放所有 `ObjectURL` 与图像内存。

**Q：能只在某一个站生效吗？**
A：可以，在 Tampermonkey 里关掉不需要的 `@match` 规则即可。

---

## 配置项（GM 存储）

| 键名 | 默认值 | 说明 |
| --- | --- | --- |
| `bili_ext_fps` | `30` | 逐帧播放的参考帧率（24 / 25 / 30 / 60） |
| `bili_ext_autopause` | `true` | 微调时是否自动暂停 |
| `bili_ext_top_crop` | `78` | 折叠模式下除首图外的顶部裁剪百分比 |
| `bili_ext_bottom_crop` | `96` | 折叠模式下所有图片的底部保留百分比 |
| `bili_ext_burn_sub` | `false` | 是否把 AI 字幕绘制进截图 |
| `bili_ext_sub_fmt` | `srt` | 默认字幕导出格式 |
| `bili_ext_fab_side` | `right` | 悬浮球停靠侧（`left` / `right`） |
| `bili_ext_fab_bottom` | `120` | 悬浮球距底部像素 |

---

## 文件结构

```
Bilibili-YouTube-FrameSub/
├── bilibili_frame_and_screenshot_user.js   # 全部功能都在这一个文件里
└── readme.md
```

脚本内部分区：状态与配置 → 样式注入 → 平台适配工具 → 逐帧播放 → 字幕拉取与导出 → 截图与拼合 → 悬浮球与面板 UI → 控制栏挂载。

---

## 参考致谢 / Acknowledgements

- [the1812/Bilibili-Evolved](https://github.com/the1812/Bilibili-Evolved)
- [DFameMaster/bilibili-transcript](https://github.com/DFameMaster/bilibili-transcript)

---

## English

A lightweight, dependency-free Tampermonkey userscript for **Bilibili** and **YouTube** that combines frame-accurate stepping, ordered long-image stitching, AI/CC subtitle batch capture, and multi-format subtitle export in one floating panel.

### What's new in v1.6.0

- **Edge-docked, half-hidden floating ball**: it tucks halfway off-screen and slides out on hover. Drag it to either edge and it snaps to the side, remembering both the side and the vertical position (`fab_side` / `fab_bottom`); the panel opens on the same side.
- **Preview zoom bar**: `50% – 300%` in 25% steps with one-click reset, anchored to the bottom so folded subtitle strips never get clipped.
- **Zero-dependency ZIP export**: hand-written `CRC32` + `STORE` packer.
  - Screenshots tab: packs every full-resolution PNG as `title_screenshot_N.zip`, entries named `index_timestamp_subtitle.png`, ready for Photoshop.
  - Subtitle-capture tab: captures the selected lines and zips them in one click.
- **Subtitle list performance**: 150ms search debounce, event delegation, incremental rendering (80 rows per batch), `content-visibility` for off-screen rows, and **clickable timestamps** that seek to the middle of each line.
- **Sturdier batch capture**: clears the previous batch before starting, appends rows directly instead of re-rendering the whole list, shows progress on the button, and releases canvas memory when done.

### Features

1. **Multi-step frame playback** — `Shift + ← / →` (1 frame), `Ctrl/Cmd + ← / →` (5 frames), `Shift + Ctrl + ← / →` (1 second); reference FPS popover (`24 / 25 / 30 / 60`) and auto-pause on seek; shortcuts are ignored while typing.
2. **Ordered stitching + dual-handle subtitle folding** — captures are ordered oldest-first; a two-handle range slider crops the top (all images but the first) and the bottom (all images) with live preview; `Shift + S` captures the current frame; export as stitched PNG, copy to clipboard, or download the raw ZIP.
3. **AI/CC subtitle batch capture (720p)** — pulls Bilibili (login required for AI subtitles) and YouTube (`json3`) tracks, supports track switching, keyword search and `Shift + click` range selection, then seeks and captures 720p frames into the stitching queue. Optional burn-in of subtitle text when the video has none hardcoded.
4. **Standalone subtitle downloader (SRT / ASS / MD / TXT)** — separate tab with text preview and one-click export: plain `TXT` for LLM analysis, `MD` notes with title/URL/timeline, `SRT`/`ASS` for players and encoding pipelines.
5. **Floating ball & performance** — edge-docked ball with a capture-count badge; 360px thumbnails on the DOM while full-resolution blobs stay off it; `ObjectURL`s revoked on delete/clear; long images decoded strictly one at a time.

### Installation

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser extension.
2. [Click here to install the userscript](https://raw.githubusercontent.com/xuiux/Bilibili-YouTube-FrameSub/main/bilibili_frame_and_screenshot_user.js) and confirm the installation in Tampermonkey.
3. Open any Bilibili or YouTube video page. On the first subtitle fetch on Bilibili, allow the cross-origin request to `aisubtitle.hdslb.com` when prompted.

---

## 开源协议 / License

本项目采用 [MIT License](https://opensource.org/licenses/MIT) 开源。

```text
MIT License

Copyright (c) 2026

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
