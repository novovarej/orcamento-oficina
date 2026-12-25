// Service worker do app do dono: instala na tela inicial e mostra o aviso de orçamento novo. Sem cache.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
self.addEventListener('push', e => e.waitUntil(self.registration.showNotification('Orçamento esperando você', {
  body: 'A equipe mandou um orçamento para autorizar.', icon: '/dono/icon-192.png', tag: 'novo-orcamento', renotify: true,
})));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(l => (l[0] ? l[0].focus() : self.clients.openWindow('/dono/'))));
});
