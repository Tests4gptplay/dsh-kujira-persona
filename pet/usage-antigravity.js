/** Standalone Antigravity (agy CLI) quota fallback for Kujira.
 *
 * Used automatically when no Host plugin exposes `antigravity.readQuota`
 * (for example, when using an alternative ACP plugin), or when the user
 * explicitly selects standalone mode in Kujira Settings.
 *
 * Cross-platform support: Windows, macOS, and Linux (handles `~/` expansion,
 * OS-specific search paths such as Homebrew / `~/.local/bin` / `%LOCALAPPDATA%`,
 * case-insensitive Windows `Path`, `.cmd`/`.bat` launchers, and isolated HOME
 * env vars without breaking Linux/macOS desktop browser launch).
 *
 * Open-source attribution:
 * - Compatible with the `antigravity.readQuota` Host service contract and
 *   references the official `agy usage --json` + isolated HOME environment
 *   variable approach (`ANTIGRAVITY_GEMINI_DIR`, `ANTIGRAVITY_APP_DATA_DIR`,
 *   `AGY_CLI_FORCE_FILE_TOKEN_STORAGE`) documented/used by
 *   `AlaIchhe/dsh-antigravity-acp` (`dsh-bundle-antigravity-acp`, MIT License,
 *   Copyright (c) 2026 dsh-bundle-antigravity-acp contributors).
 * - Implemented independently here using Node.js built-ins only.
 */
import { execFile } from 'node:child_process'
import { accessSync, constants as fsConstants, existsSync, readdirSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'

export const ANTIGRAVITY_DEFAULTS = Object.freeze({
  mode: 'auto',
  accountSource: 'auto',
  cliPath: '',
  homeDir: '',
})

const VALID_MODES = new Set(['auto', 'standalone', 'host-only'])
const VALID_SOURCES = new Set(['auto', 'system', 'kujira', 'custom'])
const QUOTA_CACHE_MS = 120_000
const CLI_TIMEOUT_MS = 45_000
const STATUS_TIMEOUT_MS = 15_000
const PROVIDER_RE = /(?:^|[-_/:])(?:antigravity|agy)(?:$|[-_/:])/i

const quotaCache = new Map()

function pathFor(platform = process.platform) {
  return platform === 'win32' ? win32 : posix
}

function delimiterFor(platform = process.platform) {
  return platform === 'win32' ? ';' : ':'
}

function cleanPathString(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 512 || /[\x00-\x1f]/.test(trimmed)) return ''
  return trimmed
}

function readEnvCaseInsensitive(env, key, platform = process.platform) {
  if (!env || typeof env !== 'object') return ''
  if (typeof env[key] === 'string' && env[key]) return env[key]
  if (platform === 'win32') {
    const lower = key.toLowerCase()
    for (const [k, v] of Object.entries(env)) {
      if (k.toLowerCase() === lower && typeof v === 'string' && v) return v
    }
  }
  return ''
}

export function expandUserPath(rawPath, env = process.env, platform = process.platform) {
  const clean = cleanPathString(rawPath)
  if (!clean) return ''
  const p = pathFor(platform)
  if (clean === '~' || clean.startsWith('~/') || (platform === 'win32' && clean.startsWith('~\\'))) {
    const baseHome = platform === 'win32'
      ? (readEnvCaseInsensitive(env, 'USERPROFILE', platform) || readEnvCaseInsensitive(env, 'HOME', platform) || homedir())
      : (readEnvCaseInsensitive(env, 'HOME', platform) || homedir())
    if (!baseHome) return clean
    const rest = clean.slice(1).replace(/^[/\\]+/, '')
    return rest ? p.join(baseHome, rest) : baseHome
  }
  return p.normalize(clean)
}

export function antigravitySettings(input = {}) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  return {
    mode: VALID_MODES.has(src.mode) ? src.mode : ANTIGRAVITY_DEFAULTS.mode,
    accountSource: VALID_SOURCES.has(src.accountSource) ? src.accountSource : ANTIGRAVITY_DEFAULTS.accountSource,
    cliPath: cleanPathString(src.cliPath),
    homeDir: cleanPathString(src.homeDir),
  }
}

