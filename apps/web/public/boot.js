// Runs before React. A file of its own because the content security policy
// refuses scripts written into the page.

// Kept for the "Install app" button: it can fire before React starts.
(function() {
  function save(event) {
    window.__installPrompt = event;
    window.dispatchEvent(new Event('installpromptchange'));
  }
  window.addEventListener('beforeinstallprompt', save);
  window.addEventListener('appinstalled', function() { save(null); });
})();

// Apply dark mode before the first paint.
(function() {
  var STORAGE_KEY = 'converra-theme';
  var VALID_THEMES = ['light', 'dark', 'system'];
  var theme = 'system';

  try {
    var stored = localStorage.getItem(STORAGE_KEY);
    if (stored && VALID_THEMES.indexOf(stored) !== -1) {
      theme = stored;
    }
  } catch (_e) {
    // localStorage not available (privacy mode, incognito)
  }

  var isDark = false;
  if (theme === 'dark') {
    isDark = true;
  } else if (theme === 'system') {
    isDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  if (isDark) {
    document.documentElement.classList.add('dark');
    document.documentElement.style.colorScheme = 'dark';
    // Update theme-color meta for dark mode
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', '#11211d');
  }
})();
