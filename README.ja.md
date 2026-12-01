# magpie-breeze-blue

## 1. これは何か

`magpie-breeze-blue` は Magpie 用の [Breeze Blue](https://breezeblue.ai/) TTS プロバイダープラグインです。Magpie ゲートウェイの OpenAI 互換 `POST /v1/audio/speech` リクエストを Breeze 公式の [`/v1/text-to-speech/{voice_id}`](https://docs.breezeblue.ai/api-reference/text-to-speech/convert-text-to-speech) リクエストに変換し、`auth.usage` で Breeze の残高を Magpie のプロバイダーカード/使用量に表示します。

- provider id: `breeze`
- 表示名: `BreezeBlue`
- モデル: Breeze の `/v1/models` から列挙（現在は `breeze-tts-2` と `breeze-tts-2-multilingual`）、各々 `text` 入力と `audio` 出力。API キーがない場合、またはベンダーの一覧を取得できない場合（リクエスト失敗、非 2xx、解析不能、空）は `breeze-tts-2` 宣言にフォールバック
- UI 文言: `en` / `zh` / `zh-TW` / `ja` / `de`、それ以外は英語
- ネットワーク接続先: `https://api.breeze.blue` と `https://breezeblue.ai`（サインインと毎日チェックイン）
- アイコン: `magpie.icon` は BreezeBlue 公式の `https://breezeblue.ai/favicon.png` を指します。本プロジェクトには同梱しません。アイコンの権利は BreezeBlue に帰属します。公式が第三者利用を望まない場合は、このフィールドを削除するか独自アイコンに差し替えてください。
- README の言語: `README.md`（English）、`README.zh-CN.md`、`README.zh-TW.md`、`README.ja.md`、`README.de.md`

## 2. インストール

プロジェクトのルートで実行します。

```bash
magpie plugin add ./            # local folder
# or after publishing: magpie plugin add magpie-breeze-blue
magpie plugin login breeze
```

音声合成だけを使う場合は **Breeze API key** を選び、Breeze の [API キー](https://docs.breezeblue.ai/authentication)（`brz_…`）を入力します。デイリークレジットも受け取る場合は **Breeze アカウント（モデル + 毎日チェックイン）** を選び、アカウントのメールアドレス、パスワード、API キーを入力します。パスワードは Breeze の Web セッションを一度取得するためだけに使われ、保存されません。Magpie が保持するのは API キー、メールアドレス、そのセッション Cookie で、本プロジェクトのファイルには書き込まれません。アカウント方式のリスクについては 4.3 を参照してください。

## 3. `/v1/audio/speech` の使い方

Magpie ゲートウェイは既定で `http://127.0.0.1:3425` を待ち受けます。`breeze/breeze-tts-2` は audio-only として宣言されているため、`/v1/models` や Magpie のチャットモデル選択には表示されません。`/v1/audio/speech` では `provider/model` で直接解決できます。リクエスト本文は OpenAI TTS 互換です。

```json
{
  "model": "breeze/breeze-tts-2",
  "input": "おやすみなさい。",
  "voice": "voc_...",
  "response_format": "mp3",
  "instructions": "やさしい口調で。",
  "speed": 1.05
}
```

`voice` には Breeze アカウントの実際の[音声 ID](https://docs.breezeblue.ai/api-reference/voices/list-voices)（`voc_…`）を指定してください。本プロジェクトは特定ユーザーの音声をハードコードしません。

対応する `curl`:

```bash
curl http://127.0.0.1:3425/v1/audio/speech \
  -H 'content-type: application/json' \
  -d '{"model":"breeze/breeze-tts-2","input":"おやすみなさい。","voice":"voc_...","response_format":"mp3","instructions":"やさしい口調で。","speed":1.05}' \
  --output out.mp3
```

### 3.1 パラメータ

| フィールド | 必須 | 既定値 | 説明 |
| --- | --- | --- | --- |
| `model` | はい | — | モデル ID（例: `breeze/breeze-tts-2-multilingual`）。`provider/` 前置きを外した残りが Breeze の `model_id` として送信されます |
| `input` | はい | — | 読み上げるテキスト。空白文字列は 400 |
| `voice` | はい | — | Breeze の音声 ID（例: `voc_...`）。URL パスとしてエンコード |
| `response_format` | いいえ | `mp3` | 3.2 の対応表を参照。不明な値は `mp3` |
| `speed` | いいえ | `1` | 0.5–2 に丸められる。1 のときは送信しない |
| `instructions` | いいえ | 送信しない | 口調や感情の指示 |
| `language_code` | いいえ | `zh` | Breeze 拡張フィールド。ISO 639-1 の 2 文字コード |
| `model_id` | いいえ | `model` から | Breeze 拡張フィールド。`model` より優先 |
| `guidance_scale` | いいえ | `1` | Breeze 拡張フィールド。1–10 に丸められる。1 のときは送信しない |
| `use_speaker_boost` | いいえ | `false` | Breeze 拡張フィールド。`true` のときだけ送信 |

`voice_settings` は `speed`、`guidance_scale`、`use_speaker_boost` のいずれかが既定値以外のときだけ Breeze のリクエスト本文に現れます。

### 3.2 フォーマット対応

| `response_format` | Breeze `output_format` |
| --- | --- |
| `mp3` | `mp3` |
| `wav` | `wav_24000` |
| `opus` | `opus` |
| `aac` | `aac_24000_128` |
| `flac` | `flac_24000` |
| `pcm` | `pcm_24000` |
| その他 | `mp3` |

成功時は Breeze の音声バイト列と `content-type` をそのまま返します。Breeze が `content-type` を返さない場合は `audio/mpeg` を使います。

### 3.3 エラー

Breeze が `{code, detail, error}` を返した場合、プラグインは HTTP ステータスを維持し、本文を OpenAI 形式に変換します。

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

ローカル検証の失敗は 400、`/v1/audio/speech` 以外のパスは 404、POST 以外のメソッドは 405 を返します。API キーがメッセージやログに含まれることはありません。

## 4. 残高

`auth.usage` は Breeze の [`GET /v1/balance`](https://docs.breezeblue.ai/api-reference/account/get-account-balance) を呼び出し、Magpie の wallet window を返します。

```js
{
  plan: 'BreezeBlue',
  windows: [{ name: 'Balance', balance: 1635.6, unit: 'Credits' }]
}
```

`settlement_pending` が `true` のとき、ウィンドウには `aside: true` が付き、ルーティングが即座に尽きる枠として扱いません。取得に失敗した場合は `windows: []` と `error` 文字列を返し、例外を Magpie の外側へ投げません。

残高は Magpie のプロバイダーカード/使用量にだけ表示されます。アカウント方式でサインインすると、Magpie が standard のデイリー報酬を自動で受け取ることもできます（4.2 参照）。

### 4.1 UI の多言語対応

- `Balance`、`Credits` は Magpie の英語の正規名で、Magpie が現在の UI 言語に翻訳します。
- `auth.methods[].labels` は `zh`、`zh-TW`、`ja`、`de` のログイン文言を提供します。それ以外の言語は英語の `label` を使います。
- `magpie.summary` は `en`、`zh`、`ja`、`de` のプラグイン概要を提供します。Magpie の Discover カードは 2 文字の言語コードで選ぶため、`zh-TW` は `zh` にフォールバックします。

### 4.2 毎日チェックイン

Magpie 独自の `auth.checkin` フック（OpenCode は無視します）が、サインイン時に保存した Web セッションで `POST https://breezeblue.ai/api/credits/daily-claim` を呼び、**standard** のデイリー報酬を受け取ります。

- Magpie の設定でチェックインをオンにします（既定はオフ）。Magpie の実行中、北京日のごとに一度問い合わせ、結果をアカウントカードに表示します。
- メールアドレスとパスワードは、サインイン時にセッション Cookie を取得するためだけに使います。パスワードは保存・記録・返却されません。メールアドレスと Cookie は API キーとともに Magpie の `plugin-auth.json`（0600）に保存されます。
- 受け取るのは standard のみです。Breeze が captcha を求めた場合、プラグインは `captcha` を返し、決して解こうとしません。
- 各チェックインは受け取り後に `GET /api/me` も呼び、セッション Cookie を新しい 30 日間に更新します。Magpie が 30 日以内に一度チェックインすれば Cookie は切れません。チェックインがオフ、または Magpie が 30 日間動かなかった場合は、同じ方法で再サインインしてください。
- API キーだけでサインインしたアカウントは音声合成を続けられますが、アカウント方式でサインインするまでチェックインは `ineligible` になります。

### 4.3 免責事項

毎日のチェックインは Breeze の公開開発者 API の一部ではありません。アカウントのパスワードで `breezeblue.ai` にサインインし、Web セッション Cookie を保存して、サイト自身の `/api/credits/daily-claim` と `/api/me` を呼び出します。これらの Web エンドポイントは非公開で、いつ変更・制限・停止されてもおかしくありません。自動受け取りは BreezeBlue の利用規約やアカウント規則に抵触する可能性があります。

アカウントでのサインインとチェックインは自己責任で使用してください。本プロジェクトは BreezeBlue と無関係であり、作者はアカウントの制限、クレジットの損失、その他の結果について責任を負いません。プラグインは standard のみを取得し、captcha を解くことはありません。これらに同意できない場合は、API キーのみでサインインし、Breeze の Web アプリで手動で受け取ってください。

## 5. ネットワークとセキュリティ

- プラグインが接続するのは次のホストだけです。
  - `https://api.breeze.blue`: `/v1/text-to-speech/{voice_id}`、`/v1/models`、`/v1/balance`
  - `https://breezeblue.ai`: `/api/auth/email/continue`（サインイン）、`/api/credits/daily-claim`（チェックイン）、`/api/me`（セッション更新）
- カスタム `fetch` は `/v1/audio/speech` だけを処理します。それ以外のパスは JSON エラーを返し、Breeze へ転送しません。
- `api.breeze.blue` へのリクエストには Breeze の `xi-api-key` だけを付けます。Magpie が受け取った `authorization` などのヘッダーは転送しません。
- API キーはログ、エラーメッセージ、レスポンス本文に現れません。
- アカウントのパスワードはサインイン時に `breezeblue.ai` へだけ送られ、保存されません。セッション Cookie は `plugin-auth.json`（0600）に保存され、`breezeblue.ai` へだけ送られます。
- パッケージに npm の実行時依存はありません。

## 6. 互換性

Magpie `0.1.4280` のプラグインインターフェース（`config` / `auth.loader` / `auth.usage` / `provider.models`）を基準に開発・検証しています。それより古いバージョンは未検証です。任意の毎日チェックインには `auth.checkin` を備えた Magpie が必要です。このフックがないホストでは無視され、ほかの機能はこれまでどおり動作します。

テストランナーには Node.js 18 以上が必要です。プラグイン自体は Magpie のプラグインホストで動作します。

## 7. 開発とテスト

```bash
node --test
```

テストは `node:test` を使い、`fetchImpl` を注入してリクエスト対応、エラーの透過、残高解析をカバーします。実際の Breeze ネットワークには接続しません。

## 8. ライセンス

MIT。`LICENSE` を参照してください。
