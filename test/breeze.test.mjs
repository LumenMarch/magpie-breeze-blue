import test from 'node:test'
import assert from 'node:assert/strict'

import {
  BALANCE_PLAN,
  BALANCE_NAME,
  BALANCE_UNIT,
  BREEZE_BASE_URL,
  BREEZE_SITE_URL,
  DEFAULT_GUIDANCE_SCALE,
  DEFAULT_LANGUAGE_CODE,
  DEFAULT_MODEL_ID,
  MAX_GUIDANCE_SCALE,
  MAX_SPEED,
  MIN_GUIDANCE_SCALE,
  MIN_SPEED,
  breezeBalance,
  breezeDailyClaim,
  breezeErrorMessage,
  breezeModels,
  breezeRenewSession,
  breezeSiteLogin,
  breezeSpeech,
  buildSpeechRequest,
  clampGuidanceScale,
  clampSpeed,
  createBreezeSpeechFetch,
  mapResponseFormat,
  parseJsonBody,
} from '../lib/breeze.mjs'

import breezePlugin from '../index.mjs'

const AUDIO_BYTES = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00])
const AUDIO_CAPABILITIES = {
  input: { text: true, image: false, audio: false, video: false, pdf: false },
  output: { text: false, image: false, audio: true, video: false, pdf: false },
}

