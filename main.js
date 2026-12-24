// The page is a plain scroll page that reads fine without this file. This file turns it into a
// flight: the worlds lie on top of each other on one sticky stage, and as you scroll a duck flies
// ahead and opens the next one as a circle of light around herself. With reduced motion or
// forced colours, on a screen too small for it, or once it is paused, the plain page stays.

const one = (selector, scope = document) => scope.querySelector(selector);
const all = (selector, scope = document) => [...scope.querySelectorAll(selector)];

const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const mix = (a, b, k) => a + (b - a) * k;
const ease = (k) => k * k * (3 - 2 * k);
const px = (value) => `${value.toFixed(1)}px`;
const moveTo = ({ x, y }) => `translate3d(${px(x)}, ${px(y)}, 0)`;

const root = document.documentElement;
const main = one("main");
const stage = one(".stage");
const duck = one(".duck");
const speech = one(".speech");
const ring = one(".ring");
const beam = one(".beam");
const next = one(".next");
const pause = one(".pause");
const bouquet = one(".bouquet");
const budHint = one(".bud-hint");
const covers = all(".covers img");
const cards = all(".card");
// Forced colours take the worlds their backgrounds, and stacked worlds would show through.
const staysPlain = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)");
const hasMouse = matchMedia("(hover: hover) and (pointer: fine)");

const [RIDDLEWISP, DAILYPRESENT, MULATSCHAK, VERSO, POND] = [0, 1, 2, 3, 4];
const worlds = all(".world").map((element) => ({
  element,
  parts: all(".backdrop, .bouquet, .covers, .figures img, .shelf i, .phone", element),
  values: {},
  text: [],
  textBottom: 0,
}));

// The scroll plan, in screen heights: how long each world stays, and how long the next one opens.
const STAY = [0.45, 0.6, 0.55, 0.55, 0.15];
const OPENING = 0.55;
const startOf = STAY.map((_, i) => STAY.slice(0, i).reduce((sum, stay) => sum + stay + OPENING, 0));
const LENGTH = startOf[POND] + STAY[POND];

const HINT_AFTER_MS = 3500;
const REST_AFTER_MS = 20_000;
const SMALLEST_TARGET = 24; // px; the duck opens smaller buds alone

// ── the bouquet: a bud opens when it is tapped, in both versions of the page ──

// Where each bud sits on the picture, in percent of its width.
const BUDS = [
  [27.43, 5.2], [49.62, 5.2],
  [15.87, 22.46], [38.62, 22.84], [60.43, 22.27],
  [5.81, 40.47], [27.24, 40.85], [49.43, 41.23], [71.62, 40.85],
  [17, 56.97], [38.24, 57.35], [59.67, 56.97],
  [27.62, 74.23], [50.76, 74.61],
];

function letTapBuds(canTap) {
  bouquet.inert = !canTap;
  budHint.hidden = false;
  budHint.textContent = `${canTap ? "Tap a bud. " : ""}That’s how a day opens.`;
}

function openBud(bud) {
  const hadFocus = bud === document.activeElement;
  bud.classList.add("open");
  bud.disabled = true;
  if (hadFocus) one(".bouquet button:enabled")?.focus({ preventScroll: true });
}

const buds = BUDS.map(([x, y], i) => {
  const bud = document.createElement("button");
  bud.type = "button";
  bud.setAttribute("aria-label", `Open bud ${i + 1}`);
  // The picture is 200 % wide and 143.33 % as high as one half of it is wide.
  bud.style.left = `${x}%`;
  bud.style.top = `${y / 1.4333}%`;
  bud.style.backgroundPosition = `${(100 + x) / 1.78}% ${y / 1.2693}%`;
  bud.addEventListener("click", () => openBud(bud));
  return bud;
});
bouquet.append(...buds);
bouquet.setAttribute("role", "group");
bouquet.setAttribute("aria-label", "A calendar as a bouquet: tap a bud and it blooms");
openBud(buds[4]);

// ── measuring ──

let flying = false;
let paused = history.state?.paused === true;
let narrow = false;
let hasLens = false; // worlds open in a round box and not through a clip-path
let width = 0;
let height = 0;
let visibleHeight = 0; // without what a phone's toolbar covers
let size = 0; // of the duck
let ringRadius = 0;
let textEdge = 0; // on a wide screen: right of this no world has words
let pondLevel = 0;
let boxes = {};
let table = []; // where the played cards come to lie

