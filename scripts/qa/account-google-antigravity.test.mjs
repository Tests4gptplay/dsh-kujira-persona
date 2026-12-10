import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { createUsageReader } from '../../pet/usage.js'
import { clearGoogleTokenCache } from '../../pet/usage-google.js'
import { projectUiState } from '../../pet/ui-messages.js'
import { PetController } from '../../pet/controller.js'

const now = Date.UTC(2026, 11, 10, 13, 45)
const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
})
const serviceAccountJson = JSON.stringify({
  type: 'service_account',
  project_id: 'demo-gemini-proj',
  client_email: 'kujira-reader@demo-gemini-proj.iam.gserviceaccount.com',
  private_key: privateKey,
  token_uri: 'https://oauth2.googleapis.com/token',
})

function googleReader(fetch, refs = {}) {
  const services = {
    settings: { describe: () => [{ value: { providers: { google: { baseURL: 'https://generativelanguage.googleapis.com/v1beta', apiKeyEnv: 'GEMINI_API_KEY' } } } }] },
    credentials: { resolve: async ref => ({ value: refs[ref] }) },
  }
  return createUsageReader({ get: k => services[k] }, { fetch, now: () => now, environment: {} })
}

test('Antigravity (ACP) matches model quota group, orders 5h before weekly, and surfaces reset times', async () => {
  const calls = []
  const snapshot = {
    status: 'ok',
    updatedAt: '2026-12-10T13:45:00Z',
    plan: 'Pro',
    groups: [
      {
        name: 'Gemini Models',
        description: 'Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen',
        buckets: [
          { name: 'Weekly Limit Remaining', window: 'weekly', remainingFraction: 0.9893, remainingPct: 98.93, resetTime: '2026-12-17T12:33:27Z', disabled: false },
          { name: 'Five Hour Limit Remaining', window: '5h', remainingFraction: 0.9782, remainingPct: 97.82, resetTime: '2026-12-10T17:33:27Z', disabled: false },
        ],
      },
      {
        name: 'Claude and GPT models',
        description: 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5',
        buckets: [
          { name: 'Weekly Limit Remaining', window: 'weekly', remainingFraction: 1, remainingPct: 100, disabled: false },
          { name: 'Five Hour Limit Remaining', window: '5h', remainingFraction: 0.85, remainingPct: 85, disabled: false },
        ],
      },
    ],
  }
  const read = createUsageReader({
    get: k => k === 'remote.antigravity' ? { readQuota: async req => { calls.push(req); return snapshot } } : undefined,
  }, { now: () => now })

  const gemini = await read({ provider: 'antigravity-acp', model: 'gemini-4-neon' }, undefined, {}, { force: true })
  assert.equal(gemini.kind, 'antigravity')
  assert.equal(gemini.status, 'ready')
  assert.equal(gemini.title, 'Antigravity (Pro) · Gemini Models')
  assert.deepEqual(gemini.lines, ['5 小时剩余 97.8%', '每周剩余 98.9%'])
  assert.equal(gemini.windows.length, 2)
  assert.equal(gemini.windows[0].resetAt, Date.parse('2026-12-10T17:33:27Z'))
  assert.equal(calls[0].force, true)
  assert.equal(calls[0].model, 'gemini-4-neon')

  const en = projectUiState({ usage: gemini }, 'en').usage
  assert.deepEqual(en.lines, ['5h: 97.8% remaining', 'Weekly: 98.9% remaining'])

  const claude = await read({ provider: 'antigravity-acp', model: 'claude-opus-5-5' })
  assert.equal(claude.title, 'Antigravity (Pro) · Claude and GPT models')
  assert.deepEqual(claude.lines, ['5 小时剩余 85%', '每周剩余 100%'])

  const gpt = await read({ provider: 'antigravity-acp', model: 'gpt-5.4' })
  assert.equal(gpt.title, 'Antigravity (Pro) · Claude and GPT models')
  assert.deepEqual(gpt.lines, ['5 小时剩余 85%', '每周剩余 100%'])

  const o3 = await read({ provider: 'antigravity-acp', model: 'o3' })
  assert.equal(o3.title, 'Antigravity (Pro) · Claude and GPT models')
  assert.deepEqual(o3.lines, ['5 小时剩余 85%', '每周剩余 100%'])

  const disabledReader = createUsageReader({
    get: k => k === 'remote.antigravity' ? {
      readQuota: async () => ({
        status: 'ok',
        updatedAt: '2026-12-10T13:45:00Z',
        groups: [{ name: 'Claude and GPT models', buckets: [{ name: '5h', window: '5h', disabled: true }] }],
      }),
    } : undefined,
  })
  const disabled = await disabledReader({ provider: 'antigravity-acp', model: 'claude-sonnet-5-5' })
  assert.equal(disabled.status, 'unavailable')
  assert.equal(disabled.title, 'Antigravity · Claude and GPT models')
  assert.match(disabled.lines[0], /已停用/)
})

