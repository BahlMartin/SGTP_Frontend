export const config = {
  matcher: '/api/:path*'
}

export default function middleware() {
  const headers = new Headers()
  headers.set('x-middleware-next', '1')

  const proxySecret = process.env.SGTP_PROXY_SECRET
  if (proxySecret) {
    headers.set('x-middleware-request-x-sgtp-proxy-secret', proxySecret)
  }

  return new Response(null, { headers })
}