function boxOf(element) {
  const box = element.getBoundingClientRect();
  const origin = stage.getBoundingClientRect();
  const left = box.left - origin.left;
  const top = box.top - origin.top;
  return {
    left,
    top,
    right: left + box.width,
    bottom: top + box.height,
    width: box.width,
    height: box.height,
    x: left + box.width / 2,
    y: top + box.height / 2,
  };
}

function measureVisibleHeight() {
  const probe = document.createElement("div");
  probe.style.cssText = "position: absolute; height: 100svh";
  stage.append(probe);
  const result = probe.offsetHeight;
  probe.remove();
  return result;
}

/** Each world needs room for its picture under (phone) or beside (desktop) its words. */
function measureText() {
  let fits = !(width > height && height < 520);
  worlds.forEach((world, i) => {
    const { bottom } = boxOf(one(".text", world.element));
    const free = visibleHeight - bottom;
    world.textBottom = bottom;
    world.element.style.setProperty("--text-bottom", `${bottom}px`);
    world.element.style.setProperty("--free", `${free}px`);
    if (free < (narrow ? (i === POND ? 200 : 185) : 20)) fits = false;
  });
  return fits;
}

// The world the reader is in on the plain page. Noted while they scroll: once the window
// or the text has changed its size, the browser has already moved the page.
let plainWorld = null;
let laidOutTextHeight = 0;
const textHeight = () => all(".world .text").reduce((sum, text) => sum + text.offsetHeight, 0);

function notePlainWorld() {
  const isReached = ({ element }) => element.getBoundingClientRect().top <= innerHeight / 2;
  plainWorld = Math.max(worlds.filter(isReached).length - 1, 0);
}

// How far the flight has come, in screen heights. Noted for the same reason.
let progress = 0;

function noteProgress() {
  if (flying && stage.clientHeight === height) progress = scrollY / height;
}

addEventListener("scroll", () => {
  noteProgress();
  if (flying || plainWorld === null || innerWidth !== laidOutWidth) return;
  if (textHeight() === laidOutTextHeight) notePlainWorld();
}, { passive: true });

function stayPlain() {
  const leftAt = flying ? current : -1;
  flying = false;
  liftCover(-1);
  letTapBuds(true);
  stop();
  clearTimeout(restTimer);
  clearTimeout(speechTimer);
  speech.classList.remove("on");
  root.classList.remove("flying", "resting", "compact");
  for (const animation of stage.getAnimations({ subtree: true })) animation.cancel();
  main.style.height = "";
  for (const world of worlds) {
    openCircle(world.element, null);
    world.element.style.cssText = "";
    set(world, "--in", 1);
    set(world, "--out", 0);
  }
  if (leftAt >= 0) plainWorld = leftAt;
  else if (plainWorld === null) notePlainWorld();
  if (leftAt >= 0) worlds[leftAt].element.scrollIntoView({ behavior: "instant" });
  laidOutTextHeight = textHeight();
  updateHint();
  showPause();
}

