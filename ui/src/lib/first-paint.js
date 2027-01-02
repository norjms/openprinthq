(function () {
  // A person's own colors, before anything draws: the finished values openprinthq-ui's colors.js kept, each one checked.
  try {
    var kept = JSON.parse(localStorage.getItem('ophq.colors') || '{}').values || {};
    for (var name in kept) {
      if (/^--ah-[a-z-]+$/.test(name) && /^(#[0-9a-f]{6}|rgba\(\d{1,3},\d{1,3},\d{1,3},[\d.]+\))$/.test(kept[name])) document.documentElement.style.setProperty(name, kept[name]);
    }
  } catch (e) { /* nothing kept, or a private window: the theme's own colors */ }
})();
