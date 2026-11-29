(() => {
  'use strict';
  document.getElementById('reloadPortal')?.addEventListener('click', () => location.reload());
  setTimeout(() => {
    const status = document.getElementById('authStatus');
    if (document.documentElement.hasAttribute('data-authorized') || window.logout || !status) return;
    status.dataset.state = 'error';
    status.querySelector('.auth-symbol').textContent = '!';
    status.querySelector('.auth-title').textContent = 'Unable to open the portal';
    status.querySelector('.auth-description').textContent = 'The authentication scripts did not load. Reload the page or contact your administrator.';
    status.querySelector('.auth-help').textContent = 'Reference: AUTH-LOAD';
  }, 12000);
})();