function layout() {
  if (staysPlain.matches || paused) return stayPlain();
  const plainScroll = scrollY;
  noteProgress();
  const returns = !flying && plainWorld !== null;
  root.classList.add("flying");
  for (const world of worlds) {
    world.element.classList.remove("buried");
    openCircle(world.element, null);
    world.element.style.cssText = "";
    set(world, "--in", 1);
    set(world, "--out", 0);
  }

  width = stage.clientWidth;
  stage.style.setProperty("--width", px(width));
  hasLens = getComputedStyle(one(".lens")).display === "block"; // style.css decides
  height = stage.clientHeight;
  visibleHeight = measureVisibleHeight();
  narrow = width <= 900;
  root.classList.toggle("compact", narrow && visibleHeight <= 700);
  size = narrow ? 72 : clamp(width * 0.085, 88, 128);
  ringRadius = ring.offsetWidth * 0.455; // where its light is brightest
  stage.style.setProperty("--duck", `${size}px`);
  if (!measureText()) {
    const wasFlying = flying;
    stayPlain();
    // Measuring collapsed the page for a moment, which moves the reader to the top.
    if (!wasFlying && scrollY !== plainScroll) scrollTo({ top: plainScroll, behavior: "instant" });
    return;
  }
  flying = true;

  const card = narrow ? 66 : clamp(width * 0.085, 96, 132);
  worlds[MULATSCHAK].element.style.setProperty("--card", `${card}px`);
  table = [-1.05, -0.35, 0.35, 1.05].map((offset, i) => ({
    x: (narrow ? 0.5 : 0.68) * width + offset * card * 0.86,
    y: visibleHeight - card * (narrow ? 0.95 : 1.05) + Math.abs(offset) * 6,
    turn: [-13, -4, 6, 14][i],
  }));
  cards.forEach(layDown);

  boxes = {
    covers: boxOf(one(".covers")),
    cover: covers.map(boxOf),
    bouquet: boxOf(bouquet),
    bud: buds.map(boxOf),
    figures: boxOf(one(".figures")),
    phone: boxOf(one(".phone")),
  };
  letTapBuds(boxes.bud[0].height >= SMALLEST_TARGET);
  for (const world of worlds) {
    world.text = all(".text > *, .bud-hint, footer", world.element).map(boxOf);
  }
  const words = worlds.slice(0, POND).flatMap(({ element }) => all(".text > *", element));
  textEdge = Math.max(...words.map((element) => boxOf(element).right)) + size * 0.6;
  pondLevel = visibleHeight * 0.6;
  one(".ripples").style.transform = moveTo({ x: width / 2, y: pondLevel + size * 0.36 });

  main.style.height = `${(LENGTH + 1) * height}px`;
  if (returns) {
    scrollTo({ top: restingPlace(plainWorld), behavior: "instant" });
    // Arrive at once: gliding there, she would still be in the world she flew in before.
    scrolled = scrollY / height;
    enter(plainWorld);
  } else if (Math.abs(scrollY / height - progress) > 0.01) {
    scrollTo({ top: progress * height, behavior: "instant" });
  }
  position ??= firstPlace();
  stale = true;
  updateHint();
  showPause();
  loadPictures();
  wake();
  // Measuring opened all worlds. Draw at once, or the last one shows for a frame.
  stop();
  frame(performance.now());
}

/** Once the first world is there, the flight loads the other pictures too, so none pops up late. */
function loadPictures() {
  if (!flying || document.readyState !== "complete") return;
  for (const picture of all("img[loading=lazy]")) {
    picture.loading = "eager";
    picture.decode().catch(() => {}); // a missing picture is no reason to stop
  }
}
addEventListener("load", loadPictures);

/** Writes only what changed, and only to the parts that move. */
function set(world, property, value) {
  if (world.values[property] === String(value)) return;
  world.values[property] = String(value);
  for (const part of world.parts) part.style.setProperty(property, value);
}

// ── the way on: a quiet arrow for whoever has not scrolled yet ──

let hasScrolled = scrollY > 8;
let hinting = false;

function updateHint() {
  next.hidden = !hinting || paused;
  if (next.hidden) return;
  const spot = next.getBoundingClientRect();
  const covered = all(".text > *", worlds[RIDDLEWISP].element).some((element) => {
    const box = element.getBoundingClientRect();
    return box.left < spot.right && box.right > spot.left && box.top < spot.bottom && box.bottom > spot.top;
  });
  next.hidden = covered;
}

setTimeout(() => {
  hinting = !hasScrolled;
  updateHint();
}, HINT_AFTER_MS);

addEventListener("scroll", () => {
  if (hasScrolled || scrollY <= 8) return;
  hasScrolled = true;
  hinting = false;
  updateHint();
}, { passive: true });

function restingPlace(world) {
  return world === RIDDLEWISP ? 0 : (startOf[world] + STAY[world] * 0.35) * height;
}

function goTo(world) {
  if (flying) scrollTo({ top: restingPlace(world) });
  else worlds[world].element.scrollIntoView();
}

next.addEventListener("click", () => {
  // The arrow is about to disappear, so the keyboard goes ahead to the next heading.
  one("h2", worlds[DAILYPRESENT].element).focus({ preventScroll: true });
  goTo(DAILYPRESENT);
});

// ── what the duck says ──

const said = new Set();
let speechTimer;
let speechSize = { width: 0, height: 0 };
let speechSide = -1;

function say(words, ms = 3200) {
  speech.textContent = words;
  speechSide = -1;
  speech.classList.add("on");
  speechSize = { width: speech.offsetWidth, height: speech.offsetHeight };
  clearTimeout(speechTimer);
  speechTimer = setTimeout(() => {
    speech.classList.remove("on");
    if (speech.style.visibility !== "hidden") said.add(words);
  }, ms);
}

