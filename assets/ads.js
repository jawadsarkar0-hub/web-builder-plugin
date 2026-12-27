// Puts a banner into each ad box that is visible and wide enough. A box with no matching size keeps its placeholder.
(() => {
  const sizes = ["728x90", "320x50", "160x600"];
  for (const slot of document.querySelectorAll('.adslot')) {
    const room = slot.clientWidth;
    if (!room) continue;  // hidden boxes must not load ads
    const size = slot.classList.contains('rail') ? (innerHeight >= 730 && '160x600') : room >= 730 ? '728x90' : room >= 320 && '320x50';
    if (!sizes.includes(size)) continue;
    const [width, height] = size.split('x');
    const frame = document.createElement('iframe');
    Object.assign(frame, {src: `ads/${size}.html`, width, height, title: 'Advertisement', loading: 'lazy'});
    frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation');
    frame.setAttribute('scrolling', 'no');
    slot.classList.add('banner');
    slot.replaceChildren(slot.querySelector('.tag'), frame);
  }
})();
