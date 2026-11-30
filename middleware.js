export const config = {
  matcher: ['/api', '/api/:path*']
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

  const headers = new Headers()
  headers.set('x-middleware-next', '1')

  const proxySecret = process.env.SGTP_PROXY_SECRET
  if (proxySecret) {
    headers.set('x-middleware-request-x-sgtp-proxy-secret', proxySecret)
  }

  return new Response(null, { headers })
}