/** Said is what was on the screen to its end: words cut short by scrolling on come again. */
function sayOnce(words, ms) {
  const isSaying = speech.classList.contains("on") && speech.textContent === words;
  if (!said.has(words) && !isSaying) say(words, ms);
}

/** Beside, above or below her, wherever it covers no words; nowhere if there is no such place. */
function placeSpeech(text) {
  if (!speech.classList.contains("on")) return;
  const { width: w, height: h } = speechSize;
  const gap = size / 2 + 8;
  const { x, y } = position;
  const places = [
    { x: x + gap, y: y - h / 2 },
    { x: x - gap - w, y: y - h / 2 },
    { x: x - w / 2, y: y - gap - h },
    { x: x - w / 2, y: y + gap },
  ];
  const isFree = (spot) =>
    spot.x > 6 && spot.x + w < width - 6 && spot.y > 6 && spot.y + h < visibleHeight - 6 &&
    !text.some((box) =>
      spot.x < box.right + 4 && spot.x + w > box.left - 4 &&
      spot.y < box.bottom + 4 && spot.y + h > box.top - 4);
  // On a phone she sways past the edge of a place all the time: her words stay on their side.
  if (!narrow || !places[speechSide] || !isFree(places[speechSide])) speechSide = places.findIndex(isFree);
  const place = places[speechSide];
  speech.style.visibility = place ? "" : "hidden";
  if (place) speech.style.transform = moveTo(place);
}

// ── what the duck does in each world ──

let position = null;
let velocity = { x: 0, y: 0 };
let current = -1; // the world she is in
let clock = 0; // seconds in motion
let enteredAt = 0;
let bloomedAt = 0;
let scannedAt = -Infinity;
let beamTop = 0;
let afloat = false;

function firstPlace() {
  if (!narrow) {
    return {
      x: width - (width * 0.04 + Math.min(width * 0.38, 560)) - size / 2,
      y: height * 0.59 - size / 2,
    };
  }
  if (visibleHeight <= 700) return { x: width / 2, y: boxes.cover[1].top - size / 2 };
  return { x: width - 64, y: 100 };
}

let lifted = -1;
function liftCover(index) {
  if (index === lifted) return;
  lifted = index;
  covers.forEach((cover, i) => cover.classList.toggle("lifted", i === index));
}

function layDown(card, i) {
  const { x, y, turn } = table[i];
  card.style.transform = `translate(${x}px, ${y}px) rotate(${turn}deg)`;
}

function playCard(i) {
  const card = cards[i];
  if (card.classList.contains("played")) return;
  card.classList.add("played");
  const { x, y, turn } = table[i];
  const from = `translate(${position.x}px, ${position.y}px)`;
  const over = `translate(${(position.x + x) / 2 + (i % 2 ? 60 : -60)}px, ${Math.min(position.y, y) - 60}px)`;
  const down = `translate(${x}px, ${y}px)`;
  card.animate(
    [
      { transform: `${from} rotate(-200deg) scale(0.25)`, offset: 0 },
      { transform: `${over} rotate(-70deg) scale(1.15)`, offset: 0.45 },
      { transform: `${down} rotate(${turn + 5}deg) scale(1.05)`, offset: 0.86 },
      { transform: `${down} rotate(${turn}deg)`, offset: 1 },
    ],
    { duration: 900, easing: "cubic-bezier(0.3, 0.6, 0.4, 1)" },
  );
}