function audioResponse({ status = 200, type = 'audio/mpeg', body = AUDIO_BYTES } = {}) {
  return new Response(body, { status, headers: { 'content-type': type } })
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function recorder(handler) {
  const calls = []
  return {
    calls,
    fetch: async (input, init = {}) => {
      calls.push({ url: String(input), init })
      return handler(input, init)
    },
  }
}

async function bytes(response) {
  return new Uint8Array(await response.arrayBuffer())
}

test('response_format 映射到 Breeze output_format', () => {
  const cases = new Map([
    ['mp3', 'mp3'],
    ['wav', 'wav_24000'],
    ['opus', 'opus'],
    ['aac', 'aac_24000_128'],
    ['flac', 'flac_24000'],
    ['pcm', 'pcm_24000'],
    ['MP3', 'mp3'],
    ['wav_24000', 'mp3'],
  ])
  for (const [input, expected] of cases) assert.equal(mapResponseFormat(input), expected, input)
  assert.equal(mapResponseFormat(undefined), 'mp3')
  assert.equal(mapResponseFormat(123), 'mp3')
})

test('buildSpeechRequest 默认省略 model_id、language_code 之外的字段', () => {
  const built = buildSpeechRequest({ input: ' 晚安啦 ', voice: ' voc_test ', response_format: 'wav' })
  assert.equal(built.error, undefined)
  assert.equal(built.voice, 'voc_test')
  assert.equal(built.format, 'wav_24000')
  assert.deepEqual(built.payload, {
    text: '晚安啦',
    model_id: DEFAULT_MODEL_ID,
    language_code: DEFAULT_LANGUAGE_CODE,
  })
  assert.ok(!('instructions' in built.payload))
  assert.ok(!('voice_settings' in built.payload))
})

test('buildSpeechRequest 映射扩展字段与非默认 voice_settings', () => {
  const built = buildSpeechRequest({
    input: '晚安啦',
    voice: 'voc_test',
    response_format: 'aac',
    instructions: ' 用温柔的语气说 ',
    language_code: 'en',
    model_id: 'custom-model',
    speed: 1.05,
    guidance_scale: 4,
    use_speaker_boost: true,
  })
  assert.equal(built.format, 'aac_24000_128')
  assert.deepEqual(built.payload, {
    text: '晚安啦',
    model_id: 'custom-model',
    language_code: 'en',
    instructions: '用温柔的语气说',
    voice_settings: {
      speed: 1.05,
      guidance_scale: 4,
      use_speaker_boost: true,
    },
  })
})

test('speed 夹取到 0.5–2，等于 1 时不发送', () => {
  assert.equal(clampSpeed(0.1), MIN_SPEED)
  assert.equal(clampSpeed(9), MAX_SPEED)
  assert.equal(clampSpeed('1.25'), 1.25)
  assert.equal(clampSpeed(undefined), null)
  assert.equal(clampSpeed(true), null)
  assert.equal(clampSpeed('abc'), null)

  assert.deepEqual(buildSpeechRequest({ input: 'x', voice: 'v', speed: 0.1 }).payload.voice_settings, { speed: MIN_SPEED })
  assert.deepEqual(buildSpeechRequest({ input: 'x', voice: 'v', speed: 9 }).payload.voice_settings, { speed: MAX_SPEED })
  assert.ok(!('voice_settings' in buildSpeechRequest({ input: 'x', voice: 'v', speed: 1 }).payload))
})

test('guidance_scale 夹取到 1–10，等于 1 时不发送', () => {
  assert.equal(clampGuidanceScale(0), MIN_GUIDANCE_SCALE)
  assert.equal(clampGuidanceScale(99), MAX_GUIDANCE_SCALE)
  assert.equal(clampGuidanceScale(4), 4)
  assert.equal(clampGuidanceScale(null), null)

  assert.ok(!('voice_settings' in buildSpeechRequest({ input: 'x', voice: 'v', guidance_scale: DEFAULT_GUIDANCE_SCALE }).payload))
  assert.ok(!('voice_settings' in buildSpeechRequest({ input: 'x', voice: 'v', guidance_scale: 0 }).payload))
  assert.deepEqual(
    buildSpeechRequest({ input: 'x', voice: 'v', guidance_scale: 99 }).payload.voice_settings,
    { guidance_scale: MAX_GUIDANCE_SCALE },
  )
  assert.ok(!('voice_settings' in buildSpeechRequest({ input: 'x', voice: 'v', use_speaker_boost: false }).payload))
})

test('缺少 input 或 voice 返回 400 且不访问 Breeze', async () => {
  const fake = recorder(() => audioResponse())

  const noInput = await breezeSpeech({ voice: 'voc_test' }, 'brz_key', fake.fetch)
  assert.equal(noInput.status, 400)
  assert.match((await noInput.json()).error.message, /input/)

  const noVoice = await breezeSpeech({ input: '你好' }, 'brz_key', fake.fetch)
  assert.equal(noVoice.status, 400)
  assert.match((await noVoice.json()).error.message, /voice/)

  assert.equal(fake.calls.length, 0)
})

test('breezeSpeech 发送正确的 URL、鉴权头和 JSON 体', async () => {
  const fake = recorder(() => audioResponse())
  const response = await breezeSpeech({
    input: '晚安啦',
    voice: 'voc_test',
    response_format: 'mp3',
    speed: 1.05,
    instructions: '用温柔的语气说',
  }, ' brz_key ', fake.fetch)

  assert.equal(fake.calls.length, 1)
  const call = fake.calls[0]
  assert.equal(call.url, `${BREEZE_BASE_URL}/text-to-speech/voc_test?output_format=mp3&delivery=sync`)
  assert.equal(call.init.method, 'POST')
  assert.equal(call.init.headers['xi-api-key'], 'brz_key')
  assert.equal(call.init.headers['content-type'], 'application/json')
  assert.deepEqual(JSON.parse(call.init.body), {
    text: '晚安啦',
    model_id: DEFAULT_MODEL_ID,
    language_code: DEFAULT_LANGUAGE_CODE,
    instructions: '用温柔的语气说',
    voice_settings: { speed: 1.05 },
  })

  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'audio/mpeg')
  assert.deepEqual(await bytes(response), AUDIO_BYTES)
})

test('voice 作为 URL path 段编码', async () => {
  const fake = recorder(() => audioResponse())
  await breezeSpeech({ input: 'x', voice: 'voc_a/b' }, 'key', fake.fetch)
  assert.equal(
    fake.calls[0].url,
    `${BREEZE_BASE_URL}/text-to-speech/voc_a%2Fb?output_format=mp3&delivery=sync`,
  )
})

test('保留 Breeze 返回的 content-type', async () => {
  const fake = recorder(() => audioResponse({ type: 'audio/wav' }))
  const response = await breezeSpeech({ input: 'x', voice: 'v', response_format: 'wav' }, 'key', fake.fetch)
  assert.equal(response.headers.get('content-type'), 'audio/wav')
})

test('Breeze 错误 detail 透传为 OpenAI 错误 JSON', async () => {
  const fake = recorder(() => jsonResponse({ code: 'invalid_voice', detail: 'voice not found', error: 'bad_request' }, 404))
  const response = await breezeSpeech({ input: 'x', voice: 'voc_x' }, 'key', fake.fetch)
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), {
    error: {
      message: 'voice not found',
      type: 'invalid_request_error',
      param: null,
      code: 'invalid_voice',
    },
  })
})

