import { flavorVideoUrl } from '../flavor-video.js';
import { homeMedia, photoOf } from './home-content.js';

const motion = matchMedia('(prefers-reduced-motion: reduce)');

function flavorLink(flavor) {
  const link = document.createElement('a');
  link.className = 'home-flavor';
  link.href = '#flavor-' + flavor.id;
  const frame = document.createElement('span');
  frame.className = 'product-photo';
  frame.setAttribute('aria-hidden', 'true');
  frame.textContent = flavor.name[0];
  if (photoOf(flavor)) {
    const photo = new Image();
    photo.loading = 'lazy';
    photo.alt = '';
    photo.onerror = () => photo.remove();
    photo.src = photoOf(flavor);
    frame.append(photo);
  }
  const name = document.createElement('span');
  name.textContent = flavor.name;
  link.append(frame, name);
  return link;
}

export function mountHomeLineup(lineup) {
  const grid = document.createElement('div');
  grid.id = 'featured-products';
  grid.className = 'home-lineup';
  grid.append(...lineup.map(flavorLink));
  document.querySelector('.home-flavors .flavor-carousel').replaceWith(grid);
  if (!lineup.length) {
    document.querySelector('#collection-title').textContent = 'Explore our flavors';
    document.querySelector('.home-flavors .eyebrow').hidden = true;
  }
  const media = homeMedia(lineup);
  if (media.length) mountFilm(document.querySelector('.home-film'), media);
}