/** For each world: where she wants to be, `t` seconds after she came. */
const wishes = {
  [RIDDLEWISP](t) {
    if (hinting && !next.hidden) {
      if (clock > HINT_AFTER_MS / 1000 + 1) sayOnce("Psst! This way.", 6000);
      const arrow = boxOf(next);
      return { x: arrow.x, y: arrow.top - size / 2 - 14 + 8 * Math.sin(clock * 3.4) };
    }
    if (!hasScrolled) return firstPlace();
    if (narrow) {
      const i = Math.floor(t / 3.4) % covers.length;
      liftCover(i);
      return { x: clamp(boxes.cover[i].x, size * 0.6, width - size * 0.6), y: boxes.cover[i].top - size * 0.52 };
    }
    const angle = t * 0.72 + 2.6;
    const x = boxes.covers.x + Math.cos(angle) * boxes.covers.width * 0.56;
    const y = boxes.covers.y + Math.sin(angle) * boxes.covers.height * 0.66 - 14;
    const distances = boxes.cover.map((cover) => Math.abs(cover.x - x));
    liftCover(distances.indexOf(Math.min(...distances)));
    return { x: Math.min(x, width - size * 0.55), y: Math.min(y, visibleHeight - size * 0.6) };
  },

  [DAILYPRESENT](t) {
    const bud = buds.findIndex((button) => !button.classList.contains("open"));
    if (bud < 0) {
      sayOnce("All yours!");
      const { right, top, height: tall } = boxes.bouquet;
      return narrow
        ? { x: width - size * 0.6, y: top + tall * 0.72 }
        : { x: right + size * 0.1, y: top + tall * 0.62 };
    }
    if (t > 0.3) sayOnce("Watch this.", 2200);
    const wish = { x: boxes.bud[bud].x + (narrow ? 0 : size * 0.1), y: boxes.bud[bud].y - size / 2 };
    const isThere = Math.hypot(position.x - wish.x, position.y - wish.y) < size * 0.6;
    if (isThere && t - bloomedAt > (narrow ? 1.15 : 1.05)) {
      bloomedAt = t;
      openBud(buds[bud]);
    }
    return wish;
  },

  [MULATSCHAK](t) {
    const played = Math.floor((t - 0.7) / (narrow ? 1 : 1.5));
    for (let i = 0; i <= Math.min(played, cards.length - 1); i++) playCard(i);
    if (played >= cards.length) sayOnce("My trick!");
    const above = boxes.figures.top - size * (narrow ? 0.28 : 0.62);
    const lowest = narrow ? worlds[MULATSCHAK].textBottom + size * 0.55 : size;
    return {
      x: (narrow ? 0.5 : 0.66) * width + Math.sin(t * 1.1) * width * (narrow ? 0.24 : 0.13),
      y: Math.max(above, lowest) + Math.sin(t * 2.2) * (narrow ? 5 : 16),
    };
  },

  [VERSO](t) {
    const { right, top, height: tall } = boxes.phone;
    const visible = Math.min(tall, visibleHeight - top - 30);
    const startled = t - scannedAt < 1.3;
    if (startled) {
      // On a phone she jumps down, where her words leave the scan's result readable.
      return narrow
        ? { x: Math.min(right + size * 0.5, width - size * 0.55), y: top + visible * 0.8 }
        : { x: Math.min(right + size * 1.5, width - size * 0.55), y: top + tall * 0.12 };
    }
    // On a phone she flies to the beam at first: nobody waits there until it finds her.
    const curious = narrow && scannedAt === -Infinity && t > 0.4;
    return {
      x: right + size * (narrow ? 0.3 : 0.42),
      y: curious ? Math.min(beamTop, top + visible * 0.8) : top + visible / 2 + Math.sin(t * 1.7) * 8,
    };
  },

  [POND]() {
    return { x: width / 2, y: pondLevel };
  },
};

function sweepBeam(t, settled) {
  const y = boxes.phone.height * (0.5 - 0.36 * Math.cos(clock * 1.75));
  beam.style.transform = `translateY(${px(y)})`;
  beamTop = boxes.phone.top + y;
  const hitsDuck = Math.abs(beamTop - position.y) < (narrow ? size / 2 : 7);
  if (current !== VERSO || !settled || !hitsDuck || t < 1 || t - scannedAt < 5.5) return;
  scannedAt = t;
  duck.classList.add("scanned");
  setTimeout(() => duck.classList.remove("scanned"), 700);
  sayOnce("Hey! I’m not a book.");
}

function restOnPond(t) {
  const onWater = current === POND && Math.abs(position.y - pondLevel) < 10;
  if (onWater && !afloat) {
    all(".ripples i").forEach((ripple, i) => {
      ripple.animate(
        [{ transform: "scale(0.2)", opacity: 0.9 }, { transform: "scale(1.5)", opacity: 0 }],
        { duration: 2600, delay: i * 600, easing: "ease-out", iterations: 3 },
      );
    });
  }
  afloat = onWater;
  if (onWater && t > 1.2) sayOnce("Good night.", 2200);
  if (onWater && t > 3.4) duck.classList.add("asleep");
}

// ── flying ──

let pointer = null;
let pointerMovedAt = 0;
const lean = { x: 0, y: 0 };

