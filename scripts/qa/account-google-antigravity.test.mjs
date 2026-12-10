import test from 'node:test'
import assert from 'node:assert/strict'
import { createUsageReader } from '../../pet/usage.js'
import { buildAgyEnv, clearAntigravityQuotaCache, expandUserPath, isAntigravityProvider, resolveAgyBinary } from '../../pet/usage-antigravity.js'
import { projectUiState } from '../../pet/ui-messages.js'
import { PetController } from '../../pet/controller.js'

const now = Date.UTC(2026, 11, 10, 13, 45)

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

test('Gemini Developer API returns hidden unsupported with zero network requests (ACP + CLI fallback only)', async () => {
  let networkCalls = 0
  const services = {
    settings: { describe: () => [{ value: { providers: { google: { baseURL: 'https://generativelanguage.googleapis.com/v1beta', apiKeyEnv: 'GEMINI_API_KEY' } } } }] },
    credentials: { resolve: async () => ({ value: 'test-gemini-inference-key-fixture' }) },
  }
  const read = createUsageReader({ get: k => services[k] }, {
    fetch: () => { networkCalls++; throw Error('unexpected network') },
    now: () => now,
    environment: {},
  })
  const res = await read({ provider: 'google', model: 'gemini-4-hydrogen' }, undefined, {})
  assert.equal(res.status, 'unsupported')
  assert.equal(res.hidden, true)
  assert.equal(networkCalls, 0)
  const described = read.describe({ provider: 'google', model: 'gemini-4-hydrogen' }, {})
  assert.equal(described.adapter, null)
  assert.equal(described.autoAdapter, null)
})

test('Saving a second provider profile and accountTarget preserves existing profiles independently', async () => {
  const saved = []
  const controller = new PetController({
    config: {
      enabled: false,
      usageProfiles: {
        openai: { adapter: 'openai', projectId: 'proj_openai_existing', credentialRef: 'KUJIRA_QUERY_OPENAI_KEY' },
      },
    },
    resolvePersona: async () => ({ id: 'gemini', label: 'Gemini', builtin: true }),
    persist: async cfg => { saved.push(cfg) },
  })
  const current = controller.snapshot().config
  await controller.configure({
    usageProfiles: {
      ...current.usageProfiles,
      anthropic: { adapter: 'anthropic', workspaceId: 'wrkspc_demo', credentialRef: 'KUJIRA_QUERY_ANTHROPIC_KEY' },
    },
  })
  const latest = controller.snapshot().config.usageProfiles
  assert.deepEqual(latest.openai, { adapter: 'openai', projectId: 'proj_openai_existing', credentialRef: 'KUJIRA_QUERY_OPENAI_KEY' })
  assert.deepEqual(latest.anthropic, { adapter: 'anthropic', workspaceId: 'wrkspc_demo', credentialRef: 'KUJIRA_QUERY_ANTHROPIC_KEY' })
  assert.equal(saved.length, 1)

  await controller.configure({ accountTarget: '["anthropic","anthropic"]' })
  assert.equal(controller.snapshot().config.accountTarget, '["anthropic","anthropic"]')
  assert.deepEqual(controller.snapshot().config.usageProfiles, latest)
  assert.equal(saved.length, 2)
  assert.equal(saved[1].accountTarget, '["anthropic","anthropic"]')
  controller.dispose()
})

test('antigravity-acp resolves Host Cordis service key "antigravity" and maps missing account error to login prompt', async () => {
  const hostSnapshot = {
    status: 'ok',
    updatedAt: '2026-12-10T15:20:00Z',
    plan: 'Google AI Pro',
    groups: [{
      name: 'Gemini Models',
      models: ['gemini-4-hydrogen'],
      buckets: [
        { name: '5h', window: '5h', remainingFraction: 0.88, resetTime: '2026-12-10T20:00:00Z', disabled: false },
      ],
    }],
  }
  const read = createUsageReader({
    get: k => k === 'antigravity' ? { readQuota: async () => hostSnapshot } : undefined,
  })
  const res = await read({ provider: 'antigravity-acp', model: 'gemini-4-hydrogen' })
  assert.equal(res.kind, 'antigravity')
  assert.equal(res.status, 'ready')
  assert.deepEqual(res.lines, ['5 小时剩余 88%'])

  const signedOut = createUsageReader({
    get: k => k === 'antigravity' ? { readQuota: async () => { throw new Error('账号不存在或已删除') } } : undefined,
  })
  const missing = await signedOut({ provider: 'antigravity-acp', model: 'gemini-4-hydrogen' })
  assert.equal(missing.kind, 'antigravity')
  assert.equal(missing.status, 'unavailable')
  assert.equal(missing.linesUi[0].key, 'usage.antigravityLogin')
})