export function isAntigravityProvider(provider) {
  return typeof provider === 'string' && PROVIDER_RE.test(provider.trim())
}

export function kujiraAntigravityHome(kujiraHome, platform = process.platform) {
  const clean = cleanPathString(kujiraHome)
  return clean ? pathFor(platform).join(clean, 'antigravity-account') : ''
}

function defaultIsRunnableFile(filePath, platform) {
  if (!filePath) return false
  try {
    const st = statSync(filePath)
    if (!st.isFile()) return false
    if (platform !== 'win32') accessSync(filePath, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

export function resolveAgyBinary(
  customPath = '',
  env = process.env,
  platform = process.platform,
  isRunnable = defaultIsRunnableFile,
) {
  const p = pathFor(platform)
  const explicit = expandUserPath(customPath, env, platform)
  if (explicit) {
    return isRunnable(explicit, platform) ? explicit : ''
  }
  const names = platform === 'win32' ? ['agy.exe', 'agy.cmd', 'agy.bat', 'agy'] : ['agy']
  const pathEnv = readEnvCaseInsensitive(env, 'PATH', platform)
  for (const dir of pathEnv.split(delimiterFor(platform)).filter(Boolean)) {
    const trimmedDir = dir.trim().replace(/^"(.*)"$/, '$1')
    if (!trimmedDir) continue
    for (const name of names) {
      const candidate = p.join(trimmedDir, name)
      if (isRunnable(candidate, platform)) return candidate
    }
  }
  const home = platform === 'win32'
    ? (readEnvCaseInsensitive(env, 'USERPROFILE', platform) || readEnvCaseInsensitive(env, 'HOME', platform) || homedir())
    : (readEnvCaseInsensitive(env, 'HOME', platform) || homedir())
  const xdgBin = readEnvCaseInsensitive(env, 'XDG_BIN_HOME', platform)
  const localAppData = readEnvCaseInsensitive(env, 'LOCALAPPDATA', platform)
  const extra = platform === 'win32'
    ? [
        localAppData ? p.join(localAppData, 'agy', 'bin', 'agy.exe') : '',
        home ? p.join(home, 'AppData', 'Local', 'agy', 'bin', 'agy.exe') : '',
        home ? p.join(home, '.agy', 'bin', 'agy.exe') : '',
        home ? p.join(home, '.local', 'bin', 'agy.exe') : '',
      ]
    : platform === 'darwin'
      ? [
          home ? p.join(home, '.local', 'bin', 'agy') : '',
          home ? p.join(home, '.agy', 'bin', 'agy') : '',
          home ? p.join(home, 'Library', 'Application Support', 'agy', 'bin', 'agy') : '',
          '/opt/homebrew/bin/agy',
          '/usr/local/bin/agy',
          '/usr/bin/agy',
        ]
      : [
          xdgBin ? p.join(xdgBin, 'agy') : '',
          home ? p.join(home, '.local', 'bin', 'agy') : '',
          home ? p.join(home, '.agy', 'bin', 'agy') : '',
          '/usr/local/bin/agy',
          '/usr/bin/agy',
          '/snap/bin/agy',
        ]
  for (const candidate of extra) {
    if (candidate && isRunnable(candidate, platform)) return candidate
  }
  return ''
}

export function buildAgyEnv({ homeDir = '', env = process.env, platform = process.platform } = {}) {
  const p = pathFor(platform)
  const out = {
    ...env,
    AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
    ANTIGRAVITY_DISABLE_EMBEDDED_RIPGREP: 'true',
  }
  const expandedHome = expandUserPath(homeDir, env, platform)
  if (expandedHome) {
    const geminiDir = p.join(expandedHome, '.gemini')
    out.HOME = expandedHome
    out.ANTIGRAVITY_GEMINI_DIR = geminiDir
    out.ANTIGRAVITY_APP_DATA_DIR = p.join(geminiDir, 'antigravity-cli')
    out.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'
    if (platform === 'win32') {
      out.USERPROFILE = expandedHome
      const parsed = win32.parse(expandedHome)
      const driveMatch = /^([A-Za-z]:)/.exec(parsed.root)
      if (driveMatch) {
        out.HOMEDRIVE = driveMatch[1]
        out.HOMEPATH = expandedHome.slice(driveMatch[1].length) || '\\'
      }
    }
  }
  return out
}

export function hasIsolatedAgyAccount(homeDir, platform = process.platform) {
  const cleanHome = cleanPathString(homeDir)
  if (!cleanHome) return false
  const appDataDir = pathFor(platform).join(cleanHome, '.gemini', 'antigravity-cli')
  try {
    if (!existsSync(appDataDir)) return false
    const entries = readdirSync(appDataDir)
    return entries.length > 0
  } catch {
    return false
  }
}

export function resolveEffectiveHomeDir({ config, kujiraHome, env = process.env, platform = process.platform } = {}) {
  const ag = antigravitySettings(config)
  const kujiraDir = kujiraAntigravityHome(kujiraHome, platform)
  if (ag.accountSource === 'system') return { source: 'system', homeDir: '' }
  if (ag.accountSource === 'kujira') return { source: 'kujira', homeDir: kujiraDir }
  if (ag.accountSource === 'custom') return { source: 'custom', homeDir: expandUserPath(ag.homeDir, env, platform) }
  if (kujiraDir && hasIsolatedAgyAccount(kujiraDir, platform)) {
    return { source: 'kujira', homeDir: kujiraDir }
  }
  return { source: 'system', homeDir: '' }
}

function firstNonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function normalizeStringList(value) {
  if (!Array.isArray(value)) return undefined
  const out = []
  const seen = new Set()
  for (const item of value) {
    const s = firstNonEmptyString(item)
    if (s && !seen.has(s)) {
      seen.add(s)
      out.push(s)
    }
  }
  return out.length ? out : undefined
}

export function parseAgyUsageOutput(rawText, updatedAt = new Date().toISOString()) {
  if (typeof rawText !== 'string' || !rawText.trim()) return null
  let parsed
  try {
    parsed = JSON.parse(rawText)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const command = parsed.command && typeof parsed.command === 'object' ? parsed.command : null
  const data = command?.data && typeof command.data === 'object' ? command.data : null
  if (parsed.status !== 'SUCCESS' || command?.name !== 'usage' || !data) return null

  const plan = firstNonEmptyString(data.plan_name)
  const rawGroups = Array.isArray(data.groups) ? data.groups : []
  const groups = rawGroups.map(rawGroup => {
    const g = rawGroup && typeof rawGroup === 'object' ? rawGroup : {}
    const rawBuckets = Array.isArray(g.buckets) ? g.buckets : []
    const buckets = rawBuckets.map(rawBucket => {
      const b = rawBucket && typeof rawBucket === 'object' ? rawBucket : {}
      const fraction = typeof b.remaining_fraction === 'number' && Number.isFinite(b.remaining_fraction) && b.remaining_fraction >= 0 && b.remaining_fraction <= 1
        ? b.remaining_fraction
        : undefined
      const pct = fraction !== undefined ? Math.round(fraction * 10000) / 100 : undefined
      const desc = firstNonEmptyString(b.description)
      const win = firstNonEmptyString(b.window)
      const reset = firstNonEmptyString(b.reset_time)
      return {
        name: firstNonEmptyString(b.display_name) ?? firstNonEmptyString(b.name) ?? '额度',
        ...(desc ? { description: desc } : {}),
        ...(win ? { window: win } : {}),
        ...(fraction !== undefined ? { remainingFraction: fraction } : {}),
        ...(pct !== undefined ? { remainingPct: pct } : {}),
        ...(reset ? { resetTime: reset } : {}),
        disabled: b.disabled === true,
      }
    })
    const id = firstNonEmptyString(g.group_id) ?? firstNonEmptyString(g.id)
    const desc = firstNonEmptyString(g.description)
    const models = normalizeStringList(g.models) ?? normalizeStringList(g.model_ids)
    return {
      ...(id ? { id } : {}),
      name: firstNonEmptyString(g.display_name) ?? firstNonEmptyString(g.name) ?? '额度',
      ...(desc ? { description: desc } : {}),
      ...(models ? { models } : {}),
      buckets,
    }
  })

  return {
    status: 'ok',
    updatedAt,
    ...(plan ? { plan } : {}),
    groups,
  }
}

export function classifyAgyCliError(text = '') {
  const combined = String(text ?? '')
  if (/not signed in|not logged (?:in|into)|please sign in|authentication required|run ['"]?agy login['"]?/i.test(combined)) {
    return 'token-missing'
  }
  if (/VALIDATION_REQUIRED|verify your account|verification required/i.test(combined)) {
    return 'verification-required'
  }
  if (/#3501\b|do not have a valid license of this product/i.test(combined)) {
    return 'license-refused'
  }
  if (/account has been disabled|disabled for (?:a )?violation/i.test(combined)) {
    return 'account-disabled'
  }
  return 'request-failed'
}

export function runAgyCommand({ cliPath, args, env, timeoutMs = CLI_TIMEOUT_MS, signal, platform = process.platform } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }))
      return
    }
    const useWinCmd = platform === 'win32' && /\.(?:cmd|bat)$/i.test(cliPath)
    const child = execFile(cliPath, args, {
      env,
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
      ...(useWinCmd ? { shell: true } : {}),
    }, (error, stdout, stderr) => {
      cleanup()
      if (signal?.aborted) {
        reject(signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }))
        return
      }
      if (error && error.code === 'ENOENT') {
        resolve({ exitCode: null, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), spawnError: 'ENOENT' })
        return
      }
      const exitCode = typeof error?.code === 'number' ? error.code : (error ? 1 : 0)
      resolve({ exitCode, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), spawnError: '' })
    })
    const onAbort = () => {
      try { child.kill() } catch {}
    }
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort)
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
  })
}

