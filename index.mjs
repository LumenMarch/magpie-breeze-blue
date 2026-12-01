// Magpie's Breeze Blue provider wiring: the config/auth/provider hooks;
// request mapping and HTTP live in lib/breeze.mjs.
import {
  BALANCE_PLAN,
  BREEZE_BASE_URL,
  breezeBalance,
  breezeDailyClaim,
  breezeModels,
  breezeRenewSession,
  breezeSiteLogin,
  createBreezeSpeechFetch,
  speechModelDeclaration,
} from './lib/breeze.mjs'

const PROVIDER_ID = 'breeze'
const MODEL_ID = 'breeze-tts-2'
const MODEL_NAME = 'Breeze TTS 2'

// Magpie treats every exported function as a plugin, so only the default factory is exported.
export default async function breezePlugin({ client } = {}) {
  return {
    config: async (config) => {
      config.provider ??= {}
      const existing = config.provider[PROVIDER_ID] ?? {}
      config.provider[PROVIDER_ID] = {
        name: 'BreezeBlue',
        npm: '@ai-sdk/openai-compatible',
        api: BREEZE_BASE_URL,
        ...existing,
        models: {
          ...(existing.models ?? {}),
          [MODEL_ID]: {
            ...speechModelDeclaration(MODEL_NAME),
            ...(existing.models?.[MODEL_ID] ?? {}),
          },
        },
      }
    },

    auth: {
      provider: PROVIDER_ID,
      methods: [{
        type: 'api',
        label: 'Breeze API key',
        labels: {
          zh: 'Breeze API 密钥',
          'zh-TW': 'Breeze API 金鑰',
          ja: 'Breeze API キー',
          de: 'Breeze-API-Schlüssel',
        },
        placeholder: 'brz_…',
      }, {
        type: 'api',
        keyless: true,
        label: 'Breeze account (model + daily check-in)',
        labels: {
          zh: 'Breeze 账号（模型 + 每日签到）',
          'zh-TW': 'Breeze 帳號（模型 + 每日簽到）',
          ja: 'Breeze アカウント（モデル + 毎日チェックイン）',
          de: 'Breeze-Konto (Modelle + täglicher Check-in)',
        },
        prompts: [{
          type: 'text',
          key: 'email',
          message: 'Breeze account email',
          messages: {
            zh: 'Breeze 账号邮箱',
            'zh-TW': 'Breeze 帳號信箱',
            ja: 'Breeze アカウントのメールアドレス',
            de: 'E-Mail des Breeze-Kontos',
          },
          validate: (value) => (typeof value === 'string' && value.trim() ? undefined : 'email is required'),
        }, {
          type: 'password',
          key: 'password',
          message: 'Breeze account password (used once; not stored)',
          messages: {
            zh: 'Breeze 账号密码（仅用于本次登录，不保存）',
            'zh-TW': 'Breeze 帳號密碼（僅用於本次登入，不儲存）',
            ja: 'Breeze アカウントのパスワード（今回のログインにのみ使用、保存しません）',
            de: 'Passwort des Breeze-Kontos (nur einmal verwendet, nicht gespeichert)',
          },
          validate: (value) => (typeof value === 'string' && value ? undefined : 'password is required'),
        }, {
          type: 'password',
          key: 'apiKey',
          message: 'Breeze API key (for speech)',
          messages: {
            zh: 'Breeze API 密钥（用于语音合成）',
            'zh-TW': 'Breeze API 金鑰（用於語音合成）',
            ja: 'Breeze API キー（音声合成用）',
            de: 'Breeze-API-Schlüssel (für Sprachausgabe)',
          },
          placeholder: 'brz_…',
          validate: (value) => (typeof value === 'string' && value.trim() ? undefined : 'API key is required'),
        }],
        // The password only opens a web session here; the API key, email and cookie are stored, the password is not.
        async authorize(inputs) {
          const email = typeof inputs?.email === 'string' ? inputs.email.trim() : ''
          const password = typeof inputs?.password === 'string' ? inputs.password : ''
          const key = typeof inputs?.apiKey === 'string' ? inputs.apiKey.trim() : ''
          if (!email || !password || !key) {
            return { type: 'failed', error: 'Breeze account email, password and API key are required' }
          }
          const session = await breezeSiteLogin(email, password)
          if (session.error) return { type: 'failed', error: session.error }
          return {
            type: 'success',
            key,
            accountId: email,
            metadata: { email, cookie: session.cookie },
          }
        },
      }],

      async loader(getAuth) {
        let auth
        try {
          auth = await getAuth()
        } catch {
          return {}
        }
        const key = auth?.type === 'api' && typeof auth.key === 'string' ? auth.key : ''
        if (!key) return {}
        return {
          baseURL: BREEZE_BASE_URL,
          fetch: createBreezeSpeechFetch(key),
        }
      },

      // The balance is only for Magpie's provider card/usage; any failure becomes an error string.
      async usage(getAuth) {
        try {
          const auth = await getAuth()
          return await breezeBalance(auth?.key)
        } catch (error) {
          return {
            plan: BALANCE_PLAN,
            windows: [],
            error: `Breeze balance: ${error?.message ?? String(error)}`,
          }
        }
      },

      // Magpie's daily check-in hook: claim the standard reward with the web session saved at sign-in.
      // Accounts with no cookie (API-key only) stay usable but do not take part in check-in.
      async checkin(getAuth) {
        let auth
        try {
          auth = await getAuth()
        } catch {
          auth = null
        }
        const cookie = typeof auth?.metadata?.cookie === 'string' ? auth.metadata.cookie.trim() : ''
        if (!cookie) {
          return {
            outcome: 'ineligible',
            message: 'Sign in with the Breeze account method to claim daily credits',
          }
        }
        let result
        try {
          result = await breezeDailyClaim(cookie, globalThis.fetch, AbortSignal.timeout(15000))
        } catch (error) {
          result = {
            outcome: 'failed',
            message: `Breeze check-in failed: ${error?.message ?? String(error)}`,
          }
        }

        // The claim itself does not renew the session; call /api/me daily to slide the 30-day expiry forward.
        try {
          const renewed = await breezeRenewSession(cookie, globalThis.fetch, AbortSignal.timeout(15000))
          if (renewed && auth && typeof client?.auth?.set === 'function') {
            await client.auth.set({
              path: { id: PROVIDER_ID },
              body: {
                ...auth,
                metadata: { ...(auth.metadata ?? {}), cookie: renewed },
              },
            })
          }
        } catch {
          // A failed renewal does not change this check-in's result.
        }

        return result
      },
    },

    provider: {
      id: PROVIDER_ID,
      async models(provider, context = {}) {
        const given = provider?.models
        // Replace the configured declaration with the vendor list; fall back to it when the key, list or parse is unavailable.
        const auth = context?.auth
        const key = auth?.type === 'api' && typeof auth?.key === 'string' ? auth.key.trim() : ''
        if (!key) return given ?? { [MODEL_ID]: speechModelDeclaration(MODEL_NAME) }
        let fresh = null
        try {
          fresh = await breezeModels(key, globalThis.fetch, context?.signal ?? AbortSignal.timeout(15000))
        } catch {
          fresh = null
        }
        return fresh ?? given ?? { [MODEL_ID]: speechModelDeclaration(MODEL_NAME) }
      },
    },
  }
}
