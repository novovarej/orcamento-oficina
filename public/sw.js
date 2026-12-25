// Service worker mínimo: só permite instalar o app na tela inicial.
// Não guarda nada em cache (as atualizações chegam na hora).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

// Aviso de que o dono respondeu. O aviso chega sem conteúdo; o orçamento é lido ao abrir o app.
self.addEventListener('push', e => e.waitUntil(self.registration.showNotification('O dono respondeu um orçamento', {
  body: 'Toque para ver se foi autorizado ou se precisa corrigir.', icon: '/icon-192.png', tag: 'resposta', renotify: true,
})));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(l => (l[0] ? l[0].focus() : self.clients.openWindow('/?aba=orcs'))));
});