/** Moves `spot` out of every box of words, by the shortest way that stays on the screen. */
function avoidText(spot, text) {
  const NEVER = 1e4;
  const margin = size / 2;
  for (let pass = 0; pass < 3; pass++) {
    for (const box of text) {
      const left = spot.x - (box.left - margin);
      const right = box.right + margin - spot.x;
      const up = spot.y - (box.top - margin);
      const down = box.bottom + margin - spot.y;
      if (left <= 0 || right <= 0 || up <= 0 || down <= 0) continue;
      const ways = [
        [down, "y", 1],
        [right + (box.right + margin > width - margin ? NEVER : 0), "x", 1],
        [up + (box.top < size ? NEVER : 0), "y", -1],
        [narrow ? NEVER : left, "x", -1],
      ];
      const [distance, axis, sign] = ways.reduce((best, way) => (way[0] < best[0] ? way : best));
      spot[axis] += distance * sign;
    }
  }
}

/** Between two worlds she flies through a point that is clear of words in both. */
function wishBetween(from, opening, t) {
  const [x, y] = (narrow
    ? [[0.5, 0.74], [0.5, 0.72], [0.5, 0.72], [0.5, 0.6]]
    : [[0.6, 0.62], [0.56, 0.3], [0.62, 0.36], [0.5, 0.5]])[from];
  const via = { x: narrow ? x * width : Math.max(x * width, textEdge), y: y * visibleHeight };
  if (current === from) {
    if (narrow && position.y < worlds[from].textBottom) return via;
    const wish = wishes[from](t);
    const k = ease(clamp(opening / 0.3));
    return { x: mix(wish.x, via.x, k), y: mix(wish.y, via.y, k) };
  }
  const wish = wishes[from + 1](t);
  const k = ease(clamp((opening - 0.5) / 0.5));
  return { x: mix(via.x, wish.x, k), y: mix(via.y, wish.y, k) };
}

/** She waits when the mouse comes close, so that she can be clicked, and is curious from afar. */
function followPointer(wish, settled) {
  if (!pointer || !hasMouse.matches || current === POND || hinting) return 0;
  const x = pointer.x - position.x;
  const y = pointer.y - position.y;
  const distance = Math.hypot(x, y) || 1;
  if (distance < size * 1.15) {
    Object.assign(wish, position);
  } else if (distance < 460 && settled && clock - pointerMovedAt > 0.7 && current !== DAILYPRESENT) {
    const step = Math.min(distance - size * 1.3, 90);
    wish.x += (x / distance) * step;
    wish.y += (y / distance) * step;
  }
  return Math.sign(x);
}

function flyDuck(wish, dt, settled, t) {
  const { text, textBottom } = worlds[current];
  const look = followPointer(wish, settled);
  const waiting = narrow && current === RIDDLEWISP && !hasScrolled && !hinting;
  const edge = size * (narrow ? 0.45 : 0.5);
  wish.x = clamp(wish.x, edge, width - edge);
  if (!narrow) wish.y = clamp(wish.y, edge, visibleHeight - size * 0.45);
  if (!waiting) avoidText(wish, text);

  // On a phone the words fill the width: she leaves by the edge and comes back below them.
  const isAboveText = narrow && position.y < textBottom - 4;
  if (isAboveText && wish.y > textBottom) {
    if (position.x > width + size * 0.6) {
      position.y = wish.y;
      velocity.y = 0;
    } else {
      wish.x = width + size * 1.2;
      wish.y = position.y;
    }
  }

  const pull = narrow ? 46 : 70;
  const drag = narrow ? 12.5 : 12;
  for (const axis of ["x", "y"]) {
    velocity[axis] += ((wish[axis] - position[axis]) * pull - velocity[axis] * drag) * dt;
    position[axis] += velocity[axis] * dt;
  }
  if (!waiting && !(narrow && position.y < textBottom)) avoidText(position, text);

  const speed = Math.hypot(velocity.x, velocity.y);
  if (Math.abs(velocity.x) > 60) duck.classList.toggle("left", velocity.x < 0);
  else if (look && speed < 40) duck.classList.toggle("left", look < 0);
  const tilt = clamp(velocity.x * 0.03, -20, 20).toFixed(1);
  const stretch = (1 + clamp(speed / 5000, 0, 0.12)).toFixed(3);
  duck.style.transform = `${moveTo(position)} rotate(${tilt}deg) scale(${stretch})`;
  // When the beam catches her she jumps, but only a little: a tap still counts.
  const isStartled = t - scannedAt < 2;
  duck.classList.toggle("tappable", settled && (speed < 130 || isStartled));
}