export async function readAntigravityCliQuota({
  config,
  kujiraHome,
  force = false,
  signal,
  now = Date.now,
  env = process.env,
  platform = process.platform,
  runner = runAgyCommand,
} = {}) {
  const p = pathFor(platform)
  const ag = antigravitySettings(config)
  const updatedAt = new Date(now()).toISOString()
  const cliPath = runner === runAgyCommand
    ? resolveAgyBinary(ag.cliPath, env, platform)
    : (expandUserPath(ag.cliPath, env, platform) || 'agy')
  if (!cliPath) {
    return {
      status: 'error',
      updatedAt,
      groups: [],
      error: { code: 'cli-missing', message: 'agy CLI not found' },
    }
  }
  const effective = resolveEffectiveHomeDir({ config: ag, kujiraHome, env, platform })
  if (effective.source === 'custom' && (!effective.homeDir || !p.isAbsolute(effective.homeDir))) {
    return {
      status: 'error',
      updatedAt,
      groups: [],
      error: { code: 'token-missing', message: 'Custom account directory is not configured' },
    }
  }
  const cacheKey = `${cliPath}\0${effective.source}\0${effective.homeDir}`
  const currentMs = now()
  const cached = quotaCache.get(cacheKey)
  if (!force && cached && currentMs - cached.at < QUOTA_CACHE_MS && cached.snapshot?.status === 'ok') {
    return cached.snapshot
  }

  const childEnv = buildAgyEnv({ homeDir: effective.homeDir, env, platform })
  const res = await runner({
    cliPath,
    args: ['usage', '--json'],
    env: childEnv,
    timeoutMs: CLI_TIMEOUT_MS,
    signal,
    platform,
  })
  signal?.throwIfAborted()

  if (res.spawnError === 'ENOENT') {
    return {
      status: 'error',
      updatedAt,
      groups: [],
      error: { code: 'cli-missing', message: 'agy CLI not found' },
    }
  }
  const parsed = parseAgyUsageOutput(res.stdout, new Date(now()).toISOString())
  if (parsed) {
    quotaCache.set(cacheKey, { at: now(), snapshot: parsed })
    return parsed
  }
  const combined = `${res.stderr ?? ''}\n${res.stdout ?? ''}`.trim()
  const code = classifyAgyCliError(combined)
  return {
    status: 'error',
    updatedAt: new Date(now()).toISOString(),
    groups: [],
    error: { code, message: combined.slice(0, 300) || `exit ${res.exitCode ?? 'unknown'}` },
  }
}