test('Antigravity standalone CLI fallback works without Host plugin, honors mode, and supports third-party ACP provider IDs', async () => {
  clearAntigravityQuotaCache()
  const cliPayload = JSON.stringify({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        plan_name: 'Google AI Pro',
        groups: [{
          group_id: 'gemini',
          display_name: 'Gemini Models',
          models: ['gemini-4-neon', 'gemini-4-hydrogen'],
          buckets: [
            { display_name: 'Weekly Limit', window: 'weekly', remaining_fraction: 0.95, reset_time: '2026-12-17T12:00:00Z' },
            { display_name: 'Five Hour Limit', window: '5h', remaining_fraction: 0.84, reset_time: '2026-12-11T04:00:00Z' },
          ],
        }],
      },
    },
  })
  const calls = []
  const runner = async req => {
    calls.push(req)
    return { exitCode: 0, stdout: cliPayload, stderr: '', spawnError: '' }
  }

  // No Host plugin installed: auto falls back to agy CLI, including for third-party provider IDs.
  const noHostReader = createUsageReader({ get: () => undefined }, { now: () => now, home: '/tmp/kujira-home', agyRunner: runner })
  assert.equal(isAntigravityProvider('antigravity-acp'), true)
  assert.equal(isAntigravityProvider('acp-antigravity'), true)
  assert.equal(isAntigravityProvider('my-agy-plugin'), true)
  assert.equal(isAntigravityProvider('google'), false)

  const res = await noHostReader({ provider: 'acp-antigravity', model: 'gemini-4-neon' }, undefined, {
    antigravity: { mode: 'auto', accountSource: 'system' },
  })
  assert.equal(res.kind, 'antigravity')
  assert.equal(res.status, 'ready')
  assert.equal(res.title, 'Antigravity (Google AI Pro) · Gemini Models')
  assert.deepEqual(res.lines, ['5 小时剩余 84%', '每周剩余 95%'])
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].args, ['usage', '--json'])

  // Cached hit avoids re-spawning; force: true bypasses cache.
  await noHostReader({ provider: 'acp-antigravity', model: 'gemini-4-neon' }, undefined, {
    antigravity: { mode: 'auto', accountSource: 'system' },
  })
  assert.equal(calls.length, 1)
  await noHostReader({ provider: 'acp-antigravity', model: 'gemini-4-neon' }, undefined, {
    antigravity: { mode: 'auto', accountSource: 'system' },
  }, { force: true })
  assert.equal(calls.length, 2)

  // host-only disables standalone CLI fallback.
  const blocked = await noHostReader({ provider: 'antigravity-acp', model: 'gemini-4-neon' }, undefined, {
    antigravity: { mode: 'host-only' },
  })
  assert.equal(blocked.status, 'unavailable')
  assert.equal(calls.length, 2)

  // standalone overrides an installed Host plugin.
  let hostCalls = 0
  const withHostReader = createUsageReader({
    get: k => k === 'antigravity' ? { readQuota: async () => { hostCalls++; return { status: 'ok', groups: [] } } } : undefined,
  }, { now: () => now, home: '/tmp/kujira-home', agyRunner: runner })
  const forced = await withHostReader({ provider: 'antigravity-acp', model: 'gemini-4-neon' }, undefined, {
    antigravity: { mode: 'standalone', accountSource: 'kujira' },
  }, { force: true })
  assert.equal(hostCalls, 0)
  assert.equal(forced.status, 'ready')
  assert.equal(calls[2].env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE, '1')
  assert.match(calls[2].env.ANTIGRAVITY_APP_DATA_DIR, /antigravity-account[\\/]\.gemini[\\/]antigravity-cli$/)

  // CLI unauthenticated error maps cleanly to login prompt.
  const unauthReader = createUsageReader({ get: () => undefined }, {
    now: () => now,
    home: '/tmp/kujira-home',
    agyRunner: async () => ({ exitCode: 1, stdout: '', stderr: "Error: not signed in; run 'agy login' to sign in", spawnError: '' }),
  })
  const unauth = await unauthReader({ provider: 'antigravity-acp', model: 'gemini-4-neon' }, undefined, {
    antigravity: { mode: 'standalone', accountSource: 'system' },
  }, { force: true })
  assert.equal(unauth.status, 'unavailable')
  assert.equal(unauth.linesUi[0].key, 'usage.antigravityLogin')
})

