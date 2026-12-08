(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const hero = document.querySelector('.fashion-hero');
  const season = document.querySelector('.season-editorial');
  const targets = document.querySelectorAll('.how-strip > a, .season-copy, .values-strip > span, .studio-intro > div, .try-categories, main .panel, .videos, footer');
  let observer;
  let frame = 0;
  function draw() {
    frame = 0;
    if (reduced.matches || document.body.classList.contains("camera-active")) return;
    const heroRect = hero.getBoundingClientRect();
    const travel = Math.max(0, Math.min(1, -heroRect.top / heroRect.height));
    hero.style.setProperty('--hero-drift', `${travel * 65}px`);
    hero.style.setProperty('--title-drift', `${travel * -95}px`);
    const rect = season.getBoundingClientRect();
    const progress = Math.max(-1, Math.min(1, (innerHeight / 2 - rect.top - rect.height / 2) / innerHeight));
    season.style.setProperty('--portrait-drift', `${progress * 55}px`);
  }
  function queue() { if (!frame && !reduced.matches) frame = requestAnimationFrame(draw); }
  function setup() {
    observer?.disconnect();
    targets.forEach(el => el.classList.remove('scroll-reveal', 'is-visible'));
    if (reduced.matches) {
      hero.style.removeProperty('--hero-drift');
      hero.style.removeProperty('--title-drift');
      season.style.removeProperty('--portrait-drift');
      return;
    }
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(entries => entries.forEach(entry => {
        if (entry.isIntersecting) { entry.target.classList.add('is-visible'); observer.unobserve(entry.target); }
      }), { threshold: 0.08 });
      targets.forEach((el, i) => {
        // Keep anything already above the viewport visible during deep-link navigation.
        if (el.getBoundingClientRect().top < innerHeight) return;
        el.classList.add('scroll-reveal');
        el.style.setProperty('--reveal-delay', `${i % 3 * 65}ms`);
        observer.observe(el);
      });
    }
    queue();
  }
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);
  reduced.addEventListener('change', setup);
  setup();
})();

(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  const surface = document.querySelector('.page-surface');
  const trails = document.querySelector('.wind-trails');
  const lantern = document.querySelector('.lantern-charm');
  const portrait = document.querySelector('.season-image');
  const canvas = document.querySelector('.portrait-gaze');
  const ctx = canvas.getContext('2d');
  const photo = new Image();
  let windTimer, windEnd, lightTimer, lightEnd, gazeFrame;
  let pointer = null;
  const random = (min, max) => min + Math.random() * (max - min);
  const enabled = () => !reduced.matches && !document.hidden && !document.body.classList.contains("camera-active");
  function scheduleWind() {
    windTimer = setTimeout(() => {
      if (!enabled()) return;
      // Avoid shifting controls while someone is editing a field.
      if (!document.activeElement?.matches('input, textarea, select')) {
        surface.classList.add('wind-passing');
        trails.classList.add('wind-passing');
        windEnd = setTimeout(() => {
          surface.classList.remove('wind-passing');
          trails.classList.remove('wind-passing');
        }, 3700);
      }
      scheduleWind();
    }, random(10000, 16000));
  }
  function scheduleLight() {
    lightTimer = setTimeout(() => {
      if (!enabled()) return;
      lantern.classList.add('is-lit');
      lightEnd = setTimeout(() => lantern.classList.remove('is-lit'), 1200);
      scheduleLight();
    }, random(2000, 4000));
  }
  function paintGaze() {
    gazeFrame = 0;
    const rect = portrait.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * ratio);
    canvas.height = Math.round(rect.height * ratio);
    if (!enabled() || !finePointer.matches || !pointer || !photo.complete || !photo.naturalWidth || rect.bottom < 0 || rect.top > innerHeight) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const scale = Math.max(rect.width / photo.naturalWidth, rect.height / photo.naturalHeight);
    const imageWidth = photo.naturalWidth * scale;
    const imageHeight = photo.naturalHeight * scale;
    const drift = parseFloat(getComputedStyle(document.querySelector('.season-editorial')).getPropertyValue('--portrait-drift')) || 0;
    const ox = (rect.width - imageWidth) / 2;
    const oy = (rect.height - imageHeight) * .35 + drift;
    // Match the eyes to the original 1100 x 1650 photograph and its cover crop.
    for (const eye of [{x:450,y:484}, {x:644,y:480}]) {
      const x = ox + eye.x * scale;
      const y = oy + eye.y * scale;
      const dx = Math.max(-1, Math.min(1, (pointer.x - rect.left - x) / 350)) * 7 * scale;
      const dy = Math.max(-1, Math.min(1, (pointer.y - rect.top - y) / 300)) * 3 * scale;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(x, y, 34 * scale, 12 * scale, 0, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(photo, ox + dx, oy + dy, imageWidth, imageHeight);
      ctx.restore();
    }
  }
  function queueGaze() { if (!enabled()) return; if (!gazeFrame) gazeFrame = requestAnimationFrame(paintGaze); }
  photo.onload = queueGaze;
  photo.src = 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?auto=format&fit=crop&w=1100&q=85';
  addEventListener('pointermove', event => { if (event.pointerType !== 'mouse') return; pointer = {x:event.clientX,y:event.clientY}; queueGaze(); }, {passive:true});
  document.documentElement.addEventListener('pointerleave', () => { pointer = null; queueGaze(); });
  addEventListener('scroll', queueGaze, {passive:true});
  addEventListener('resize', queueGaze);
  function reset() {
    [windTimer, windEnd, lightTimer, lightEnd].forEach(clearTimeout);
    surface.classList.remove('wind-passing');
    trails.classList.remove('wind-passing');
    lantern.classList.toggle('is-lit', reduced.matches);
    queueGaze();
    if (enabled()) { scheduleWind(); scheduleLight(); }
  }
  reduced.addEventListener('change', reset);
  finePointer.addEventListener('change', queueGaze);
  document.addEventListener('visibilitychange', reset);
  document.addEventListener('tryon-camera-state', () => { ctx.clearRect(0,0,canvas.width,canvas.height); reset(); });
  reset();
})();
