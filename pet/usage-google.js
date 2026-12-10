/** Official Google Cloud read-only adapters for Gemini API (generativelanguage.googleapis.com).
 * Uses Cloud Monitoring v3 for official API usage metrics (output tokens & request count)
 * and optional Cloud Billing BigQuery Export for exact billed Gemini API spend.
 * No inference calls, no dashboard scraping, zero third-party dependencies.
 */
import { createHash, createSign } from 'node:crypto'

const TOKEN_URI = 'https://oauth2.googleapis.com/token'
const MONITORING_SCOPE = 'https://www.googleapis.com/auth/monitoring.read'
const BIGQUERY_SCOPE = 'https://www.googleapis.com/auth/bigquery.readonly'
const TABLE_PATTERN = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_]+){1,2}$/
const PROJECT_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/

const tokenCache = new Map()

function b64url(input) {
  return Buffer.from(input).toString('base64url')
}

function monthRange(now) {
  const end = new Date(now)
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1))
  const invoiceMonth = `${start.getUTCFullYear()}${String(start.getUTCMonth() + 1).padStart(2, '0')}`
  return {
    start,
    end,
    invoiceMonth,
    period: { kind: 'month', start: start.toISOString(), end: end.toISOString() },
  }
}

export function parseGoogleCredential(raw) {
  if (typeof raw !== 'string') throw Object.assign(new Error('credentials-required'), { status: 401 })
  const trimmed = raw.trim()
  if (!trimmed) throw Object.assign(new Error('credentials-required'), { status: 401 })
  // Reject standard Gemini inference API keys early with a clear permission error.
  if (/^AIza[0-9A-Za-z_-]{20,}$/.test(trimmed)) {
    throw Object.assign(new Error('credentials-required'), { status: 403 })
  }
  if (trimmed.startsWith('{')) {
    let parsed
    try { parsed = JSON.parse(trimmed) } catch { throw Object.assign(new Error('credentials-required'), { status: 401 }) }
    if (!parsed || typeof parsed !== 'object' || parsed.type !== 'service_account') {
      throw Object.assign(new Error('credentials-required'), { status: 403 })
    }
    const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : ''
    const privateKey = typeof parsed.private_key === 'string' ? parsed.private_key.replace(/\\n/g, '\n').trim() : ''
    const tokenUri = typeof parsed.token_uri === 'string' && parsed.token_uri.trim() ? parsed.token_uri.trim() : TOKEN_URI
    if (!clientEmail || !privateKey.includes('PRIVATE KEY') || tokenUri !== TOKEN_URI) {
      throw Object.assign(new Error('credentials-required'), { status: 403 })
    }
    return { kind: 'service-account', clientEmail, privateKey, tokenUri }
  }
  if (/[\r\n\s]/.test(trimmed)) throw Object.assign(new Error('credentials-required'), { status: 401 })
  return { kind: 'access-token', accessToken: trimmed }
}

export function createServiceAccountAssertion({ clientEmail, privateKey, tokenUri = TOKEN_URI }, scopes, nowMs) {
  const iat = Math.floor(nowMs / 1000)
  const exp = iat + 3600
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = b64url(JSON.stringify({
    iss: clientEmail,
    scope: scopes.join(' '),
    aud: tokenUri,
    iat,
    exp,
  }))
  const signingInput = `${header}.${payload}`
  let signature
  try {
    const signer = createSign('RSA-SHA256')
    signer.update(signingInput)
    signer.end()
    signature = signer.sign(privateKey).toString('base64url')
  } catch {
    throw Object.assign(new Error('credentials-required'), { status: 403 })
  }
  return `${signingInput}.${signature}`
}

