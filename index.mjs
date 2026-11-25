// Magpie 的 Breeze Blue provider 插件接线：config/auth/provider 三个 hook，
// 具体的请求映射与 HTTP 逻辑都在 lib/breeze.mjs。
import {
  BALANCE_PLAN,
  BREEZE_BASE_URL,
  breezeBalance,
  breezeModels,
  createBreezeSpeechFetch,
  speechModelDeclaration,
} from './lib/breeze.mjs'

const PROVIDER_ID = 'breeze'
const MODEL_ID = 'breeze-tts-2'
const MODEL_NAME = 'Breeze TTS 2'

// Magpie 会把模块导出的函数都当作插件，因此这里只导出默认工厂。
export default async function breezePlugin() {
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

      // 余额只用于 Magpie 的 provider 卡片/usage；任何失败都变成 error 文本。
      async usage(getAuth) {
        try {
          const auth = await getAuth()
          const usage = await breezeBalance(auth?.key)
          if (Array.isArray(usage.windows) && usage.windows.length > 0) {
            usage.windows.push({
              name: 'Manual',
              display: 'breezeblue.ai/app',
              aside: true,
            })
          }
          return usage
        } catch (error) {
          return {
            plan: BALANCE_PLAN,
            windows: [],
            error: `Breeze balance: ${error?.message ?? String(error)}`,
          }
        }
      },
    },

    provider: {
      id: PROVIDER_ID,
      async models(provider, context = {}) {
        const given = provider?.models
        // 从厂商列表换掉配置声明；拿不到密钥、厂商列表或解析结果时，回退到配置声明。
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
