/* Two-step owner access: welcome, then POS API-key connection. */
(() => {
  const loginView = document.getElementById('auth-view');
  const connectView = document.getElementById('connect-view');
  const appView = document.getElementById('app-view');
  const continueButton = document.getElementById('show-connect');
  const backButton = document.getElementById('back-to-auth');
  if (!loginView || !connectView || !appView || !continueButton || !backButton) return;

  continueButton.addEventListener('click', () => {
    loginView.hidden = true;
    connectView.hidden = false;
    document.getElementById('api-key').focus();
  });

  backButton.addEventListener('click', () => {
    connectView.hidden = true;
    loginView.hidden = false;
    continueButton.focus();
  });

  function showDashboard() {
    if (appView.hidden) return;
    loginView.hidden = true;
    connectView.hidden = true;
    document.body.classList.remove('auth-demo', 'auth-connect-page');
    document.body.classList.add('dashboard-premium');
  }

  showDashboard();
  new MutationObserver(showDashboard).observe(appView, { attributes: true, attributeFilter: ['hidden'] });
})();