async function resolveAccessToken(rawKey, scopes, request, nowMs) {
  const cred = parseGoogleCredential(rawKey)
  if (cred.kind === 'access-token') return cred.accessToken
  const cacheKey = createHash('sha256').update(`${cred.clientEmail}\0${cred.privateKey}\0${scopes.join(' ')}`).digest('hex')
  const cached = tokenCache.get(cacheKey)
  if (cached && cached.expiresAt > nowMs + 60_000) return cached.accessToken
  const assertion = createServiceAccountAssertion(cred, scopes, nowMs)
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  }).toString()
  const response = await request(TOKEN_URI, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    skipAuth: true,
  })
  if (typeof response?.access_token !== 'string' || !response.access_token) {
    throw Object.assign(new Error('credentials-required'), { status: 401 })
  }
  const expiresIn = Number.isFinite(Number(response.expires_in)) ? Number(response.expires_in) : 3600
  tokenCache.set(cacheKey, { accessToken: response.access_token, expiresAt: nowMs + expiresIn * 1000 })
  return response.access_token
}

function parsePointNumber(point) {
  const v = point?.value
  if (!v || typeof v !== 'object') return 0
  if (v.int64Value !== undefined) {
    const n = Number(v.int64Value)
    if (!Number.isFinite(n)) throw new Error('invalid-schema')
    return n
  }
  if (v.doubleValue !== undefined) {
    const n = Number(v.doubleValue)
    if (!Number.isFinite(n)) throw new Error('invalid-schema')
    return n
  }
  throw new Error('invalid-schema')
}

async function sumMonitoringMetric({ request, token, projectId, filter, start, end }) {
  let total = 0
  let pageToken = ''
  const seen = new Set()
  do {
    const u = new URL(`https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(projectId)}/timeSeries`)
    u.searchParams.set('filter', filter)
    u.searchParams.set('interval.startTime', start.toISOString())
    u.searchParams.set('interval.endTime', end.toISOString())
    u.searchParams.set('aggregation.alignmentPeriod', '86400s')
    u.searchParams.set('aggregation.perSeriesAligner', 'ALIGN_SUM')
    u.searchParams.set('aggregation.crossSeriesReducer', 'REDUCE_SUM')
    u.searchParams.set('view', 'FULL')
    if (pageToken) u.searchParams.set('pageToken', pageToken)
    const body = await request(u, { headers: { Authorization: `Bearer ${token}` }, skipAuth: true })
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid-schema')
    if (body.timeSeries !== undefined && !Array.isArray(body.timeSeries)) throw new Error('invalid-schema')
    for (const series of body.timeSeries ?? []) {
      if (series?.points !== undefined && !Array.isArray(series.points)) throw new Error('invalid-schema')
      for (const point of series.points ?? []) total += parsePointNumber(point)
    }
    const next = typeof body.nextPageToken === 'string' && body.nextPageToken ? body.nextPageToken : ''
    if (next) {
      if (seen.has(next)) throw new Error('invalid-pagination')
      seen.add(next)
    }
    pageToken = next
  } while (pageToken)
  return total
}

export function normalizeBillingTable(rawTable, projectId) {
  const trimmed = typeof rawTable === 'string' ? rawTable.trim().replace(/^`|`$/g, '') : ''
  if (!trimmed) return ''
  if (!TABLE_PATTERN.test(trimmed)) throw new Error('invalid-billing-table')
  const parts = trimmed.split('.')
  if (parts.length === 2) return `${projectId}.${trimmed}`
  if (parts.length === 3) return trimmed
  throw new Error('invalid-billing-table')
}

async function queryBigQuerySpend({ request, token, projectId, table, invoiceMonth, period }) {
  const fullTable = normalizeBillingTable(table, projectId)
  const url = `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(projectId)}/queries`
  const query = [
    'SELECT currency, SUM(CAST(cost AS NUMERIC)) + IFNULL(SUM((SELECT SUM(CAST(c.amount AS NUMERIC)) FROM UNNEST(credits) c)), 0) AS net_cost',
    `FROM \`${fullTable}\``,
    'WHERE invoice.month = @invoiceMonth',
    '  AND project.id = @projectId',
    '  AND (LOWER(service.description) LIKE \'%gemini%\' OR LOWER(service.description) LIKE \'%generativelanguage%\' OR LOWER(service.description) LIKE \'%generative language%\')',
    'GROUP BY currency',
  ].join('\n')
  const body = await request(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    skipAuth: true,
    body: JSON.stringify({
      query,
      useLegacySql: false,
      parameterMode: 'NAMED',
      queryParameters: [
        { name: 'invoiceMonth', parameterType: { type: 'STRING' }, parameterValue: { value: invoiceMonth } },
        { name: 'projectId', parameterType: { type: 'STRING' }, parameterValue: { value: projectId } },
      ],
    }),
  })
  if (!body || typeof body !== 'object' || body.jobComplete === false) throw new Error('invalid-schema')
  const rows = Array.isArray(body.rows) ? body.rows : []
  const totals = new Map()
  for (const row of rows) {
    const cells = row?.f
    if (!Array.isArray(cells) || cells.length < 2) throw new Error('invalid-schema')
    const currency = typeof cells[0]?.v === 'string' && cells[0].v.trim() ? cells[0].v.trim().toUpperCase() : 'USD'
    const value = Number(cells[1]?.v)
    if (!Number.isFinite(value)) throw new Error('invalid-schema')
    totals.set(currency, (totals.get(currency) ?? 0) + value)
  }
  if (!totals.size) return [{ kind: 'spend', value: 0, currency: 'USD', scope: 'project', period }]
  return [...totals].map(([currency, value]) => ({ kind: 'spend', value, currency, scope: 'project', period }))
}

