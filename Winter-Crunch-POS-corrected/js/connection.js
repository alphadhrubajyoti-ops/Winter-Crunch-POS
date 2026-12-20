// Recovery UI for failed app-shell/module loads. No order data is cleared.
(() => {
  let ready = false, timer;
  let attempts = 0;
  try { attempts = Number(sessionStorage.getItem('wcc_boot_retries') || 0); } catch {}
  const show = () => {
    if (ready) return;
    let panel = document.getElementById('connectionRecovery');
    if (!panel) {
      panel = document.createElement('div'); panel.id = 'connectionRecovery';
      panel.className = 'connection-recovery';
      panel.setAttribute('role', 'alert');
      panel.innerHTML = '<div class="card"><h2>Connection unavailable</h2><p>Check your internet connection. Your saved orders have not been cleared.</p><button class="btn btn-primary" type="button">Retry connection</button><p class="muted small" data-retry-note></p></div>';
      document.body.appendChild(panel);
      panel.querySelector('button').onclick = retry;
    }
    if (navigator.onLine && attempts < 2) {
      panel.querySelector('[data-retry-note]').textContent = 'Retrying automatically…';
      clearTimeout(timer); timer = setTimeout(retry, 2500);
    } else panel.querySelector('[data-retry-note]').textContent = 'Reconnect, then tap Retry.';
  };
  function retry() {
    attempts++;
    try { sessionStorage.setItem('wcc_boot_retries', String(attempts)); } catch {}
    location.reload();
  }
  window.wccBootReady = () => { ready = true; try { sessionStorage.removeItem('wcc_boot_retries'); } catch {} clearTimeout(timer); document.getElementById('connectionRecovery')?.remove(); };
  window.wccBootFailed = show;
  window.addEventListener('error', e => {
    if (!ready && (e.target?.tagName === 'SCRIPT' || e instanceof ErrorEvent)) show();
  }, true);
  window.addEventListener('unhandledrejection', () => { if (!ready) show(); });
  window.addEventListener('online', () => { if (!ready) { attempts = 0; try { sessionStorage.removeItem('wcc_boot_retries'); } catch {} show(); } });
  // A missing module may fail without a useful error in some WebViews.
  setTimeout(() => { if (!ready) show(); }, 20000);
})();