test('Breeze 非 JSON 错误保留 HTTP 状态并分类', async () => {
  const failure = recorder(() => new Response('upstream down', { status: 503, statusText: 'Service Unavailable' }))
  const response = await breezeSpeech({ input: 'x', voice: 'v' }, 'key', failure.fetch)
  assert.equal(response.status, 503)
  const body = await response.json()
  assert.equal(body.error.type, 'api_error')
  assert.match(body.error.message, /Service Unavailable/)
  assert.equal(body.error.code, null)

  const limited = recorder(() => jsonResponse({ detail: 'slow down' }, 429))
  const rate = await breezeSpeech({ input: 'x', voice: 'v' }, 'key', limited.fetch)
  assert.equal((await rate.json()).error.type, 'rate_limit_error')
})

test('网络失败返回 502 且不泄漏 API Key', async () => {
  const secret = 'brz_super_secret'
  const response = await breezeSpeech({ input: 'x', voice: 'v' }, secret, async () => {
    throw new Error('socket closed')
  })
  assert.equal(response.status, 502)
  const body = await response.json()
  assert.match(body.error.message, /socket closed/)
  assert.ok(!JSON.stringify(body).includes(secret))
})

test('parseJsonBody 接受字符串、字节和对象', () => {
  assert.deepEqual(parseJsonBody('{"input":"x"}'), { value: { input: 'x' } })
  assert.deepEqual(parseJsonBody(new TextEncoder().encode('{"input":"x"}')), { value: { input: 'x' } })
  assert.deepEqual(parseJsonBody({ input: 'x' }), { value: { input: 'x' } })
  assert.match(parseJsonBody('').error, /empty/)
  assert.match(parseJsonBody('not json').error, /not valid JSON/)
  assert.match(parseJsonBody('[]').error, /JSON object/)
})

test('createBreezeSpeechFetch 只转发 POST /audio/speech', async () => {
  const fake = recorder(() => audioResponse())
  const fetch = createBreezeSpeechFetch('brz_key', fake.fetch)

  const response = await fetch(new Request('https://api.breeze.blue/v1/audio/speech', {
    method: 'POST',
    body: JSON.stringify({ input: '你好', voice: 'voc_test' }),
  }))
  assert.equal(response.status, 200)
  assert.equal(fake.calls.length, 1)
  assert.equal(
    fake.calls[0].url,
    `${BREEZE_BASE_URL}/text-to-speech/voc_test?output_format=mp3&delivery=sync`,
  )

  const wrongPath = await fetch('https://api.breeze.blue/v1/chat/completions', { method: 'POST', body: '{}' })
  assert.equal(wrongPath.status, 404)
  assert.equal(fake.calls.length, 1)

  const wrongMethod = await fetch('https://api.breeze.blue/v1/audio/speech', { method: 'GET' })
  assert.equal(wrongMethod.status, 405)
  assert.equal(fake.calls.length, 1)

  const badJson = await fetch('https://api.breeze.blue/v1/audio/speech', { method: 'POST', body: '{' })
  assert.equal(badJson.status, 400)
  assert.equal(fake.calls.length, 1)
})

test('createBreezeSpeechFetch 把请求的 model 映射为 Breeze 的 model_id', async () => {
  const fake = recorder(() => audioResponse())
  const fetch = createBreezeSpeechFetch('brz_key', fake.fetch)

  await fetch('https://api.breeze.blue/v1/audio/speech', {
    method: 'POST',
    body: JSON.stringify({ model: 'breeze-tts-2-multilingual', input: 'Hello', voice: 'voc_test' }),
  })
  assert.equal(JSON.parse(fake.calls[0].init.body).model_id, 'breeze-tts-2-multilingual')

  await fetch('https://api.breeze.blue/v1/audio/speech', {
    method: 'POST',
    body: JSON.stringify({
      model: 'breeze/breeze-tts-2',
      model_id: 'breeze-tts-2-multilingual',
      input: 'Hello',
      voice: 'voc_test',
    }),
  })
  assert.equal(JSON.parse(fake.calls[1].init.body).model_id, 'breeze-tts-2-multilingual')
})

test('余额窗口名和单位使用 Magpie 的英文规范名', () => {
  assert.equal(BALANCE_NAME, 'Balance')
  assert.equal(BALANCE_UNIT, 'Credits')
})

