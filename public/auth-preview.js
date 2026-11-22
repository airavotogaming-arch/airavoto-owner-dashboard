/* Visual prototype only. This file never sends or stores form values. */
(() => {
  const $ = (id) => document.getElementById(id);
  const authView = $('auth-view');
  const connectView = $('connect-view');
  const appView = $('app-view');
  if (!authView || !connectView || !appView) return;

  const forms = ['login-form', 'signup-email-form', 'signup-details-form', 'forgot-email-form', 'forgot-reset-form'];
  const titles = {
    login: ['Welcome back', 'Sign in to continue to your owner dashboard.'],
    signup: ['Create your owner account', 'Verify your email, then set up your profile.'],
    forgot: ['Reset your password', 'Use an email code to choose a new password.']
  };

  function clearStatuses() {
    document.querySelectorAll('.auth-status').forEach((node) => { node.textContent = ''; });
  }

  function showForm(active, mode) {
    forms.forEach((id) => { $(id).hidden = id !== active; });
    clearStatuses();
    if (mode) {
      $('auth-title').textContent = titles[mode][0];
      $('auth-subtitle').textContent = titles[mode][1];
    }
  }

  function previewMessage(id, message) {
    const node = $(id);
    if (node) node.textContent = message;
  }

  $('tab-login').addEventListener('click', () => {
    $('tab-login').classList.add('active');
    $('tab-signup').classList.remove('active');
    $('tab-login').setAttribute('aria-selected', 'true');
    $('tab-signup').setAttribute('aria-selected', 'false');
    showForm('login-form', 'login');
  });

  $('tab-signup').addEventListener('click', () => {
    $('tab-signup').classList.add('active');
    $('tab-login').classList.remove('active');
    $('tab-signup').setAttribute('aria-selected', 'true');
    $('tab-login').setAttribute('aria-selected', 'false');
    showForm('signup-email-form', 'signup');
  });

  $('show-forgot').addEventListener('click', () => showForm('forgot-email-form', 'forgot'));
  $('signup-back').addEventListener('click', () => showForm('signup-email-form', 'signup'));
  $('forgot-back').addEventListener('click', () => { $('tab-login').click(); });
  $('reset-back').addEventListener('click', () => showForm('forgot-email-form', 'forgot'));

  $('signup-email-form').addEventListener('submit', (event) => {
    event.preventDefault();
    showForm('signup-details-form', 'signup');
    previewMessage('signup-details-status', 'Preview only: no verification email or code was sent.');
    $('signup-code').focus();
  });

  $('signup-details-form').addEventListener('submit', (event) => {
    event.preventDefault();
    previewMessage('signup-details-status', 'Preview only: account creation is not connected. Nothing was sent or saved.');
  });

  $('login-form').addEventListener('submit', (event) => {
    event.preventDefault();
    previewMessage('login-status', 'Preview only: sign-in is not active. Nothing was sent or saved. Use the existing POS API key option below to open the dashboard.');
  });

  $('forgot-email-form').addEventListener('submit', (event) => {
    event.preventDefault();
    showForm('forgot-reset-form', 'forgot');
    previewMessage('forgot-reset-status', 'Preview only: no recovery email or code was sent.');
    $('reset-code').focus();
  });

  $('forgot-reset-form').addEventListener('submit', (event) => {
    event.preventDefault();
    previewMessage('forgot-reset-status', 'Preview only: password reset is not connected. Nothing was sent or saved.');
  });

  $('show-api-key').addEventListener('click', () => {
    authView.hidden = true;
    connectView.hidden = false;
    document.body.classList.add('auth-demo');
    $('api-key').focus();
  });

  $('back-to-auth').addEventListener('click', () => {
    connectView.hidden = true;
    authView.hidden = false;
    document.body.classList.add('auth-demo');
  });

  // Preserve the existing API-key dashboard flow and avoid the hidden dashboard leaking into the preview layout.
  const hidePreviewAfterConnect = () => {
    if (appView.hidden) return;
    authView.hidden = true;
    document.body.classList.remove('auth-demo');
    document.body.classList.add('dashboard-premium');
  };
  hidePreviewAfterConnect();
  new MutationObserver(hidePreviewAfterConnect).observe(appView, { attributes: true, attributeFilter: ['hidden'] });
})();
