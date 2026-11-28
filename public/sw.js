/* Service Worker para seguimiento y alertas de Mi Turno (SGTP) */

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('push', (event) => {
  let payload = {}
  if (event.data) {
    try {
      payload = event.data.json()
    } catch {
      payload = { body: event.data.text() }
    }
  }

  const numeroLlamado = payload.numero_llamado || ''
  const title =
    payload.title ||
    (numeroLlamado ? `Turno ${numeroLlamado} - SGTP` : 'Actualización de tu turno - SGTP')
  const body =
    payload.body ||
    payload.message ||
    (numeroLlamado
      ? `Tu turno ${numeroLlamado} fue llamado.`
      : 'Acercate al sector indicado.')
  const tag =
    payload.tag ||
    (numeroLlamado ? `sgtp-turno-${numeroLlamado}` : 'sgtp-mi-turno')
  const targetUrl =
    payload.url ||
    (numeroLlamado ? `/mi-turno?turno=${encodeURIComponent(numeroLlamado)}` : '/mi-turno')

  const options = {
    body,
    tag,
    renotify: true,
    requireInteraction: true,
    silent: false,
    vibrate: [300, 150, 300, 150, 400],
    data: {
      url: targetUrl,
      numero_llamado: numeroLlamado
    }
  }

  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetUrl =
    (event.notification.data && event.notification.data.url) || '/mi-turno'

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          try {
            const clientUrl = new URL(client.url)
            if (clientUrl.pathname.startsWith('/mi-turno') && 'focus' in client) {
              return client.focus()
            }
          } catch {
            // Ignorar URLs de clientes no parseables
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl)
        }
        return undefined
      })
  )
})