test('breezeBalance 返回 Magpie wallet window', async () => {
  const fake = recorder(() => jsonResponse({
    balance: 1635.6,
    balance_millicredits: 1635600,
    settlement_pending: false,
  }))
  const usage = await breezeBalance(' brz_key ', fake.fetch)

  assert.deepEqual(usage, {
    plan: BALANCE_PLAN,
    windows: [{ name: BALANCE_NAME, balance: 1635.6, unit: BALANCE_UNIT }],
  })
  assert.equal(fake.calls[0].url, `${BREEZE_BASE_URL}/balance`)
  assert.equal(fake.calls[0].init.method, 'GET')
  assert.equal(fake.calls[0].init.headers['xi-api-key'], 'brz_key')
})

test('breezeBalance 标记 settlement_pending 并把余额限制为非负', async () => {
  const pending = await breezeBalance('key', async () => jsonResponse({ balance: 12.5, settlement_pending: true }))
  assert.deepEqual(pending.windows[0], {
    name: BALANCE_NAME,
    balance: 12.5,
    unit: BALANCE_UNIT,
    aside: true,
  })

  const negative = await breezeBalance('key', async () => jsonResponse({ balance: -3 }))
  assert.equal(negative.windows[0].balance, 0)
})

test('breezeBalance 失败时返回空 windows 和 error', async () => {
  const unauthorized = await breezeBalance('key', async () => jsonResponse({
    code: 'unauthorized',
    detail: 'invalid key',
    error: 'auth',
  }, 401))
  assert.deepEqual(unauthorized.windows, [])
  assert.match(unauthorized.error, /invalid key/)
  assert.equal(unauthorized.plan, BALANCE_PLAN)

  const offline = await breezeBalance('key', async () => {
    throw new Error('offline')
  })
  assert.deepEqual(offline.windows, [])
  assert.match(offline.error, /offline/)

  const invalid = await breezeBalance('key', async () => jsonResponse({ balance: null }))
  assert.deepEqual(invalid.windows, [])
  assert.match(invalid.error, /numeric balance/)

  const noKey = await breezeBalance('', async () => {
    throw new Error('should not call')
  })
  assert.deepEqual(noKey.windows, [])
  assert.match(noKey.error, /not signed in/)
})

test('breezeErrorMessage 优先 detail 并兼容数组与对象', () => {
  assert.equal(breezeErrorMessage({ detail: 'a', error: 'b' }), 'a')
  assert.equal(breezeErrorMessage({ detail: [{ msg: 'x' }, { msg: 'y' }] }), 'x; y')
  assert.equal(breezeErrorMessage({ error: { message: 'nested' } }), 'nested')
  assert.equal(breezeErrorMessage(null, 'fallback'), 'fallback')
})

test('breezeSiteLogin 用邮箱密码换网站 Cookie，不返回密码', async () => {
  const original = globalThis.fetch
  const headers = new Headers()
  headers.append('set-cookie', 'sid=abc; Path=/; HttpOnly')
  headers.append('set-cookie', 'theme=dark; Path=/')
  const fake = recorder(() => new Response('{"ok":true}', { status: 200, headers }))
  globalThis.fetch = fake.fetch
  try {
    const session = await breezeSiteLogin(' me@example.com ', 'secret-pw')
    assert.deepEqual(session, { email: 'me@example.com', cookie: 'sid=abc; theme=dark' })
    assert.equal(fake.calls[0].url, `${BREEZE_SITE_URL}/api/auth/email/continue`)
    assert.equal(fake.calls[0].init.method, 'POST')
    assert.deepEqual(JSON.parse(fake.calls[0].init.body), { email: 'me@example.com', password: 'secret-pw' })
    assert.equal(fake.calls[0].init.headers.origin, BREEZE_SITE_URL)
    assert.equal(fake.calls[0].init.headers.referer, `${BREEZE_SITE_URL}/app/studio`)
    assert.ok(!JSON.stringify(session).includes('secret-pw'))
  } finally {
    globalThis.fetch = original
  }
})

test('breezeSiteLogin 失败时不泄漏密码', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => jsonResponse({ detail: 'invalid credentials' }, 401)
  try {
    const session = await breezeSiteLogin('me@example.com', 'secret-pw')
    assert.equal(session.cookie, undefined)
    assert.match(session.error, /401/)
    assert.match(session.error, /invalid credentials/)
    assert.ok(!session.error.includes('secret-pw'))
  } finally {
    globalThis.fetch = original
  }
})

