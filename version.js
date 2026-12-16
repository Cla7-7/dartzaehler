// Zeigt die geladene Version klein auf der Seite an, damit man sieht, was online ist.
// Die Nummer kommt aus dem ?v=N, mit dem die Seite ihr Skript geladen hat
// (index.html → app.js?v=N, camera.html → camera.js?v=N, start.html → version.js?v=N).

export function versionOf(url) {
  return new URL(url).searchParams.get('v') || '?';
}

export function showVersion(v, { dark = false } = {}) {
  let el = document.getElementById('app-version');
  if (!el) {
    el = document.createElement('div');
    el.id = 'app-version';
    el.setAttribute('aria-label', 'Version');
    el.style.cssText = [
      'position:fixed', 'z-index:5', 'pointer-events:none',
      'right:calc(env(safe-area-inset-right,0px) + 10px)',
      'bottom:calc(env(safe-area-inset-bottom,0px) + 4px)',
      'font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
      `color:${dark ? 'rgba(255,255,255,.55)' : 'rgba(17,20,24,.45)'}`,
    ].join(';');
    document.body.appendChild(el);
  }
  el.textContent = `Version ${v}`;
  return el;
}

// Direkt als <script src="version.js?v=N"> eingebunden: gleich anzeigen.
const own = new URL(import.meta.url).searchParams.get('v');
if (own && typeof document !== 'undefined') showVersion(own);
