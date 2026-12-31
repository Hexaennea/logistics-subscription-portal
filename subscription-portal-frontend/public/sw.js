// Shows the technicians' job notifications while the app is closed. It stores no pages or data.
const HOME = '/my-tickets';

const openApps = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });

self.addEventListener('push', (event) => {
  let alert = {};
  try { alert = event.data?.json() || {}; } catch { /* shown with the default text */ }

  event.waitUntil((async () => {
    // With the app on screen the app itself rings and shows the job
    const visible = (await openApps()).filter(app => app.visibilityState === 'visible');
    visible.forEach(app => app.postMessage({ type: 'job-alert' }));
    await self.registration.showNotification(alert.title || 'Hexigo', {
      body: alert.message || 'Open the app to see your jobs.',
      icon: '/logo/app-192.png',
      data: { link: alert.link },
      ...(visible.length ? { silent: true } : { vibrate: [300, 150, 300] })
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = event.notification.data?.link;
  const page = typeof link === 'string' && /^\/(?!\/)/.test(link) ? link : HOME;

  event.waitUntil((async () => {
    const [app] = await openApps();
    if (!app) return self.clients.openWindow(page);
    app.postMessage({ type: 'open-page', page });
    return app.focus();
  })());
});