test('breezeDailyClaim 映射 claimed/done/expired/captcha', async () => {
  const original = globalThis.fetch
  try {
    const fake = recorder(() => jsonResponse({ claimed: true, credits_issued: 100, balance: 1735 }))
    globalThis.fetch = fake.fetch
    const claimed = await breezeDailyClaim('sid=abc')
    assert.equal(claimed.outcome, 'claimed')
    assert.equal(claimed.credit, 100)
    assert.equal(fake.calls[0].url, `${BREEZE_SITE_URL}/api/credits/daily-claim`)
    assert.equal(fake.calls[0].init.method, 'POST')
    assert.equal(fake.calls[0].init.headers.cookie, 'sid=abc')
    assert.deepEqual(JSON.parse(fake.calls[0].init.body), { reward_tier: 'standard' })

    globalThis.fetch = async () => jsonResponse({ already_claimed: true }, 409)
    assert.equal((await breezeDailyClaim('sid=abc')).outcome, 'done')

    globalThis.fetch = async () => jsonResponse({ detail: 'unauthorized' }, 401)
    const expired = await breezeDailyClaim('sid=abc')
    assert.equal(expired.outcome, 'failed')
    assert.match(expired.message, /sign in again/)

    globalThis.fetch = async () => new Response('captcha required', { status: 403 })
    assert.equal((await breezeDailyClaim('sid=abc')).outcome, 'captcha')

    globalThis.fetch = async () => jsonResponse({ claimed: false, message: 'not eligible' })
    const ineligible = await breezeDailyClaim('sid=abc')
    assert.equal(ineligible.outcome, 'ineligible')
    assert.match(ineligible.message, /not eligible/)

    const noCookie = await breezeDailyClaim('')
    assert.equal(noCookie.outcome, 'failed')
  } finally {
    globalThis.fetch = original
  }
})

test('auth 第二方法保存 API key、邮箱和 Cookie，不保存密码', async () => {
  const original = globalThis.fetch
  const headers = new Headers()
  headers.append('set-cookie', 'sid=abc; Path=/')
  const fake = recorder(() => new Response('{}', { status: 200, headers }))
  globalThis.fetch = fake.fetch
  try {
    const hooks = await breezePlugin()
    const method = hooks.auth.methods[1]
    assert.equal(method.type, 'api')
    assert.equal(method.keyless, true)
    assert.deepEqual(method.prompts.map((prompt) => prompt.key), ['email', 'password', 'apiKey'])
    assert.equal(typeof hooks.auth.checkin, 'function')

    const result = await method.authorize({
      email: 'me@example.com',
      password: 'secret-pw',
      apiKey: ' brz_key ',
    })
    assert.equal(result.type, 'success')
    assert.equal(result.key, 'brz_key')
    assert.equal(result.accountId, 'me@example.com')
    assert.deepEqual(result.metadata, { email: 'me@example.com', cookie: 'sid=abc' })
    assert.ok(!JSON.stringify(result).includes('secret-pw'))

    globalThis.fetch = async () => jsonResponse({ detail: 'invalid credentials' }, 401)
    const failed = await method.authorize({
      email: 'me@example.com',
      password: 'secret-pw',
      apiKey: 'brz_key',
    })
    assert.equal(failed.type, 'failed')
    assert.match(failed.error, /invalid credentials/)
    assert.ok(!failed.error.includes('secret-pw'))
  } finally {
    globalThis.fetch = original
  }
})

test('auth.checkin 用保存的 Cookie 领取额度', async () => {
  const original = globalThis.fetch
  const fake = recorder(() => jsonResponse({ claimed: true, credits_issued: 100 }))
  globalThis.fetch = fake.fetch
  try {
    const hooks = await breezePlugin()
    const result = await hooks.auth.checkin(async () => ({
      type: 'api',
      key: 'brz_key',
      metadata: { cookie: 'sid=abc' },
    }))
    assert.equal(result.outcome, 'claimed')
    assert.equal(result.credit, 100)
    assert.equal(fake.calls.length, 2)
    assert.equal(fake.calls[0].url, `${BREEZE_SITE_URL}/api/credits/daily-claim`)
    assert.equal(fake.calls[0].init.headers.cookie, 'sid=abc')
    assert.equal(fake.calls[1].url, `${BREEZE_SITE_URL}/api/me`)
  } finally {
    globalThis.fetch = original
  }
})

