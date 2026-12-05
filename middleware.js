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

export default function middleware(request) {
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

  const requestHeaders = new Headers(request.headers)
  requestHeaders.delete('x-sgtp-proxy-secret')
  requestHeaders.delete('x-sgtp-client-ip')
  for (const key of Array.from(requestHeaders.keys())) {
    if (key.toLowerCase().startsWith('x-middleware-')) {
      requestHeaders.delete(key)
    }
  }

  const proxySecret = (process.env.SGTP_PROXY_SECRET || '').trim()
  const headers = new Headers()
  headers.set('x-middleware-next', '1')

  if (proxySecret) {
    requestHeaders.set('x-sgtp-proxy-secret', proxySecret)
    const clientIp = extractClientIp(request)
    if (clientIp) {
      requestHeaders.set('x-sgtp-client-ip', clientIp)
    }

    const overrideKeys = []
    for (const [key, value] of requestHeaders.entries()) {
      const normalizedKey = key.toLowerCase()
      overrideKeys.push(normalizedKey)
      headers.set(`x-middleware-request-${normalizedKey}`, value)
    }
    headers.set('x-middleware-override-headers', overrideKeys.join(','))
  }

  return new Response(null, { headers })
}
