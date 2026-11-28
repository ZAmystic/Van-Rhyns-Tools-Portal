(() => {
    'use strict';

    const root = document.documentElement;
    const link = document.getElementById('managementLink');
    if (!link) return;

    // Keep the existing role checks and fail closed on verification errors.
    let version = 0;
    async function update() {
        const current = ++version;
        link.hidden = true;
        if (!root.hasAttribute('data-authorized') || !window.PortalAuth) return;
        try {
            const { profile } = await window.PortalAuth.verify();
            if (current !== version || !root.hasAttribute('data-authorized')) return;
            link.hidden = !(profile.is_active === true &&
                ['admin', 'manager'].includes(profile.role));
        } catch {
            // Server-side authorization is still required for management actions.
        }
    }
    new MutationObserver(update).observe(root, {
        attributes: true,
        attributeFilter: ['data-authorized']
    });
    update();
})();
