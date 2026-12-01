# magpie-breeze-blue

## 1. 这是什么

`magpie-breeze-blue` 是 Magpie 的 [Breeze Blue](https://breezeblue.ai/) TTS provider 插件。它把 Magpie 网关的 OpenAI 兼容 `POST /v1/audio/speech` 请求转换成 Breeze 官方 [`/v1/text-to-speech/{voice_id}`](https://docs.breezeblue.ai/api-reference/text-to-speech/convert-text-to-speech) 请求，并通过 `auth.usage` 把 Breeze 余额显示在 Magpie 的 provider 卡片/usage 中。

- provider id：`breeze`
- 显示名：`BreezeBlue`
- 模型：从 Breeze 的 `/v1/models` 列出（当前为 `breeze-tts-2` 和 `breeze-tts-2-multilingual`），各自是 `text` 输入、`audio` 输出；没有 API 密钥或厂商列表无法读取（请求失败、非 2xx、无法解析或为空）时回退到 `breeze-tts-2` 声明
- 界面文案：`en` / `zh` / `zh-TW` / `ja` / `de`，其他语言回退英文
- 联网目标：`https://api.breeze.blue` 和 `https://breezeblue.ai`（登录与每日签到）
- 图标：`magpie.icon` 指向 BreezeBlue 官方 `https://breezeblue.ai/favicon.png`，不打包进本项目；图标版权归 BreezeBlue，如官方不希望第三方使用，可删除该字段或换回自绘图标。
- README 语言：`README.md`（English）、`README.zh-CN.md`、`README.zh-TW.md`、`README.ja.md`、`README.de.md`

## 2. 安装

在项目根目录执行：

```bash
magpie plugin add ./            # local folder
# or after publishing: magpie plugin add magpie-breeze-blue
magpie plugin login breeze
```

只用语音时选择 **Breeze API key**，填入 [Breeze API Key](https://docs.breezeblue.ai/authentication)（`brz_…`）。还要领取每日积分时选择 **Breeze 账号（模型 + 每日签到）**，填入账号邮箱、密码和 API Key。密码只用于换取一次 Breeze 网站会话，不会被保存；Magpie 保存 API Key、邮箱和该会话 Cookie，不会写进本项目的文件。账号方式的风险说明见 4.3。

## 3. 使用 `/v1/audio/speech`

Magpie 网关默认监听 `http://127.0.0.1:3425`。`breeze/breeze-tts-2` 声明为 audio-only，因此不会出现在 `/v1/models` 或 Magpie 的聊天模型选择器中；`/v1/audio/speech` 仍会按 `provider/model` 直接解析它。请求体与 OpenAI TTS 一致：

```json
{
  "model": "breeze/breeze-tts-2",
  "input": "晚安啦",
  "voice": "voc_...",
  "response_format": "mp3",
  "instructions": "用温柔的语气说",
  "speed": 1.05
}
```

`voice` 必须是 Breeze 账号下的真实[音色 ID](https://docs.breezeblue.ai/api-reference/voices/list-voices)（`voc_…`），本项目不硬编码任何用户的音色。

对应的 `curl`：

```bash
curl http://127.0.0.1:3425/v1/audio/speech \
  -H 'content-type: application/json' \
  -d '{"model":"breeze/breeze-tts-2","input":"晚安啦","voice":"voc_...","response_format":"mp3","instructions":"用温柔的语气说","speed":1.05}' \
  --output out.mp3
```

### 3.1 参数

| 字段 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- |
| `model` | 是 | — | 模型 ID，例如 `breeze/breeze-tts-2-multilingual`；去掉 `provider/` 前缀后，其余部分作为 Breeze 的 `model_id` 发送 |
| `input` | 是 | — | 要朗读的文本；空白字符串会返回 400 |
| `voice` | 是 | — | Breeze 音色 ID，例如 `voc_...`；会作为 URL path 段编码 |
| `response_format` | 否 | `mp3` | 见 3.2 的格式映射；未知值按 `mp3` |
| `speed` | 否 | `1` | 夹取到 0.5–2；等于 1 时不发送 |
| `instructions` | 否 | 不发送 | 语气/情绪指令 |
| `language_code` | 否 | `zh` | Breeze 扩展字段，两位 ISO 639-1 代码 |
| `model_id` | 否 | 取自 `model` | Breeze 扩展字段；优先于 `model` |
| `guidance_scale` | 否 | `1` | Breeze 扩展字段，夹取到 1–10；等于 1 时不发送 |
| `use_speaker_boost` | 否 | `false` | Breeze 扩展字段；仅当值为 `true` 时发送 |

`voice_settings` 只在 `speed`、`guidance_scale` 或 `use_speaker_boost` 有非默认值时才出现在 Breeze 请求体中。

### 3.2 格式映射

| `response_format` | Breeze `output_format` |
| --- | --- |
| `mp3` | `mp3` |
| `wav` | `wav_24000` |
| `opus` | `opus` |
| `aac` | `aac_24000_128` |
| `flac` | `flac_24000` |
| `pcm` | `pcm_24000` |
| 其他值 | `mp3` |

成功时原样返回 Breeze 的音频二进制和 `content-type`；Breeze 没有给出时默认 `audio/mpeg`。

### 3.3 错误

Breeze 返回 `{code, detail, error}` 时，插件保留 HTTP 状态，并转换成 OpenAI 形状：

```json
{
  "error": {
    "message": "voice not found",
    "type": "invalid_request_error",
    "param": null,
    "code": "invalid_voice"
  }
}
```

本地校验失败返回 400；非 `/v1/audio/speech` 路径返回 404；非 POST 返回 405。所有错误都不会把 API Key 写进消息或日志。

## 4. 余额

`auth.usage` 会请求 Breeze [`GET /v1/balance`](https://docs.breezeblue.ai/api-reference/account/get-account-balance)，并返回 Magpie 的 wallet window：

```js
{
  plan: 'BreezeBlue',
  windows: [{ name: 'Balance', balance: 1635.6, unit: 'Credits' }]
}
```

`settlement_pending` 为 `true` 时，窗口会带上 `aside: true`，避免路由把它当作会立即耗尽账户的额度。查询失败时返回 `windows: []` 和 `error` 文本，不会把异常抛到 Magpie 外层。

余额只显示在 Magpie 的 provider 卡片/usage 中。使用账号方式登录后，Magpie 也可以自动领取 standard 档每日奖励（见 4.2）。

### 4.1 界面多语言

- `Balance`、`Credits` 使用 Magpie 的英文规范名，Magpie 界面会按当前语言翻译。
- `auth.methods[].labels` 提供 `zh`、`zh-TW`、`ja`、`de` 的登录文案，其他语言回退 `label` 的英文。
- `magpie.summary` 提供 `en`、`zh`、`ja`、`de` 的插件简介；Magpie 的 Discover 卡片按两位语言码取用，`zh-TW` 会回退到 `zh`。

### 4.2 每日签到

Magpie 自己的 `auth.checkin` 钩子（OpenCode 会忽略）会用登录时保存的网站会话调用 `POST https://breezeblue.ai/api/credits/daily-claim`，领取 **standard** 档每日奖励。

- 在 Magpie 设置里打开签到开关（默认关闭）；Magpie 运行期间每个北京日询问一次，并在账号卡片上显示结果。
- 邮箱和密码只用于登录时换取会话 Cookie。密码不会被保存、记录或返回；邮箱和 Cookie 与 API Key 一起保存在 Magpie 的 `plugin-auth.json`（0600）中。
- 只领取 standard 档。Breeze 要求验证码时，插件返回 `captcha`，不会尝试破解。
- 每次签到在领取后会再请求一次 `GET /api/me`，把会话 Cookie 续到新的 30 天有效期。只要 Magpie 在 30 天内跑过一次签到，Cookie 就不会过期；若签到关闭或 Magpie 连续 30 天未运行，需要重新登录。
- 只用 API Key 登录的账号仍可正常合成语音，但在改用账号方式登录前，签到结果为 `ineligible`。

### 4.3 免责声明

每日签到不属于 Breeze 的公开开发者 API。它会用账号密码登录 `breezeblue.ai`，保存网站会话 Cookie，并调用站点自己的 `/api/credits/daily-claim` 和 `/api/me`。这些网站接口未公开，可能随时变更、限流或失效；自动领取每日额度也可能与 BreezeBlue 的服务条款或账号规则冲突。

使用账号登录和自动签到需自行承担风险。本项目与 BreezeBlue 无隶属关系；作者不对账号受限、积分损失或其他后果负责。插件只领取 standard 档，且不会破解验证码。若不接受这些风险，请只用 API Key 登录，并在 Breeze 网页中手动领取。

## 5. 网络与安全

- 插件只访问以下主机：
  - `https://api.breeze.blue`：`/v1/text-to-speech/{voice_id}`、`/v1/models` 和 `/v1/balance`；
  - `https://breezeblue.ai`：`/api/auth/email/continue`（登录）、`/api/credits/daily-claim`（签到）和 `/api/me`（会话续期）。
- 自定义 `fetch` 只处理 `/v1/audio/speech`，其他路径直接返回 JSON 错误，不会转发到 Breeze。
- 发往 `api.breeze.blue` 的请求只带 Breeze 的 `xi-api-key`；不会转发 Magpie 收到的 `authorization` 等请求头。
- API Key 不会出现在日志、错误消息或返回体中。
- 账号密码只在登录时发往 `breezeblue.ai`，不会被保存；会话 Cookie 保存在 `plugin-auth.json`（0600）中，且只会发往 `breezeblue.ai`。
- 包本身不引入任何 npm 运行时依赖。

## 6. 兼容性

开发与验证基于 Magpie `0.1.4280` 的插件接口（`config` / `auth.loader` / `auth.usage` / `provider.models`）；更低版本未验证。可选的每日签到需要支持 `auth.checkin` 的 Magpie 版本；没有该钩子的宿主会忽略它，其余功能不受影响。

测试运行器需要 Node.js 18 或更高版本；插件本身运行在 Magpie 的插件宿主中。

## 7. 开发与测试

```bash
node --test
```

测试使用 `node:test`，通过注入 `fetchImpl` 覆盖请求映射、错误透传和余额解析，不访问真实 Breeze 网络。

## 8. 许可证

MIT，见 `LICENSE`。