async function partial(tasks) {
  const metrics = []
  const issues = []
  for (const result of await Promise.allSettled(tasks.map(task => task()))) {
    if (result.status === 'fulfilled') metrics.push(...result.value)
    else {
      if (['AbortError', 'TimeoutError'].includes(result.reason?.name)) throw result.reason
      issues.push(result.reason?.status === 401 || result.reason?.status === 403 ? 'permission-needed' : 'error')
    }
  }
  if (!metrics.length && issues.length) {
    const error = new Error('query-failed')
    if (issues.every(x => x === 'permission-needed')) error.status = 403
    throw error
  }
  return { metrics, issues }
}

export const googleAdapters = {
  google: {
    label: 'Google Gemini',
    origins: ['https://generativelanguage.googleapis.com'],
    queryOrigins: [
      'https://oauth2.googleapis.com',
      'https://monitoring.googleapis.com',
      'https://bigquery.googleapis.com',
    ],
    auth: 'admin',
    requiredFields: ['projectId'],
    optionalFields: ['billingExportTable'],
    capabilities: ['spend', 'tokens'],
    docsUrl: 'https://ai.google.dev/gemini-api/docs/billing',
    async read({ request, profile, now, resolveCredential }) {
      const projectId = typeof profile.projectId === 'string' ? profile.projectId.trim() : ''
      if (!projectId || !PROJECT_PATTERN.test(projectId)) throw Object.assign(new Error('invalid-project'), { status: 400 })
      const rawKey = await resolveCredential(profile.credentialRef)
      if (!rawKey) throw Object.assign(new Error('credentials-required'), { status: 401 })
      const billingTable = typeof profile.billingExportTable === 'string' ? profile.billingExportTable.trim() : ''
      if (billingTable) normalizeBillingTable(billingTable, projectId)
      const scopes = billingTable ? [MONITORING_SCOPE, BIGQUERY_SCOPE] : [MONITORING_SCOPE]
      const token = await resolveAccessToken(rawKey, scopes, request, now)
      const { start, end, invoiceMonth, period } = monthRange(now)
      const tasks = []
      if (billingTable) {
        tasks.push(() => queryBigQuerySpend({ request, token, projectId, table: billingTable, invoiceMonth, period }))
      }
      tasks.push(async () => {
        const outputTokens = await sumMonitoringMetric({
          request,
          token,
          projectId,
          filter: 'metric.type="generativelanguage.googleapis.com/generate_content_usage_output_token_count"',
          start,
          end,
        })
        return [{ kind: 'tokens', category: 'output', value: outputTokens, scope: 'project', period }]
      })
      tasks.push(async () => {
        const requests = await sumMonitoringMetric({
          request,
          token,
          projectId,
          filter: 'metric.type="serviceruntime.googleapis.com/api/request_count" AND resource.type="consumed_api" AND resource.labels.service="generativelanguage.googleapis.com"',
          start,
          end,
        })
        return [{ kind: 'requests', value: requests, scope: 'project', period }]
      })
      return partial(tasks)
    },
  },
}

export function clearGoogleTokenCache() {
  tokenCache.clear()
}
