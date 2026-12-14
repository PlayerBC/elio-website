(() => {
  const toggle = document.querySelector('.menu-toggle');
  const nav = document.querySelector('#mobile-nav');
  if (!toggle || !nav) return;
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  const mobile = matchMedia('(max-width: 1000px)');
  let transition;
  const expanded = () => toggle.getAttribute('aria-expanded') === 'true';
  function setMenu(open, animate = true) {
    if (open === expanded() && animate) return;
    transition?.cancel();
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
    nav.inert = !open;
    if (!animate || !motion.matches || !nav.animate || !mobile.matches) {
      nav.hidden = !open;
      return;
    }
    nav.hidden = false;
    if (open) nav.scrollTop = 0;
    const frames = [
      { clipPath: 'inset(0 0 100%)', opacity: 0 },
      { clipPath: 'inset(0 0 -32px)', opacity: 1 }
    ];
    transition = nav.animate(open ? frames : frames.reverse(), {
      duration: open ? 300 : 190, easing: 'cubic-bezier(.22,.75,.2,1)'
    });
    transition.onfinish = () => { nav.hidden = !expanded(); };
  }
  toggle.addEventListener('click', event => {
    setMenu(!expanded());
    if (expanded() && !event.detail) nav.querySelector('a')?.focus({ preventScroll: true });
  });
  nav.addEventListener('click', event => {
    if (event.target.closest('a')) setMenu(false, false);
  });
  function closeOutside(event) {
    if (expanded() && !toggle.contains(event.target) && !nav.contains(event.target)) setMenu(false);
  }
  document.addEventListener('pointerdown', closeOutside);
  document.addEventListener('focusin', closeOutside);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && expanded()) { setMenu(false); toggle.focus(); }
  });
  mobile.addEventListener('change', () => setMenu(false, false));
  window.addEventListener('pageshow', () => setMenu(false, false));
})();