function mountFilm(host, lineup) {
  const frames = host.querySelector('.home-frames');
  const title = host.querySelector('.home-film-name');
  const control = host.querySelector('.home-film-toggle');
  const duration = 730, rate = 0.5, stillTime = 3850;
  let autoplay = !motion.matches && !navigator.connection?.saveData;
  let visible = false, waiting = false, manual = false;
  let timer = 0, last = 0, elapsed = 0, mix = 0;
  let current = make(0, true), next = null;
  current.layer.style.opacity = '1';

  function identify(item) {
    const flavor = lineup[item.index];
    host.dataset.flavor = flavor.id;
    title.href = '#flavor-' + flavor.id;
    title.textContent = flavor.name;
    title.hidden = !item.loaded && !item.playing;
    host.classList.toggle('is-showing', !title.hidden);
  }
  function label() {
    control.hidden = lineup.length === 1 && !current.url;
    control.setAttribute('aria-label', autoplay ? 'Pause flavor videos' : 'Play flavor videos');
  }
  function fallback(item) {
    item.url = '';
    item.video.pause();
    item.playing = false;
    item.layer.classList.remove('has-frame');
    if (item === current) {
      identify(item);
      label();
    }
  }
  function make(index, opening = false) {
    const layer = document.createElement('div');
    const video = document.createElement('video');
    const flavor = lineup[index];
    const item = { index, layer, video, url: flavorVideoUrl(flavor.texture_video_path), stalled: 0, position: 0 };
    layer.className = 'home-film-layer';
    const src = photoOf(flavor);
    if (src) {
      // Move the already loading photo into the film without resetting its src.
      const poster = (opening && host.querySelector('[data-home-poster]')) || new Image();
      poster.alt = '';
      poster.classList.remove('hero-image');
      item.waitForPhoto = opening;
      function ready() {
        poster.onload = poster.onerror = null;
        if (item.disposed) return;
        if (!poster.naturalWidth) {
          item.posterFailed = true;
          item.waitForPhoto = false;
          poster.remove();
          return;
        }
        item.loaded = true;
        if (item === current && !mix) identify(item);
        if (opening) requestAnimationFrame(() => { item.waitForPhoto = false; });
      }
      poster.onload = poster.onerror = ready;
      if (!poster.hasAttribute('src')) poster.src = src;
      layer.append(poster);
      if (poster.complete) queueMicrotask(ready);
    }
    video.muted = video.defaultMuted = video.loop = video.playsInline = true;
    video.defaultPlaybackRate = rate;
    video.preload = 'none';
    video.onerror = () => fallback(item);
    video.onplaying = () => {
      const painted = () => {
        if (item.disposed || !item.url || video.paused || video.readyState < 2) return;
        item.playing = true;
        layer.classList.add('has-frame');
        if (item === current && !mix) identify(item);
      };
      if (video.requestVideoFrameCallback) item.callback = video.requestVideoFrameCallback(painted);
      else painted();
    };
    layer.append(video);
    frames.append(layer);
    return item;
  }
  function remove(item) {
    if (!item) return;
    item.disposed = true;
    const video = item.video;
    if (item.callback != null) video.cancelVideoFrameCallback?.(item.callback);
    video.onerror = video.onplaying = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    item.layer.remove();
  }
  function load(item) {
    if (!item.url || item.video.hasAttribute('src') || !autoplay || !visible) return;
    item.video.preload = 'auto';
    item.video.src = item.url;
  }
  function play(item) {
    if (!item.url || !visible || !autoplay || !item.video.paused || item.pending) return;
    load(item);
    // Buffer in parallel but keep the opening photo visible before the first frame.
    if (item.waitForPhoto) return;
    item.video.playbackRate = rate;
    item.pending = true;
    item.video.play().catch(error => {
      if (item.disposed || error.name === 'AbortError') return;
      if (error.name === 'NotAllowedError') {
        autoplay = false;
        sync();
      } else fallback(item);
    }).finally(() => { item.pending = false; });
  }
  function prepare(direction) {
    const index = (current.index + direction + lineup.length) % lineup.length;
    if (next?.index !== index) {
      remove(next);
      next = make(index);
    }
    load(next);
  }
  function advance() {
    remove(current);
    current = next;
    next = null;
    current.layer.style.opacity = '1';
    title.style.opacity = '';
    elapsed = mix = 0;
    waiting = manual = false;
    identify(current);
    label();
  }
  function watch(item, delta) {
    if (!item.url) return;
    if (item.waitForPhoto) {
      item.posterWait = (item.posterWait || 0) + delta;
      if (item.posterWait > 5500) item.waitForPhoto = false;
      return;
    }
    const position = item.video.currentTime;
    item.stalled = position === item.position ? item.stalled + delta : 0;
    item.position = position;
    if (item.stalled > 5500) fallback(item);
  }
  function schedule() {
    if (!timer && visible && (autoplay || manual) && (lineup.length > 1 || !current.playing && current.url))
      timer = requestAnimationFrame(tick);
  }
  function tick(now) {
    timer = 0;
    const delta = last ? Math.min(100, now - last) : 0;
    last = now;
    if (autoplay) {
      elapsed += delta;
      play(current);
      watch(current, delta);
      // Stage only the next flavor. Start it before the outgoing clip ends,
      // keeping the first layer opaque and looping until the new frame is ready.
      if (lineup.length > 1 && !next && (current.playing || !current.url || elapsed > 400)) prepare(1);
      const video = current.video;
      if (next && (current.url ? current.playing && (video.duration - video.currentTime) * 1000 / rate <= duration + 150 : elapsed >= stillTime)) waiting = true;
    }
    if (next && waiting) {
      if (autoplay) {
        play(next);
        watch(next, delta);
      }
      // A broken or stalled photo must not strand the film on one flavor.
      const usePoster = !autoplay || !next.url;
      if (!mix && usePoster && !next.loaded) {
        next.posterWait = (next.posterWait || 0) + delta;
        if (next.posterFailed || !photoOf(lineup[next.index]) || next.posterWait > 5500) {
          remove(next);
          lineup.splice(next.index, 1);
          if (next.index < current.index) current.index--;
          next = null;
          waiting = manual = false;
          label();
        }
      }
      if (next && (mix || (usePoster ? next.loaded : next.playing))) {
        mix += delta;
        const t = motion.matches ? 1 : Math.min(1, mix / (manual ? 430 : duration));
        next.layer.style.opacity = String(t * t * (3 - 2 * t));
        title.style.opacity = String(Math.abs(2 * t - 1));
        if (t >= .5 && host.dataset.flavor !== lineup[next.index].id) identify(next);
        if (t === 1) advance();
      }
    }
    schedule();
  }
  function sync() {
    const rect = host.getBoundingClientRect();
    visible = !document.hidden && rect.bottom > 0 && rect.top < innerHeight && !document.querySelector('dialog[open]');
    last = 0;
    if (!visible || !autoplay) {
      current.video.pause();
      next?.video.pause();
      cancelAnimationFrame(timer);
      timer = 0;
    } else {
      play(current);
      if (next) load(next);
    }
    label();
    schedule();
  }
  control.addEventListener('click', () => { autoplay = !autoplay; sync(); });
  control.addEventListener('keydown', event => {
    if (lineup.length === 1 || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    if (mix) advance();
    prepare(event.key === 'ArrowLeft' ? -1 : 1);
    manual = waiting = true;
    schedule();
  });
  motion.addEventListener('change', () => {
    if (motion.matches) { autoplay = false; sync(); }
  });
  document.addEventListener('visibilitychange', sync);
  new IntersectionObserver(sync).observe(host);
  // The newsletter dialog can be inserted after this module loads.
  new MutationObserver(changes => {
    if (changes.some(change => change.target.matches?.('dialog') ||
      [...change.addedNodes, ...change.removedNodes].some(n => n.matches?.('dialog')))) sync();
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
  identify(current);
  sync();
}