test('Antigravity (ACP) handles missing service and CLI error states cleanly', async () => {
  const noPlugin = createUsageReader({ get: () => undefined })
  const missing = await noPlugin({ provider: 'antigravity-acp', model: 'gemini-4-neon' })
  assert.equal(missing.status, 'unavailable')
  assert.match(missing.lines[0], /Antigravity/)

  for (const [code, pattern] of [
    ['cli-missing', /agy CLI/],
    ['token-missing', /尚未登录|登录/],
    ['verification-required', /验证/],
  ]) {
    const reader = createUsageReader({
      get: k => k === 'remote.antigravity' ? { readQuota: async () => ({ status: 'error', updatedAt: '2026-12-10T13:45:00Z', groups: [], error: { code, message: 'err' } }) } : undefined,
    })
    const res = await reader({ provider: 'antigravity-acp', model: 'gemini-4-neon' })
    assert.equal(res.status, 'unavailable')
    assert.match(res.lines[0], pattern)
  }
})

test('Google Gemini rejects inference API key locally and requires project + read-only credential', async () => {
  let networkCalls = 0
  const read = googleReader(() => { networkCalls++; throw Error('unexpected network') }, {
    BAD_KEY: 'AIzaSyDummyInferenceKey1234567890abcdef',
  })
  const missing = await read({ provider: 'google', model: 'gemini-4-argon' }, undefined, {})
  assert.equal(missing.status, 'configuration-needed')
  assert.match(missing.lines[0], /Google Gemini/)

  const badKey = await read({ provider: 'google', model: 'gemini-4-argon' }, undefined, {
    usageProfiles: { google: { adapter: 'google', projectId: 'demo-gemini-proj', credentialRef: 'BAD_KEY' } },
  })
  assert.equal(badKey.status, 'permission-needed')
  assert.match(badKey.lines[0], /推理 API Key/)
  assert.equal(networkCalls, 0)
})

test('Google Gemini exchanges service account JWT and reads Cloud Monitoring + BigQuery spend', async () => {
  clearGoogleTokenCache()
  const requests = []
  const read = googleReader(async (url, options) => {
    requests.push({ url: url.toString(), options })
    if (url.origin === 'https://oauth2.googleapis.com') {
      assert.equal(options.method, 'POST')
      assert.equal(options.headers.Authorization, undefined)
      assert.match(options.body, /grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer/)
      return Response.json({ access_token: 'ya29.synthetic-access-token', expires_in: 3600 })
    }
    if (url.origin === 'https://monitoring.googleapis.com') {
      assert.equal(options.headers.Authorization, 'Bearer ya29.synthetic-access-token')
      const filter = url.searchParams.get('filter')
      if (filter.includes('generate_content_usage_output_token_count')) {
        return Response.json({ timeSeries: [{ points: [{ value: { int64Value: '12500' } }, { value: { int64Value: '2500' } }] }] })
      }
      if (filter.includes('serviceruntime.googleapis.com/api/request_count')) {
        return Response.json({ timeSeries: [{ points: [{ value: { int64Value: '42' } }] }] })
      }
      throw new Error('unexpected filter: ' + filter)
    }
    if (url.origin === 'https://bigquery.googleapis.com') {
      assert.equal(options.headers.Authorization, 'Bearer ya29.synthetic-access-token')
      const body = JSON.parse(options.body)
      assert.equal(body.useLegacySql, false)
      assert.match(body.query, /FROM `demo-gemini-proj\.billing_ds\.gcp_billing_export_v1_ABCDEF`/)
      assert.equal(body.queryParameters.find(p => p.name === 'invoiceMonth').parameterValue.value, '202612')
      return Response.json({ jobComplete: true, rows: [{ f: [{ v: 'USD' }, { v: '4.75' }] }] })
    }
    throw new Error('unexpected origin: ' + url.origin)
  }, { GCP_SA: serviceAccountJson })

  const result = await read({ provider: 'google', model: 'gemini-4-argon' }, undefined, {
    usageProfiles: {
      google: {
        adapter: 'google',
        projectId: 'demo-gemini-proj',
        billingExportTable: 'billing_ds.gcp_billing_export_v1_ABCDEF',
        credentialRef: 'GCP_SA',
      },
    },
  })
  assert.equal(result.status, 'ready')
  assert.equal(result.title, 'Google Gemini')
  assert.deepEqual(result.metrics.map(m => [m.kind, m.value]), [['spend', 4.75], ['tokens', 15000], ['requests', 42]])
  assert.equal(result.lines.length, 2)
  assert.match(result.lines[0], /4\.75 USD/)
  assert.match(result.lines[1], /15,000 tokens/)
  assert.match(result.details.join('\n'), /请求 42 次/)
  assert.match(result.details.join('\n'), /统计月份：2026-12（UTC）/)

  const en = projectUiState({ usage: result }, 'en').usage
  assert.match(en.lines[0], /Actual spend 4\.75 USD/)
  assert.match(en.lines[1], /Output usage 15,000 tokens/)
  assert.match(en.details.join('\n'), /Requests 42/)
  assert.match(en.details.join('\n'), /Reporting month: 2026-12 \(UTC\)/)
})

