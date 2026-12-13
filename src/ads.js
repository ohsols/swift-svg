// swift's ad: at most once every 15 minutes, a real click on the page opens the ad link in a new tab.
// Never on a timer, and never the moment someone first arrives: the first one waits a full 15 minutes.
// swift+ members never see it. Nothing at all before START.

(() => {
  const AD_URL = 'https://asiafilm.org/4/274a9e825861dc8036c952c7863a518c';
  const EVERY_MS = 15 * 60 * 1000;
  const KEY = 'swift-ad-at';
  const START = Date.parse('2026-12-20T00:00:00Z');   // no ads before 20 Dec 2026

  const last = () => Number(localStorage.getItem(KEY)) || 0;
  if (!last()) localStorage.setItem(KEY, String(Date.now()));   // first visit: start the 15 minutes now

  // swift+ members, staff and anyone with a swift+ grant never get ads (window.swiftPlus comes from /plus/me).
  const isPlus = () => !!window.swiftPlus?.plus || (window.swiftChat?.me?.roles || []).some((r) => r.name === 'swift+');

  document.addEventListener('click', (e) => {
    if (!e.isTrusted || Date.now() < START || Date.now() - last() < EVERY_MS || isPlus()) return;
    // leave typing, links and buttons that open their own tab alone
    if (e.target.closest?.('input, textarea, select, [contenteditable], a[target="_blank"]')) return;
    localStorage.setItem(KEY, String(Date.now()));
    window.open(AD_URL, '_blank', 'noopener');
  }, true);
})();