/** Shows only this circle of a world; without a circle, all of it. */
function openCircle(element, circle) {
  const lens = element.parentElement;
  if (!circle) {
    lens.style.cssText = "";
    element.style.clipPath = element.style.translate = "";
    return;
  }
  const { x, y, radius } = circle;
  if (!hasLens) {
    element.style.clipPath = `circle(${px(radius)} at ${px(x)} ${px(y)})`;
    return;
  }
  const [left, top, r] = [x - radius, y - radius, radius].map(Math.round);
  lens.style.cssText = `inset: ${top}px auto auto ${left}px; width: ${2 * r}px; height: ${2 * r}px; border-radius: 50%`;
  element.style.translate = `${-left}px ${-top}px`;
}

/** The world after `from` opens as a circle around the duck; `opening` runs from 0 to 1. */
function openWorld(from, opening, isStill) {
  // The world before must be painted by the time the reader has scrolled back to its opening. So it
  // is there while the page moves, and close to that point always.
  const needsLast = !opening && (!isStill || scrolled - startOf[from] < 0.12);
  const light = opening ? ease(clamp((opening - 0.16) / 0.84)) : 0;
  worlds.forEach((world, i) => {
    const isOpening = i === from + 1 && light > 0;
    world.element.classList.toggle("buried", i < (needsLast ? from - 1 : from));
    world.element.classList.toggle("far", i > from + 1);
    set(world, "--out", i === from ? light.toFixed(3) : 0);
    if (!isOpening) {
      openCircle(world.element, i > from ? { x: 0, y: 0, radius: 0 } : null);
      set(world, "--in", i <= from ? 1 : 0);
      return;
    }
    const { x, y } = position;
    const farthest = Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) + 30;
    const radius = light * farthest;
    openCircle(world.element, { x, y, radius });
    set(world, "--in", ease(clamp(light * 1.25)).toFixed(3));
    ring.style.transform = `${moveTo(position)} scale(${(radius / ringRadius).toFixed(3)})`;
  });
  ring.style.opacity = light < 0.06 ? light / 0.06 : clamp((1 - light) * 3);
}

function enter(world) {
  current = world;
  enteredAt = clock;
  bloomedAt = 0;
  scannedAt = -Infinity;
  afloat = false;
  liftCover(-1);
  clearTimeout(speechTimer);
  speech.classList.remove("on");
  duck.classList.remove("asleep");
  duck.setAttribute("aria-label", world === POND ? "Wake the duck and go back to the top" : "Next product");
}

function leanTowardsPointer(world) {
  if (!pointer || !hasMouse.matches) return;
  lean.x = mix(lean.x, (pointer.x / width) * 2 - 1, 0.06);
  lean.y = mix(lean.y, (pointer.y / height) * 2 - 1, 0.06);
  set(world, "--pointer-x", lean.x.toFixed(3));
  set(world, "--pointer-y", lean.y.toFixed(3));
}

let frameRequest = 0;
let lastFrame = 0;
let scrolled = 0; // follows the real scroll position softly, in screen heights
let drawn = -1;
let stale = true;

function frame(now) {
  frameRequest = requestAnimationFrame(frame);
  const dt = clamp((now - lastFrame) / 1000, 0.001, 0.05);
  lastFrame = now;
  clock += dt;

  const target = clamp(scrollY / height, 0, LENGTH);
  scrolled = Math.abs(target - scrolled) < 0.0004 ? target : mix(scrolled, target, 1 - Math.exp(-dt / 0.09));
  const from = startOf.filter((start) => scrolled >= start).length - 1;
  const opening = from < POND ? clamp((scrolled - startOf[from] - STAY[from]) / OPENING) : 0;
  const settled = opening === 0;
  const nearest = opening > 0.5 ? from + 1 : from;
  if (nearest !== current) enter(nearest);
  const t = clock - enteredAt;

  flyDuck(settled ? wishes[from](t) : wishBetween(from, opening, t), dt, settled, t);
  // While a world opens, the circle follows the duck even when the page stands still.
  if (stale || !settled || scrolled !== drawn) {
    openWorld(from, opening, scrolled === target);
    drawn = scrolled;
    stale = false;
  }
  leanTowardsPointer(worlds[from]);
  if (from >= MULATSCHAK) sweepBeam(t, settled);
  restOnPond(t);
  placeSpeech(worlds[current].text);
}