test('breezeRenewSession 从 /api/me 的 Set-Cookie 续会话', async () => {
  const original = globalThis.fetch
  const headers = new Headers()
  headers.append('set-cookie', 'breeze_blue_session=new; Path=/; HttpOnly; Secure; SameSite=Lax')
  const fake = recorder(() => new Response('{}', { status: 200, headers }))
  globalThis.fetch = fake.fetch
  try {
    const next = await breezeRenewSession('breeze_blue_session=old; theme=dark')
    assert.equal(next, 'breeze_blue_session=new; theme=dark')
    assert.equal(fake.calls[0].url, `${BREEZE_SITE_URL}/api/me`)
    assert.equal(fake.calls[0].init.method, 'GET')
    assert.equal(fake.calls[0].init.headers.cookie, 'breeze_blue_session=old; theme=dark')

    globalThis.fetch = async () => new Response('{}', { status: 401 })
    assert.equal(await breezeRenewSession('breeze_blue_session=old'), null)
    assert.equal(await breezeRenewSession(''), null)
  } finally {
    globalThis.fetch = original
  }
})

test('auth.checkin 续期并把新 Cookie 保存回账号', async () => {
  const original = globalThis.fetch
  const fake = recorder((input) => {
    const url = String(input)
    if (url.endsWith('/api/me')) {
      const headers = new Headers()
      headers.append('set-cookie', 'breeze_blue_session=new; Path=/; HttpOnly; Secure; SameSite=Lax')
      return new Response('{}', { status: 200, headers })
    }
    return jsonResponse({ claimed: true, credits_issued: 100 })
  })
  globalThis.fetch = fake.fetch
  const saved = []
  try {
    const hooks = await breezePlugin({
      client: { auth: { set: async (args) => saved.push(args) } },
    })
    const result = await hooks.auth.checkin(async () => ({
      type: 'api',
      key: 'brz_key',
      metadata: { email: 'me@example.com', cookie: 'breeze_blue_session=old; theme=dark' },
    }))
    assert.equal(result.outcome, 'claimed')
    assert.equal(saved.length, 1)
    assert.equal(saved[0].path.id, 'breeze')
    assert.equal(saved[0].body.key, 'brz_key')
    assert.equal(saved[0].body.metadata.email, 'me@example.com')
    assert.equal(saved[0].body.metadata.cookie, 'breeze_blue_session=new; theme=dark')
  } finally {
    globalThis.fetch = original
  }
})

test('auth.checkin 没有 Cookie 时不发请求', async () => {
  const original = globalThis.fetch
  let called = false
  globalThis.fetch = async () => {
    called = true
    return jsonResponse({})
  }
  try {
    const hooks = await breezePlugin()
    const result = await hooks.auth.checkin(async () => ({
      type: 'api',
      key: 'brz_key',
      metadata: {},
    }))
    assert.equal(result.outcome, 'ineligible')
    assert.equal(called, false)
  } finally {
    globalThis.fetch = original
  }
})

test('auth.checkin 失败不抛到 Magpie 外层', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => {
    throw new Error('offline')
  }
  try {
    const hooks = await breezePlugin()
    const result = await hooks.auth.checkin(async () => ({
      type: 'api',
      key: 'brz_key',
      metadata: { cookie: 'sid=abc' },
    }))
    assert.equal(result.outcome, 'failed')
    assert.match(result.message, /offline/)
  } finally {
    globalThis.fetch = original
  }
})

test('插件 config 声明 breeze provider 和 audio 模型', async () => {
  const hooks = await breezePlugin()
  const config = { provider: {} }
  await hooks.config(config)

  const provider = config.provider.breeze
  assert.equal(provider.name, 'BreezeBlue')
  assert.equal(provider.npm, '@ai-sdk/openai-compatible')
  assert.equal(provider.api, BREEZE_BASE_URL)

  const model = provider.models['breeze-tts-2']
  assert.equal(model.name, 'Breeze TTS 2')
  assert.deepEqual(model.modalities, { input: ['text'], output: ['audio'] })
  assert.deepEqual(model.capabilities, AUDIO_CAPABILITIES)
  assert.deepEqual(model.limit, { context: 1000, output: 0 })
  assert.equal(model.tool_call, false)

  assert.equal(hooks.provider.id, 'breeze')
  assert.equal(await hooks.provider.models({ models: provider.models }), provider.models)

  const method = hooks.auth.methods[0]
  assert.equal(method.label, 'Breeze API key')
  assert.deepEqual(method.labels, {
    zh: 'Breeze API 密钥',
    'zh-TW': 'Breeze API 金鑰',
    ja: 'Breeze API キー',
    de: 'Breeze-API-Schlüssel',
  })

  const fallback = await hooks.provider.models()
  assert.deepEqual(fallback['breeze-tts-2'].capabilities, AUDIO_CAPABILITIES)
})

