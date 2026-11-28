(() => {
  'use strict';
  const input = document.getElementById('toolSearch');
  const emptyState = document.getElementById('toolSearchEmpty');
  const cards = [...document.querySelectorAll('.cards > [data-tool], .cards > .management-card')];
  if (!input || !emptyState || !cards.length) return;

  function filter() {
    const query = input.value.trim().toLocaleLowerCase();
    for (const card of cards) {
      const searchable = `${card.textContent} ${card.dataset.tool || ''}`.toLocaleLowerCase();
      card.classList.toggle('search-filtered', Boolean(query) && !searchable.includes(query));
    }
    const anyVisible = cards.some(card => !card.hidden && !card.classList.contains('search-filtered'));
    emptyState.hidden = !query || anyVisible;
  }

  input.addEventListener('input', filter);
  new MutationObserver(filter).observe(document.querySelector('.cards'), {
    subtree: true,
    attributes: true,
    attributeFilter: ['hidden'],
  });
  filter();
})();
