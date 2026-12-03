(async () => {
  'use strict';
  const auth = window.PortalAuth, status = document.getElementById('accountStatus'), notice = document.getElementById('notice');
  const show = (message, kind = 'success') => { notice.textContent = message; notice.dataset.kind = kind; notice.hidden = false; };
  let user;
  try {
    const result = await auth.verify(); user = result.user;
    document.getElementById('userEmail').textContent = user.email || '';
    const form = document.getElementById('detailsForm');
    form.elements.first_name.value = result.profile.first_name || '';
    form.elements.last_name.value = result.profile.last_name || '';
    status.hidden = true; document.documentElement.setAttribute('data-authorized', '');
  } catch (error) {
    if (['required', 'expired', 'denied'].includes(error?.code)) auth.redirect('../../index.html', error.code);
    else status.textContent = 'Your account could not load. Check your connection and reload.';
    return;
  }
  function handle(id, action) {
    const form = document.getElementById(id), button = form.querySelector('button');
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (button.disabled) return; button.disabled = true; notice.hidden = true;
      try { show(await action(new FormData(form), form)); } catch (error) { show(error.message || 'The change could not be saved.', 'error'); } finally { button.disabled = false; }
    });
  }
  handle('detailsForm', async data => {
    const { data: { session } } = await auth.client().auth.getSession();
    const response = await fetch('/api/user-provisioning', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` }, body: JSON.stringify({ action: 'update_own', first_name: data.get('first_name'), last_name: data.get('last_name') }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Your details could not be saved.');
    return result.message;
  });
  handle('passwordForm', async (data, form) => {
    if (data.get('next') !== data.get('confirm')) throw new Error('The new passwords do not match.');
    const check = await auth.client().auth.signInWithPassword({ email: user.email, password: data.get('current') });
    if (check.error) throw new Error(Number(check.error.status) === 429 ? 'Too many attempts. Try again later.' : 'Your current password is not correct.');
    const { error } = await auth.client().auth.updateUser({ password: data.get('next') });
    if (error) throw new Error(error.message || 'Your password could not be changed.');
    form.reset(); return 'Your password was changed.';
  });
})();