test('插件 config 保留用户已有设置和额外模型', async () => {
  const hooks = await breezePlugin()
  const config = { provider: { breeze: { name: 'My Breeze', models: { extra: { name: 'Extra' } } } } }
  await hooks.config(config)

  assert.equal(config.provider.breeze.name, 'My Breeze')
  assert.equal(config.provider.breeze.models.extra.name, 'Extra')
  assert.deepEqual(
    config.provider.breeze.models['breeze-tts-2'].modalities,
    { input: ['text'], output: ['audio'] },
  )
})

test('auth.loader 返回 baseURL 并注入 Breeze fetch', async () => {
  const original = globalThis.fetch
  const fake = recorder(() => audioResponse())
  globalThis.fetch = fake.fetch
  try {
    const hooks = await breezePlugin()
    const options = await hooks.auth.loader(async () => ({ type: 'api', key: 'brz_loader_key' }))

    assert.equal(options.baseURL, BREEZE_BASE_URL)
    assert.equal(typeof options.fetch, 'function')

    const response = await options.fetch('https://api.breeze.blue/v1/audio/speech', {
      method: 'POST',
      headers: { authorization: 'Bearer brz_loader_key' },
      body: JSON.stringify({ input: '晚安啦', voice: 'voc_test', response_format: 'wav' }),
    })
    assert.equal(response.status, 200)
    assert.equal(fake.calls.length, 1)
    assert.equal(
      fake.calls[0].url,
      `${BREEZE_BASE_URL}/text-to-speech/voc_test?output_format=wav_24000&delivery=sync`,
    )
    assert.equal(fake.calls[0].init.headers['xi-api-key'], 'brz_loader_key')
    assert.ok(!('authorization' in fake.calls[0].init.headers))

    const missing = await options.fetch('https://api.breeze.blue/v1/chat/completions', { method: 'POST', body: '{}' })
    assert.equal(missing.status, 404)
    assert.equal(fake.calls.length, 1)

    const noKey = await hooks.auth.loader(async () => ({ type: 'api', key: '' }))
    assert.deepEqual(noKey, {})
  } finally {
    globalThis.fetch = original
  }
})

test('auth.usage 用 Breeze 余额生成 Magpie window', async () => {
  const original = globalThis.fetch
  const fake = recorder(() => jsonResponse({ balance: 1635.6, settlement_pending: false }))
  globalThis.fetch = fake.fetch
  try {
    const hooks = await breezePlugin()
    const usage = await hooks.auth.usage(async () => ({ type: 'api', key: 'brz_usage_key' }))

    assert.deepEqual(usage, {
      plan: BALANCE_PLAN,
      windows: [
        { name: BALANCE_NAME, balance: 1635.6, unit: BALANCE_UNIT },
      ],
    })
    assert.equal(fake.calls[0].url, `${BREEZE_BASE_URL}/balance`)
    assert.equal(fake.calls[0].init.headers['xi-api-key'], 'brz_usage_key')
  } finally {
    globalThis.fetch = original
  }
})

test('auth.usage 失败不抛到 Magpie 外层', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => {
    throw new Error('offline')
  }
  try {
    const hooks = await breezePlugin()
    const usage = await hooks.auth.usage(async () => ({ type: 'api', key: 'brz_key' }))
    assert.deepEqual(usage.windows, [])
    assert.match(usage.error, /offline/)
    assert.equal(usage.plan, BALANCE_PLAN)

    const noAuth = await hooks.auth.usage(async () => {
      throw new Error('no auth')
    })
    assert.deepEqual(noAuth.windows, [])
    assert.match(noAuth.error, /no auth/)
  } finally {
    globalThis.fetch = original
  }
})

