/* Switch from the POS connection page to the live dashboard after a successful connection. */
(() => {
  const authView = document.getElementById('auth-view');
  const appView = document.getElementById('app-view');
  if (!authView || !appView) return;

  function showDashboard() {
    if (appView.hidden) return;
    authView.hidden = true;
    document.body.classList.remove('auth-demo', 'auth-connect-page');
    document.body.classList.add('dashboard-premium');
  }

  showDashboard();
  new MutationObserver(showDashboard).observe(appView, { attributes: true, attributeFilter: ['hidden'] });
})();
