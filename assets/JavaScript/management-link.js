(() => {
    'use strict';

    const root = document.documentElement;
    const logout = document.getElementById('logoutButton');
    if (!logout) return;

    // Reuse the existing link if this script has already been loaded.
    let link = document.querySelector('.header-account .management-link');
    if (!link) {
        link = document.createElement('a');
        logout.before(link);
    }
    link.id = 'managementLink';
    link.className = 'management-link';
    link.href = './components/user-provisioning/user-provisioning.html';
    link.hidden = true;

    // Explicit SVG namespace, dimensions and stroke colour.
    const ns = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(ns, 'svg');
    const attributes = {
        class: 'management-link-icon',
        xmlns: ns,
        width: '18',
        height: '18',
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: '#ffffff',
        'stroke-width': '1.9',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
        focusable: 'false'
    };
    Object.entries(attributes).forEach(([name, value]) => {
        icon.setAttribute(name, value);
    });
    const shield = document.createElementNS(ns, 'path');
    shield.setAttribute('d', 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z');
    const check = document.createElementNS(ns, 'path');
    check.setAttribute('d', 'm9 12 2 2 4-4');
    icon.append(shield, check);

    const label = document.createElement('span');
    label.textContent = 'Management';
    link.replaceChildren(icon, label);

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
