(() => {
  'use strict';
  const root = document.documentElement;
  const sb = window.supabaseClient;
  const notice = document.getElementById('notice');
  const list = document.getElementById('staffList');
  const search = document.getElementById('accountSearch');
  const summary = document.getElementById('accountSummary');
  const dialog = document.getElementById('createAccountDialog');
  const editDialog = document.getElementById('editAccountDialog');
  const endpoint = '/api/user-provisioning';
  let busy = false;
  let allUsers = [];
  let currentProfile = null;
  let editingUser = null;

  function show(message, kind = 'success') {
    notice.textContent = message;
    notice.dataset.kind = kind;
    notice.hidden = false;
  }

  async function api(action, data = {}) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session?.access_token) throw new Error('Your session expired. Sign in again.');
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ action, ...data })
    });
    let result = {};
    try { result = await response.json(); } catch {}
    if (response.status === 404) {
      throw new Error('The User Provisioning API is not available on this server. For local testing, start the portal with `node scripts/dev-server.cjs` instead of a static preview, then reload this page.');
    }
    if (!response.ok) throw new Error(result.error || 'The request failed.');
    return result;
  }

  function roleName(role) {
    return String(role || 'unknown').replaceAll('_', ' ').replace(/\b\w/g, character => character.toUpperCase());
  }

  function render(users) {
    allUsers = Array.isArray(users) ? users : [];
    filterAccounts();
  }

  function filterAccounts() {
    const query = search.value.trim().toLocaleLowerCase();
    const users = allUsers.filter(user => {
      const searchable = [user.first_name, user.last_name, user.email, user.role, user.is_active ? 'active' : 'inactive'].join(' ').toLocaleLowerCase();
      return searchable.includes(query);
    });
    summary.textContent = query ? `${users.length} of ${allUsers.length} accounts` : `${allUsers.length} portal account${allUsers.length === 1 ? '' : 's'}`;

    if (!users.length) {
      const empty = document.createElement('p');
      empty.className = 'up-empty';
      empty.textContent = query ? 'No accounts match your search.' : 'No portal accounts were found.';
      list.replaceChildren(empty);
      return;
    }

    const cards = document.createDocumentFragment();
    users.forEach(user => {
      const employee = user.role === 'employee';
      const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Account holder';
      const active = user.profile_missing !== true && user.is_active === true;
      const status = user.profile_missing ? 'Profile missing' : active ? 'Active' : 'Inactive';
      const card = document.createElement('article');
      card.className = 'up-card';
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      card.setAttribute('aria-label', `Open profile for ${name}`);
      card.dataset.id = String(user.id || '');

      const person = document.createElement('div');
      person.className = 'up-person';
      const details = document.createElement('div');
      details.className = 'up-person-details';
      const nameNode = document.createElement('strong');
      nameNode.textContent = name;
      const emailNode = document.createElement('span');
      emailNode.textContent = user.email || 'No email address';
      details.append(nameNode, emailNode);

      const role = document.createElement('span');
      role.className = 'up-role';
      role.dataset.role = String(user.role || 'unknown');
      role.textContent = roleName(user.role);
      person.append(details, role);

      const state = document.createElement('span');
      state.className = 'up-status';
      state.dataset.active = String(active);
      state.textContent = status;
      card.append(person, state);

      if (!employee) {
        const readOnly = document.createElement('span');
        readOnly.className = 'up-readonly';
        readOnly.textContent = 'Role-managed account';
        card.append(readOnly);
      }
      cards.append(card);
    });
    list.replaceChildren(cards);
  }

  async function load() {
    list.innerHTML = '<p class="up-empty">Loading accounts...</p>';
    try {
      const result = await api('list');
      const users = Array.isArray(result.users) ? [...result.users] : [];
      try {
        const { user, profile } = await window.PortalAuth.verify();
        if (user && profile && !users.some(account => account.id === user.id)) {
          users.push({ ...profile, email: user.email || '', profile_missing: false });
        }
      } catch { /* Keep the API results if the current profile cannot be rechecked. */ }
      render(users);
    } catch (error) {
      list.innerHTML = '<p class="up-empty">Could not load accounts.</p>';
      show(error.message, 'error');
    }
  }

  function openCreateDialog() {
    if (!dialog.open) dialog.showModal();
  }

  function closeCreateDialog() {
    if (dialog.open) dialog.close();
  }

  function openEditDialog(userId) {
    const user = allUsers.find(account => account.id === userId);
    if (!user) return;
    editingUser = user;
    const employee = user.role === 'employee';
    const canEditDetails = employee || (currentProfile?.role === 'admin' && user.profile_missing !== true);
    const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Account holder';
    document.getElementById('editAccountTitle').textContent = canEditDetails ? `Edit ${name}` : `${name} profile`;
    document.getElementById('editAccountIntro').textContent = 'Changes are saved to the account immediately. Check the email address before saving.';
    document.getElementById('editFirstName').value = user.first_name || '';
    document.getElementById('editLastName').value = user.last_name || '';
    document.getElementById('editEmail').value = user.email || '';
    document.getElementById('editCsvAccess').checked = user.can_access_csv_to_excel === true;
    document.getElementById('editMetrofileAccess').checked = user.can_access_metrofile === true;
    document.getElementById('editIsActive').checked = user.is_active === true;
    document.getElementById('editActiveState').textContent = user.is_active === true ? 'Active' : 'Inactive';
    document.getElementById('editRole').value = user.role || 'employee';
    document.getElementById('editFirstName').disabled = !canEditDetails;
    document.getElementById('editLastName').disabled = !canEditDetails;
    document.getElementById('editEmail').disabled = !canEditDetails;
    const canEditAccess = employee || (currentProfile?.role === 'admin' && user.role !== 'admin' && user.profile_missing !== true);
    const canEditRole = currentProfile?.role === 'admin' && user.role !== 'admin' && user.profile_missing !== true;
    document.getElementById('editToolFields').disabled = !canEditAccess;
    document.getElementById('editIsActive').disabled = !canEditAccess;
    document.getElementById('editRole').disabled = !canEditRole;
    document.getElementById('editRole').querySelector('option[value="admin"]').disabled = user.role !== 'admin';
    document.getElementById('roleHelp').textContent = user.role === 'admin'
      ? 'Admin access is reserved for this protected administrator account.'
      : canEditRole
        ? 'Managers can manage portal access. Admin access stays reserved for the protected administrator account.'
        : 'Only an administrator can change an account role. Admin access is reserved.';
    document.getElementById('saveAccountChanges').hidden = !canEditDetails;
    document.getElementById('resetAccountPassword').hidden = !(
      !user.profile_missing && (
        user.id === currentProfile?.id || employee ||
        currentProfile?.role === 'admin' && user.role === 'manager'
      )
    );
    const note = document.getElementById('protectedAccountNote');
    note.hidden = user.role === 'employee' && !user.profile_missing && currentProfile?.role !== 'admin';
    note.textContent = user.profile_missing
        ? 'This account has no portal profile, so it cannot be edited here.'
        : user.role === 'admin'
          ? 'Role and active status are protected for the administrator account. Name and email can be updated.'
          : currentProfile?.role !== 'admin'
            ? 'Only an administrator can change roles. Employee tool access and active status can still be managed.'
            : 'Admin access is reserved for the protected administrator account.';
    document.getElementById('editAccountMessage').hidden = true;
    if (!editDialog.open) editDialog.showModal();
  }

  function closeEditDialog() {
    if (editDialog.open) editDialog.close();
    editingUser = null;
  }

  document.getElementById('createAccountButton').addEventListener('click', openCreateDialog);
  document.getElementById('closeCreateAccount').addEventListener('click', closeCreateDialog);
  document.getElementById('cancelCreateAccount').addEventListener('click', closeCreateDialog);
  document.getElementById('closeEditAccount').addEventListener('click', closeEditDialog);
  document.getElementById('cancelEditAccount').addEventListener('click', closeEditDialog);
  document.getElementById('editIsActive').addEventListener('change', event => {
    document.getElementById('editActiveState').textContent = event.currentTarget.checked ? 'Active' : 'Inactive';
  });
  search.addEventListener('input', filterAccounts);

  document.getElementById('inviteForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const button = document.getElementById('inviteButton');
    busy = true;
    button.disabled = true;
    notice.hidden = true;
    const values = new FormData(form);
    try {
      const result = await api('invite', {
        first_name: String(values.get('first_name')).trim(),
        last_name: String(values.get('last_name')).trim(),
        email: String(values.get('email')).trim().toLowerCase(),
        can_access_csv_to_excel: values.has('csv'),
        can_access_metrofile: values.has('metrofile')
      });
      form.reset();
      closeCreateDialog();
      show(result.message || 'Account created and invitation sent.');
      await load();
    } catch (error) {
      show(error.message, 'error');
    } finally {
      busy = false;
      button.disabled = false;
    }
  });

  list.addEventListener('click', event => {
    const card = event.target.closest('.up-card[data-id]');
    if (card && !busy) openEditDialog(card.dataset.id);
  });
  list.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const card = event.target.closest('.up-card[data-id]');
    if (!card || busy) return;
    event.preventDefault();
    openEditDialog(card.dataset.id);
  });

  document.getElementById('editAccountForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !editingUser || !event.currentTarget.reportValidity()) return;
    const form = event.currentTarget;
    const button = document.getElementById('saveAccountChanges');
    const message = document.getElementById('editAccountMessage');
    const values = new FormData(form);
    const payload = {
      user_id: editingUser.id,
      first_name: String(values.get('first_name') || '').trim(),
      last_name: String(values.get('last_name') || '').trim(),
      email: String(values.get('email') || '').trim().toLowerCase(),
    };
    if (currentProfile?.role === 'admin' && editingUser.role !== 'admin') payload.role = String(values.get('role') || 'employee');
    if (editingUser.role === 'employee' || currentProfile?.role === 'admin' && editingUser.role !== 'admin') Object.assign(payload, {
      can_access_csv_to_excel: values.has('csv'),
      can_access_metrofile: values.has('metrofile'),
      is_active: values.has('is_active'),
    });
    busy = true;
    button.disabled = true;
    message.hidden = true;
    try {
      const result = await api('update', payload);
      closeEditDialog();
      show(result.message || 'Account details saved.');
      await load();
    } catch (error) {
      message.textContent = error.message || 'The account could not be updated.';
      message.hidden = false;
    } finally {
      busy = false;
      button.disabled = false;
    }
  });

  document.getElementById('resetAccountPassword').addEventListener('click', async event => {
    if (busy || !editingUser) return;
    const button = event.currentTarget;
    const message = document.getElementById('editAccountMessage');
    busy = true;
    button.disabled = true;
    message.hidden = true;
    try {
      const result = await api('reset_password', { user_id: editingUser.id });
      message.textContent = result.message || 'Password reset email sent.';
      message.dataset.kind = 'success';
      message.hidden = false;
    } catch (error) {
      message.textContent = error.message || 'Could not send a password reset email.';
      message.dataset.kind = 'error';
      message.hidden = false;
    } finally {
      busy = false;
      button.disabled = false;
    }
  });

  document.getElementById('refreshButton').addEventListener('click', load);
  document.getElementById('logoutButton').addEventListener('click', async () => {
    try { await sb.auth.signOut({ scope: 'local' }); }
    finally { location.replace('../../index.html?reason=signedout'); }
  });

  async function init() {
    if (!sb || !window.PortalAuth) {
      location.replace('../../index.html?reason=config');
      return;
    }
    try {
      const { user, profile } = await window.PortalAuth.verify();
      if (!['admin', 'manager'].includes(profile.role)) throw new Error('You do not have management access.');
      currentProfile = profile;
      document.getElementById('userEmail').textContent = user.email || 'Signed-in account';
      root.setAttribute('data-authorized', '');
      await load();
    } catch (error) {
      if (['required', 'expired', 'denied'].includes(error?.code)) {
        await window.PortalAuth.clearRejectedSession();
        location.replace('../../index.html?reason=denied');
        return;
      }
      show(error.message || 'Unable to verify access.', 'error');
      document.querySelector('#authStatus .auth-title').textContent = 'Unable to open User Provisioning';
      document.querySelector('#authStatus .auth-description').textContent = error.message || 'Check your connection and retry.';
    }
  }

  init();
})();

