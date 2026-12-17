// Substitui o programa guardado no aparelho de quem instalou o Atarefando antigo: apaga a cópia e recarrega a página.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const c of await caches.keys()) if (c.includes('/atarefando/')) await caches.delete(c)
  await self.registration.unregister()
  for (const c of await self.clients.matchAll({ type: 'window' })) await c.navigate(c.url).catch(() => {})
})()))