function parseLoginStatusLabel(stdout = '') {
  const line = String(stdout).split(/\r?\n/).map(s => s.trim()).find(Boolean) ?? ''
  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(line)?.[0]
  return email || (line.length <= 80 ? line : '')
}

export async function inspectAntigravityStatus({
  hostPluginAvailable = false,
  config,
  kujiraHome,
  env = process.env,
  platform = process.platform,
  runner = runAgyCommand,
} = {}) {
  const ag = antigravitySettings(config)
  const kujiraDir = kujiraAntigravityHome(kujiraHome, platform)
  const cliPath = runner === runAgyCommand
    ? resolveAgyBinary(ag.cliPath, env, platform)
    : (expandUserPath(ag.cliPath, env, platform) || 'agy')
  const result = {
    hostPluginAvailable: !!hostPluginAvailable,
    cliAvailable: !!cliPath,
    cliPath,
    kujiraAccountDir: kujiraDir,
    kujiraAccountSignedIn: false,
    kujiraAccountLabel: '',
    systemAccountSignedIn: false,
    systemAccountLabel: '',
  }
  if (!cliPath) return result

  const checkOne = async homeDir => {
    try {
      const r = await runner({
        cliPath,
        args: ['login', '--status'],
        env: buildAgyEnv({ homeDir, env, platform }),
        timeoutMs: STATUS_TIMEOUT_MS,
        platform,
      })
      if (r.exitCode === 0) return { signedIn: true, label: parseLoginStatusLabel(r.stdout) }
      return { signedIn: false, label: '' }
    } catch {
      return { signedIn: false, label: '' }
    }
  }

  const tasks = [checkOne('')]
  const shouldCheckKujira = !!kujiraDir && (runner !== runAgyCommand || hasIsolatedAgyAccount(kujiraDir, platform))
  if (shouldCheckKujira) tasks.push(checkOne(kujiraDir))
  const [sys, kujira] = await Promise.all(tasks)
  result.systemAccountSignedIn = !!sys?.signedIn
  result.systemAccountLabel = sys?.label ?? ''
  if (kujira) {
    result.kujiraAccountSignedIn = !!kujira.signedIn
    result.kujiraAccountLabel = kujira.label ?? ''
  }
  return result
}

export async function logoutKujiraAntigravity({
  config,
  kujiraHome,
  env = process.env,
  platform = process.platform,
  runner = runAgyCommand,
} = {}) {
  const ag = antigravitySettings(config)
  const kujiraDir = kujiraAntigravityHome(kujiraHome, platform)
  const cliPath = runner === runAgyCommand
    ? resolveAgyBinary(ag.cliPath, env, platform)
    : (expandUserPath(ag.cliPath, env, platform) || 'agy')
  if (cliPath && kujiraDir) {
    try {
      await runner({
        cliPath,
        args: ['logout'],
        env: buildAgyEnv({ homeDir: kujiraDir, env, platform }),
        timeoutMs: STATUS_TIMEOUT_MS,
        platform,
      })
    } catch {}
  }
  if (kujiraDir) {
    try { await rm(kujiraDir, { recursive: true, force: true }) } catch {}
  }
  clearAntigravityQuotaCache()
  return { ok: true }
}

export function clearAntigravityQuotaCache() {
  quotaCache.clear()
}