test('provider.models 用厂商列表替换配置声明', async () => {
  const original = globalThis.fetch
  const fake = recorder(() => jsonResponse([
    { model_id: 'breeze-tts-2', name: 'Breeze TTS 2' },
    { model_id: 'breeze-tts-2-multilingual', name: 'Breeze TTS 2 Multilingual' },
    { model_id: '  ', name: '空 id' },
    { name: '没有 model_id' },
  ]))
  globalThis.fetch = fake.fetch
  try {
    const hooks = await breezePlugin()
    const config = { provider: {} }
    await hooks.config(config)
    const given = config.provider.breeze.models

    const result = await hooks.provider.models(
      { models: given },
      { auth: { type: 'api', key: 'brz_models_key' } },
    )

    assert.deepEqual(Object.keys(result), ['breeze-tts-2', 'breeze-tts-2-multilingual'])
    assert.equal(result['breeze-tts-2'].name, 'Breeze TTS 2')
    assert.equal(result['breeze-tts-2-multilingual'].name, 'Breeze TTS 2 Multilingual')
    for (const [id, m] of Object.entries(result)) {
      assert.deepEqual(m.modalities, { input: ['text'], output: ['audio'] })
      assert.deepEqual(m.capabilities, AUDIO_CAPABILITIES)
      assert.deepEqual(m.limit, { context: 1000, output: 0 })
      assert.equal(m.tool_call, false)
      assert.deepEqual(m.api, { id, url: BREEZE_BASE_URL, npm: '@ai-sdk/openai-compatible' })
    }
    assert.equal(fake.calls.length, 1)
    assert.equal(fake.calls[0].url, `${BREEZE_BASE_URL}/models`)
    assert.equal(fake.calls[0].init.method, 'GET')
    assert.equal(fake.calls[0].init.headers['xi-api-key'], 'brz_models_key')
  } finally {
    globalThis.fetch = original
  }
})

test('provider.models 拿不到密钥时回退到配置声明，不发请求', async () => {
  const original = globalThis.fetch
  let called = false
  globalThis.fetch = async () => {
    called = true
    return jsonResponse([])
  }
  try {
    const hooks = await breezePlugin()
    const given = { 'breeze-tts-2': { name: 'Breeze TTS 2' } }
    const result = await hooks.provider.models({ models: given }, { auth: { type: 'api', key: '' } })
    assert.equal(result, given)
    const noAuth = await hooks.provider.models({ models: given })
    assert.equal(noAuth, given)
    assert.equal(called, false)
  } finally {
    globalThis.fetch = original
  }
})

test('provider.models 厂商列表失败时回退到配置声明', async () => {
  const original = globalThis.fetch
  const scenarios = [
    async () => { throw new Error('offline') },
    async () => jsonResponse({ error: 'nope' }, 500),
    async () => jsonResponse({ error: 'not a list' }),
    async () => jsonResponse([]),
    async () => jsonResponse([{ model_id: '', name: '无 id' }]),
  ]
  try {
    for (const scenario of scenarios) {
      globalThis.fetch = scenario
      const hooks = await breezePlugin()
      const given = { 'breeze-tts-2': { name: 'Breeze TTS 2' } }
      const result = await hooks.provider.models(
        { models: given },
        { auth: { type: 'api', key: 'brz_models_key' } },
      )
      assert.equal(result, given)
    }
  } finally {
    globalThis.fetch = original
  }
})

test('breezeModels 只保留带 model_id 的模型，空名称回退到 id', async () => {
  const original = globalThis.fetch
  const fake = recorder(() => jsonResponse([
    { model_id: '  ', name: '空 id' },
    { model_id: 'breeze-tts-2', name: '' },
    { name: '没有 model_id' },
    { model_id: 'breeze-tts-2-multilingual', name: 'Multilingual' },
  ]))
  globalThis.fetch = fake.fetch
  try {
    const models = await breezeModels('brz_key')
    assert.deepEqual(Object.keys(models), ['breeze-tts-2', 'breeze-tts-2-multilingual'])
    assert.equal(models['breeze-tts-2'].name, 'breeze-tts-2')
    assert.equal(models['breeze-tts-2-multilingual'].name, 'Multilingual')

    const missingKey = await breezeModels('')
    assert.equal(missingKey, null)
  } finally {
    globalThis.fetch = original
  }
})
