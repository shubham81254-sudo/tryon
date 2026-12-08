(() => {
  const root = document.documentElement;
  const button = document.getElementById('themeToggle');
  const label = document.getElementById('themeLabel');
  const system = matchMedia('(prefers-color-scheme: dark)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let changing = false;
  const readSaved = () => { try { return localStorage.getItem('tryon-theme'); } catch { return null; } };
  const update = theme => {
    root.dataset.theme = theme;
    button.setAttribute('aria-pressed', String(theme === 'dark'));
    button.setAttribute('aria-label', `Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`);
    label.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
  };
  update(root.dataset.theme || (system.matches ? 'dark' : 'light'));
  button.addEventListener('click', async event => {
    if (changing) return;
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    const apply = () => { update(next); try { localStorage.setItem('tryon-theme', next); } catch {} };
    if (reduced.matches || !document.startViewTransition) { apply(); return; }
    changing = true;
    const rect = button.getBoundingClientRect();
    const x = event.detail ? event.clientX : rect.left + rect.width / 2;
    const y = event.detail ? event.clientY : rect.top + rect.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.classList.add('theme-reveal');
    try {
      const transition = document.startViewTransition(apply);
      await transition.ready;
      await root.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] }, {
        duration: 650, easing: 'cubic-bezier(.22,1,.36,1)', pseudoElement: '::view-transition-new(root)', fill: 'both'
      }).finished;
      await transition.finished;
    } catch { apply(); }
    finally { root.classList.remove('theme-reveal'); changing = false; }
  });
  system.addEventListener('change', () => { if (!['light', 'dark'].includes(readSaved())) update(system.matches ? 'dark' : 'light'); });
  addEventListener('storage', event => {
    if (event.key === 'tryon-theme' || event.key === null) update(['light', 'dark'].includes(event.newValue) ? event.newValue : (system.matches ? 'dark' : 'light'));
  });
})();