test('Antigravity standalone CLI handles Windows, macOS, and Linux paths and env isolation cleanly', () => {
  // macOS: ~/ expansion, Homebrew search path, POSIX env without Windows keys
  const macEnv = { HOME: '/Users/alice', PATH: '/usr/bin:/bin', DISPLAY: ':0' }
  assert.equal(expandUserPath('~/Library/Application Support/agy/bin/agy', macEnv, 'darwin'), '/Users/alice/Library/Application Support/agy/bin/agy')
  assert.equal(
    resolveAgyBinary('', macEnv, 'darwin', p => p === '/opt/homebrew/bin/agy'),
    '/opt/homebrew/bin/agy',
  )
  const macChild = buildAgyEnv({ homeDir: '~/kujira-agy', env: macEnv, platform: 'darwin' })
  assert.equal(macChild.HOME, '/Users/alice/kujira-agy')
  assert.equal(macChild.ANTIGRAVITY_GEMINI_DIR, '/Users/alice/kujira-agy/.gemini')
  assert.equal(macChild.ANTIGRAVITY_APP_DATA_DIR, '/Users/alice/kujira-agy/.gemini/antigravity-cli')
  assert.equal(macChild.AGY_CLI_FORCE_FILE_TOKEN_STORAGE, '1')
  assert.equal(macChild.USERPROFILE, undefined)
  assert.equal(macChild.DISPLAY, ':0')

  // Linux: XDG_BIN_HOME / ~/.local/bin discovery, preserves DBUS_SESSION_BUS_ADDRESS for xdg-open
  const linuxEnv = { HOME: '/home/bob', PATH: '/usr/bin', XDG_BIN_HOME: '/home/bob/bin', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' }
  assert.equal(
    resolveAgyBinary('', linuxEnv, 'linux', p => p === '/home/bob/bin/agy'),
    '/home/bob/bin/agy',
  )
  assert.equal(
    resolveAgyBinary('~/.local/bin/agy', linuxEnv, 'linux', p => p === '/home/bob/.local/bin/agy'),
    '/home/bob/.local/bin/agy',
  )
  const linuxChild = buildAgyEnv({ homeDir: '/home/bob/.dsh/antigravity-account', env: linuxEnv, platform: 'linux' })
  assert.equal(linuxChild.HOME, '/home/bob/.dsh/antigravity-account')
  assert.equal(linuxChild.DBUS_SESSION_BUS_ADDRESS, 'unix:path=/run/user/1000/bus')
  assert.equal(linuxChild.USERPROFILE, undefined)

  // Windows: case-insensitive Path, %LOCALAPPDATA% fallback, USERPROFILE/HOMEDRIVE/HOMEPATH isolation
  const winEnv = { USERPROFILE: 'C:\\Users\\alice', LOCALAPPDATA: 'C:\\Users\\alice\\AppData\\Local', Path: 'C:\\Windows\\System32' }
  assert.equal(expandUserPath('~\\custom-agy', winEnv, 'win32'), 'C:\\Users\\alice\\custom-agy')
  assert.equal(
    resolveAgyBinary('', winEnv, 'win32', p => p === 'C:\\Users\\alice\\AppData\\Local\\agy\\bin\\agy.exe'),
    'C:\\Users\\alice\\AppData\\Local\\agy\\bin\\agy.exe',
  )
  const winChild = buildAgyEnv({ homeDir: 'D:\\DSH\\antigravity-account', env: winEnv, platform: 'win32' })
  assert.equal(winChild.USERPROFILE, 'D:\\DSH\\antigravity-account')
  assert.equal(winChild.HOMEDRIVE, 'D:')
  assert.equal(winChild.HOMEPATH, '\\DSH\\antigravity-account')
  assert.equal(winChild.ANTIGRAVITY_APP_DATA_DIR, 'D:\\DSH\\antigravity-account\\.gemini\\antigravity-cli')
})
