// Header dropdowns: close on outside click, on choosing a link, and on Escape.
document.addEventListener('click', e => {
  document.querySelectorAll('details.menu[open]').forEach(m => { if (!m.contains(e.target) || e.target.closest('a')) m.open = false; });
});
document.addEventListener('keydown', e => {
  const m = e.key === 'Escape' && document.querySelector('details.menu[open]');
  if (m) { m.open = false; m.querySelector('summary').focus(); }
});
