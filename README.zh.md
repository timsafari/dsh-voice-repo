# Whisper 语音输入（俄语）— DeepSeek Harness 插件

基于 **sherpa-onnx Whisper** 的 [DeepSeek Harness](https://deepseek.com) 本地语音识别插件：
**边说边打字**的实时听写，以及语音指令触发词 **«Действуй»（"Action"）**——说完指令后
自动发送。

其他语言：[Русский](README.md) · [English](README.en.md)

> 完全本地运行：识别在你的 CPU 上进行，音频不会离开电脑。

## 功能

- **实时听写** — 输入框工具行左侧独立的麦克风按钮：说话时草稿实时更新（约每 2 秒刷新
  一次中间结果），停顿约 0.7 秒后该句自动定稿。
- **语音触发词** — 以触发词（`действуй` / `action`）结束一句话，触发词会被删除，剩余
  文本自动作为消息发送。一次会话中可以连续口述多条指令。
- **`whisper-local` 语音识别提供方** — 出现在自带语音输入界面中（与 SenseVoice 并列），
  支持语言提示：`auto`、`ru`、`en`、`de`、`es`、`fr`、`it`、`pt`、`pl`、`tr`、`uk`、
  `be`、`kk`、`zh`、`ja`、`ko`、`ar`。
- **五种模型规格**（约 104 MB 至 1.8 GB），下载时经 SHA-256 校验。
- **循环幻觉抑制** — Whisper 在静音处常见的重复短语伪影会在返回前被折叠。
- 插件界面与元数据：英语、俄语、简体中文。

## 安装

要求：**DeepSeek Harness Desktop**（针对 0.2.2-rc.5 开发）；macOS Apple Silicon 已验证，
Windows x64 与 Linux 理论上可通过 `sherpa-onnx-node` 运行但未验证。仅从源码构建时才需要
Node.js 和 pnpm。

### 方式一 — 从 npm 安装（推荐）

1. 在 DSH 中打开 **Plugins → Add plugin**，输入包名：

   ```
   @timsafari/dsh-whisper-voice-input
   ```

   或在终端执行：`dsh plugin add @timsafari/dsh-whisper-voice-input`。

2. 若安装程序询问是否运行构建脚本，请确认：`prepare` 脚本会用 esbuild 构建 `lib/`。
   包内自带的 `cordis.patch.yml` 会自动挂载带模型缓存路径的提供方行。
3. 重启 DSH。在语音输入面板中选择 **Whisper** 提供方与语言（默认俄语）。首次录音会
   下载所选模型（见下表）并做哈希校验，之后完全离线运行。

### 方式二 — 通过 Discover 目录（market 索引）

1. **Plugins → Experimental plugins** → 启用 **Custom plugin indexes**。
2. **Discover** 标签页 → **Add index source** → 添加 URL：
   `https://raw.githubusercontent.com/timsafari/dsh-voice-repo/main/plugin-market.json`
3. 在 «Whisper voice input (Russian)» 卡片上点击 **Install**。

### 方式三 — 从源码（开发）

1. 克隆并构建：

   ```bash
   git clone <仓库地址> whisper-voice
   cd whisper-voice
   pnpm install
   pnpm run build        # esbuild：src/index.ts 与 src/worker.ts → lib/
   pnpm test             # 客户端模块的 21 个 smoke 场景（无需浏览器）
   ```

2. 将 bundle 接入 DSH 配置档。编辑配置档的 `package.json`
   （例如 `~/.dsh/profiles/desktop/package.json`）：

   ```json
   {
     "dsh": {
       "profile": {
         "bundles": [
           "…",
           "@timsafari/dsh-whisper-voice-input"
         ]
       }
     },
     "dependencies": {
       "@timsafari/dsh-whisper-voice-input": "link:/absolute/path/to/whisper-voice"
     }
   }
   ```

3. 在配置档的 `cordis.patch.yml` 中加入插件行（模型缓存根目录）：

   ```yaml
   - insert:
       - id: speech-to-text-whisper
         name: '@timsafari/dsh-whisper-voice-input'
         config:
           dataRoot: !!js dshHomePath('speech-to-text', 'whisper')
   ```

4. 重启 DSH。在语音输入面板中选择 **Whisper** 提供方与语言（默认俄语）。首次录音会
   下载所选模型（见下表）并做哈希校验，之后完全离线运行。

## 模型规格

`modelSize`（插件行配置，Plugins → bundle config）：

| modelSize | 下载体积 | 精度 / 延迟 |
|---|---|---|
| `tiny` | ~104 MB | 快速验证，低配机器 |
| `base` | ~161 MB | 轻量听写 |
| `small` | ~375 MB | 较好的平衡 |
| `turbo` *（默认）* | ~1.0 GB | 精度接近 large-v3，解码速度快约 6 倍 |
| `large-v3` | ~1.8 GB | 精度最高，最慢 |

规格可随时切换：每个规格独立缓存，切回即用。默认值在 `src/config.ts` 中，可被插件行
配置覆盖。

## 实时听写

- 点击**输入框工具行左侧**的麦克风按钮，直接说话。
- 说话时文本实时打入草稿：每约 2 秒重新识别当前短语，静音约 0.7 秒后定稿保留。
- 再次点击（或离开会话）即停止；未定稿的短语会被定稿，麦克风释放。
- 每条指令发送后继续监听，可连续口述多条。
- 听写进行中草稿由其接管：已有的引用“芯片”会被替换为纯文本。自带的单击式麦克风按钮
  不受影响。

通过 `localStorage` 微调（括号内为默认值）：

| 键 | 含义 | 默认 |
|---|---|---|
| `dsh.live.interimEveryMs` | 中间结果刷新间隔 | 2000 |
| `dsh.live.silenceMs` | 结束一句的静音时长 | 700 |
| `dsh.live.minSegmentMs` | 参与识别的最短短语 | 600 |
| `dsh.live.vadThreshold` | 语音能量阈值 | 0.015 |

## «Действуй» 触发词

客户端模块监听草稿：当一次批量插入（语音识别结果或粘贴）以触发词结尾时——
`действуй` 或 `action`，不区分大小写，允许结尾标点——触发词被删除，剩余文本**自动作为
消息发送**：

- «Открой настройки, действуй» → 发送 «Открой настройки»。
- 手动键入触发词不会触发，只有批量插入才会。
- 只口述触发词时，草稿会显示 `No command defined`。
- 自定义词表：
  `localStorage.setItem('dsh.voiceTrigger.words', 'действуй, action, исполняй')`。

## 配置

插件行配置的主要字段（带注释的完整列表见 `src/config.ts`）：

| 字段 | 含义 |
|---|---|
| `dataRoot` | 模型缓存目录（默认 `~/.dsh/speech-to-text/whisper`） |
| `modelSize` | `tiny` · `base` · `small` · `turbo` · `large-v3` |
| `modelDirectory` | 预先放好单个规格文件的目录（跳过下载） |
| `vadModelPath` | 自带的 Silero VAD ONNX 文件 |
| `threads` | CPU 推理线程数（默认 4） |
| `segmentSeconds` | 单次识别的最大片段长度（默认 30 秒） |
| `vadThreshold` / `minSpeechSeconds` / `minSilenceSeconds` | VAD 分段参数 |
| `inferenceTimeoutMs` | 单次识别超时（默认 120000） |

## 开发

```
src/            宿主侧：speech-to-text 提供方、sherpa-onnx worker、模型下载
client.js       客户端模块（单个 CJS 工厂文件：实时听写 + 触发词）
runtime/        assets.json — 固定的模型发布版本与 SHA-256
locale/         插件管理器用的元数据
docs/           架构说明
tests/          客户端模块 smoke 测试（node tests/smoke-client.cjs）
```

- 构建：`pnpm run build`（esbuild，ESM，依赖保持外部）。
- 测试：`pnpm test` — 21 个场景覆盖槽位注册、WAV 编码、听写 VAD 逻辑、触发词与重复
  折叠，无需浏览器与模型。
- 客户端模块必须是**单个 CJS 文件**，形如
  `window.__ModuleLoader__.load({id, factory})` —— 这是 DSH 加载器的约束。

- 发布到插件库（Discover）：参见 [docs/PUBLISHING.md](docs/PUBLISHING.md)。

## 限制

- 仅 CPU（INT8）。Windows ARM64 与 Linux musl 未验证。
- 打包的 Desktop 应用仍需要麦克风权限与代码签名。
- 首次准备模型会下载上文所选规格的文件。

## 许可证

[MIT](LICENSE)。Whisper 模型 — OpenAI（由 sherpa-onnx 项目发布），sherpa-onnx —
Apache-2.0，Silero VAD — MIT。链接见 LICENSE 文件末尾。