test('Google Gemini works with Cloud Monitoring alone and rejects unsafe BigQuery table names', async () => {
  clearGoogleTokenCache()
  let bqCalls = 0
  const read = googleReader(async (url, options) => {
    if (url.origin === 'https://bigquery.googleapis.com') { bqCalls++; throw Error('unexpected bq') }
    if (url.origin === 'https://monitoring.googleapis.com') {
      assert.equal(options.headers.Authorization, 'Bearer ya29.direct-token')
      const filter = url.searchParams.get('filter')
      return Response.json({
        timeSeries: [{ points: [{ value: { int64Value: filter.includes('output_token_count') ? '800' : '9' } }] }],
      })
    }
    throw new Error('unexpected url: ' + url)
  }, { GCP_TOKEN: 'ya29.direct-token' })

  const monOnly = await read({ provider: 'google', model: 'gemini-3.5-flash' }, undefined, {
    usageProfiles: { google: { adapter: 'google', projectId: 'demo-gemini-proj', credentialRef: 'GCP_TOKEN' } },
  })
  assert.equal(monOnly.status, 'ready')
  assert.equal(bqCalls, 0)
  assert.deepEqual(monOnly.metrics.map(m => [m.kind, m.value]), [['tokens', 800], ['requests', 9]])

  const injected = await read({ provider: 'google', model: 'gemini-3.5-flash' }, undefined, {
    usageProfiles: {
      google: {
        adapter: 'google',
        projectId: 'demo-gemini-proj',
        billingExportTable: 'ds.tbl; DROP TABLE x',
        credentialRef: 'GCP_TOKEN',
      },
    },
  })
  assert.equal(injected.status, 'configuration-needed')
  assert.equal(bqCalls, 0)
})

test('PetController reflects Antigravity quota directly on pet state when selecting antigravity-acp model', async () => {
  const read = createUsageReader({
    get: k => k === 'remote.antigravity' ? {
      readQuota: async () => ({
        status: 'ok',
        updatedAt: '2026-12-10T13:45:00Z',
        groups: [{
          name: 'Gemini Models',
          models: ['gemini-4-neon'],
          buckets: [{ name: '5h', window: '5h', remainingFraction: 0.91, resetTime: '2026-12-10T18:00:00Z', disabled: false }],
        }],
      }),
    } : undefined,
  })
  const controller = new PetController({
    config: { enabled: true, showUsage: true },
    queryUsage: read,
    resolvePersona: async () => ({ id: 'gemini', label: 'Gemini', builtin: true }),
  })
  await controller.select({ provider: 'antigravity-acp', model: 'gemini-4-neon', sessionId: 's1' })
  await controller.pending
  const snap = controller.snapshot()
  assert.equal(snap.route.name, 'Gemini')
  assert.equal(snap.usage.kind, 'antigravity')
  assert.equal(snap.usage.status, 'ready')
  assert.deepEqual(snap.usage.lines, ['5 小时剩余 91%'])
  controller.dispose()
})
