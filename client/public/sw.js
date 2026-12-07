// Txtro Service Worker for Background Web Push Notifications

self.addEventListener("install", () => {
    self.skipWaiting();
});

self.addEventListener("activate", (event) => {
    event.waitUntil(self.clients.claim());
});

// 1. Handle incoming push notification from Backend (even when app is closed)
self.addEventListener("push", (event) => {
    if (!event.data) return;

    let payload = {
        title: "New Message",
        body: "You have a new message on Txtro",
        icon: "/android-chrome-192x192.png",
        badge: "/android-chrome-192x192.png",
        tag: "txtro-message",
        data: { url: "/" },
    };

    try {
        const parsed = event.data.json();
        payload = { ...payload, ...parsed };
    } catch {
        payload.body = event.data.text() || payload.body;
    }

    const options = {
        body: payload.body,
        icon: payload.icon,
        badge: payload.badge,
        tag: payload.tag,
        renotify: true,
        data: payload.data || { url: "/" },
    };

    event.waitUntil(self.registration.showNotification(payload.title, options));
});

// 2. Handle when user taps the notification banner
self.addEventListener("notificationclick", (event) => {
    event.notification.close();

    const senderId = event.notification.data?.senderId || "";
    const targetUrl = senderId
        ? `/?chat=${encodeURIComponent(senderId)}`
        : event.notification.data?.url || "/";

    event.waitUntil(
        (async () => {
            const windowClients = await self.clients.matchAll({
                type: "window",
                includeUncontrolled: true,
            });

            const appClient = windowClients.find((client) =>
                client.url.startsWith(self.location.origin)
            );

            if (appClient) {
                await appClient.focus();
                appClient.postMessage({
                    type: "NOTIFICATION_CLICK",
                    senderId,
                });
                return;
            }

            if (self.clients.openWindow) {
                await self.clients.openWindow(targetUrl);
            }
        })()
    );
});