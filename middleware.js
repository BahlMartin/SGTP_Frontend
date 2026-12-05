export const config = {
  matcher: ['/api', '/api/:path*']
}

const IP_CHAR_REGEX = /^[0-9a-fA-F:.]{2,45}$/

function isValidIpv4(value) {
  const parts = value.split('.')
  if (parts.length !== 4) return false
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false
    const num = Number(part)
    return num >= 0 && num <= 255
  })
}

function isValidIpv6(value) {
  if (!value.includes(':') || value.includes(':::')) return false
  const doubleColonCount = (value.match(/::/g) || []).length
  if (doubleColonCount > 1) return false
  if (value.startsWith(':') && !value.startsWith('::')) return false
  if (value.endsWith(':') && !value.endsWith('::')) return false

  const [head, tail] = value.split('::')
  const headParts = head ? head.split(':') : []
  const tailParts = tail ? tail.split(':') : []
  const allParts = [...headParts, ...tailParts]

  let ipv4Tail = false
  if (allParts.length > 0 && allParts[allParts.length - 1].includes('.')) {
    const last = allParts.pop()
    if (!isValidIpv4(last)) return false
    ipv4Tail = true
  }

  if (!allParts.every((part) => /^[0-9a-fA-F]{1,4}$/.test(part))) {
    return false
  }

  const maxHextets = ipv4Tail ? 6 : 8
  if (doubleColonCount === 0) {
    return allParts.length === maxHextets
  }
  return allParts.length < maxHextets
}

function normalizeAndValidateIp(raw) {
  if (!raw || typeof raw !== 'string') return null
  let candidate = raw.trim()
  if (!candidate) return null

  if (candidate.startsWith('[')) {
    const closeIdx = candidate.indexOf(']')
    if (closeIdx === -1) return null
    const rest = candidate.slice(closeIdx + 1)
    if (rest && !/^:\d+$/.test(rest)) return null
    candidate = candidate.slice(1, closeIdx)
  } else if (candidate.includes('.') && (candidate.match(/:/g) || []).length === 1) {
    const colonIdx = candidate.indexOf(':')
    const portPart = candidate.slice(colonIdx + 1)
    if (!/^\d+$/.test(portPart)) return null
    candidate = candidate.slice(0, colonIdx)
  }

  if (!IP_CHAR_REGEX.test(candidate)) return null

  if (!candidate.includes(':')) {
    return isValidIpv4(candidate) ? candidate : null
  }
  return isValidIpv6(candidate) ? candidate : null
}

export function extractClientIp(request) {
  const candidates = [
    (request.headers.get('x-vercel-forwarded-for') || '').split(',')[0],
    request.headers.get('x-real-ip') || '',
    (request.headers.get('x-forwarded-for') || '').split(',')[0]
  ]

  for (const raw of candidates) {
    const ip = normalizeAndValidateIp(raw)
    if (ip) return ip
  }

  return null
}

export default async function middleware(request) {
  const secFetchMode = (request.headers.get('sec-fetch-mode') || '').toLowerCase()
  const secFetchDest = (request.headers.get('sec-fetch-dest') || '').toLowerCase()
  const accept = (request.headers.get('accept') || '').toLowerCase()

  const isBrowserNavigation =
    secFetchMode === 'navigate' ||
    secFetchDest === 'document' ||
    (!secFetchMode && accept.includes('text/html'))

  if (isBrowserNavigation) {
    return new Response(JSON.stringify({ detail: 'Acceso directo no permitido.' }), {
      status: 403,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store'
      }
    })
  }

  const proxySecret = (process.env.SGTP_PROXY_SECRET || '').trim()
  if (!proxySecret) {
    return new Response(null, { headers: { 'x-middleware-next': '1' } })
  }

  const backendOrigin = (process.env.SGTP_BACKEND_ORIGIN || 'https://sgtp-backend-1.onrender.com').replace(/\/+$/, '')
  const incomingUrl = new URL(request.url)
  const suffix = incomingUrl.pathname === '/api' ? '/' : (incomingUrl.pathname.replace(/^\/api/, '') || '/')
  const targetUrl = `${backendOrigin}/app${suffix}${incomingUrl.search}`

  const requestHeaders = new Headers(request.headers)
  for (const headerName of [
    'host',
    'connection',
    'keep-alive',
    'transfer-encoding',
    'content-length',
    'x-sgtp-proxy-secret',
    'x-sgtp-client-ip'
  ]) {
    requestHeaders.delete(headerName)
  }
  for (const key of Array.from(requestHeaders.keys())) {
    if (key.toLowerCase().startsWith('x-middleware-')) {
      requestHeaders.delete(key)
    }
  }

  requestHeaders.set('x-sgtp-proxy-secret', proxySecret)
  const clientIp = extractClientIp(request)
  if (clientIp) {
    requestHeaders.set('x-sgtp-client-ip', clientIp)
  }

  const fetchInit = {
    method: request.method,
    headers: requestHeaders,
    redirect: 'manual'
  }
  if (!['GET', 'HEAD'].includes(request.method.toUpperCase()) && request.body) {
    fetchInit.body = request.body
    fetchInit.duplex = 'half'
  }

  let upstream
  try {
    upstream = await fetch(targetUrl, fetchInit)
  } catch {
    return new Response(JSON.stringify({ detail: 'Error de conexión con el servidor backend.' }), {
      status: 502,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store'
      }
    })
  }

  const responseHeaders = new Headers(upstream.headers)
  for (const headerName of [
    'content-encoding',
    'content-length',
    'transfer-encoding',
    'connection',
    'keep-alive'
  ]) {
    responseHeaders.delete(headerName)
  }

  if (typeof upstream.headers.getSetCookie === 'function') {
    const cookies = upstream.headers.getSetCookie()
    if (cookies.length > 0) {
      responseHeaders.delete('set-cookie')
      for (const c of cookies) {
        responseHeaders.append('set-cookie', c)
      }
    }
  }

  const noBody = upstream.status === 204 || upstream.status === 205 || upstream.status === 304
  return new Response(noBody ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders
  })
}
