// Spoof Fullscreen API
Object.defineProperty(document, 'fullscreenElement', {
  get: () => document.documentElement
});
Object.defineProperty(document, 'fullscreenEnabled', {
  get: () => true
});

// Spoof Page Visibility API
Object.defineProperty(document, 'hidden', {
  get: () => false
});
Object.defineProperty(document, 'visibilityState', {
  get: () => 'visible'
});

// Optional: spoof events so sites "see" changes
document.addEventListener("visibilitychange", (e) => {
  e.stopImmediatePropagation();
}, true);
