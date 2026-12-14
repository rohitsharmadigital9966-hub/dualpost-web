// Install as PC app (Chrome: address bar install icon, or menu > Cast, save and share > Install page as app)
if ('serviceWorker' in navigator) navigator.serviceWorker.register('app-sw.js', { scope: './' }).catch(() => {});