// ── after 20 seconds without a touch everything stands still ──

let restTimer;

function stop() {
  cancelAnimationFrame(frameRequest);
  frameRequest = 0;
}

function wake() {
  if (!flying) return;
  root.classList.remove("resting");
  if (!frameRequest) {
    lastFrame = performance.now();
    frameRequest = requestAnimationFrame(frame);
  }
  clearTimeout(restTimer);
  restTimer = setTimeout(() => {
    stop();
    root.classList.add("resting");
  }, REST_AFTER_MS);
}

for (const type of ["scroll", "pointerdown", "keydown", "wheel", "touchstart"]) {
  addEventListener(type, wake, { passive: true });
}
addEventListener("pointermove", (event) => {
  if (!flying) return;
  const origin = stage.getBoundingClientRect();
  pointer = { x: event.clientX - origin.left, y: event.clientY - origin.top };
  pointerMovedAt = clock;
  wake();
}, { passive: true });
root.addEventListener("pointerleave", () => { pointer = null; });
document.addEventListener("visibilitychange", () => (document.hidden ? stop() : wake()));

duck.addEventListener("click", ({ clientX, clientY }) => {
  // Her tail hangs over the bud she is about to open: a tap down there is meant for the bud.
  const { top, height: tall } = duck.getBoundingClientRect();
  const bud = current === DAILYPRESENT && clientY > top + tall * 0.65 &&
    document.elementsFromPoint(clientX, clientY).find((element) => buds.includes(element));
  if (bud && !bud.disabled) return openBud(bud);
  if (current !== POND) return goTo(current + 1);
  duck.classList.remove("asleep");
  said.add("Good night."); // or it would cut her off
  say("Again? Follow me!", 2600);
  goTo(RIDDLEWISP);
});

// Tabbing to a link in a world that is still closed opens that world.
stage.addEventListener("focusin", ({ target }) => {
  if (!flying || !target.matches(":focus-visible")) return;
  const world = worlds.findIndex(({ element }) => element.contains(target));
  if (world >= 0 && world !== current) scrollTo({ top: restingPlace(world), behavior: "instant" });
});

staysPlain.addEventListener("change", layout);
let laidOutWidth = innerWidth;
function layoutAgain() {
  laidOutWidth = innerWidth;
  const world = flying ? null : plainWorld;
  layout();
  if (flying || world === null) return;
  // Plain before and after: the lines wrap anew, and another world may have slid into view.
  notePlainWorld();
  if (plainWorld !== world) worlds[world].element.scrollIntoView({ behavior: "instant" });
  plainWorld = world;
}
addEventListener("resize", () => {
  // A phone's toolbar changes the window's height all the time; only a real change counts.
  const sameHeight = flying ? stage.clientHeight === height : !hasMouse.matches;
  if (innerWidth !== laidOutWidth || !sameHeight) layoutAgain();
});

// ── the pause button: the plain page, for whoever wants it to hold still ──

function showPause() {
  root.classList.toggle("paused", paused);
  pause.setAttribute("aria-label", paused ? "Play motion" : "Pause motion");
  const hadFocus = pause === document.activeElement;
  pause.hidden = staysPlain.matches || !(flying || paused);
  if (!hadFocus || !pause.hidden) return;
  const heading = one("h2", worlds[plainWorld].element);
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

// The choice belongs to the tab's history entry: it survives a reload, but not a new visit.
const keepPaused = () => history.replaceState({ ...history.state, paused }, "");
addEventListener("hashchange", keepPaused);

addEventListener("keydown", ({ key }) => {
  if (key === "Escape" && pause.matches(":hover, :focus-visible")) pause.classList.add("quiet");
});
for (const type of ["pointerleave", "blur"]) {
  pause.addEventListener(type, () => pause.classList.remove("quiet"));
}

pause.addEventListener("click", () => {
  paused = !paused;
  keepPaused();
  layout();
});

layout();
document.fonts.ready.then(layout);

// Larger text or wider spacing, set while the page is open, moves the words without a resize.
const textSizes = new ResizeObserver(layoutAgain);
for (const text of all(".world .text")) textSizes.observe(text);
