import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { useLanguage } from '../../contexts/LanguageContext';
import { cityLabel } from '../../data/placeNames';
import Globe from 'globe.gl';
import { MeshPhongMaterial, Color, TOUCH, BufferGeometry, Float32BufferAttribute, LineBasicMaterial, LineSegments } from 'three';
import { geoDistance, geoCentroid, geoEquirectangular, geoStream } from 'd3-geo';
import { feature, mesh } from 'topojson-client';

/**
 * The search globe drawn in WebGL (test: ?globe=3d). It only draws and reports
 * clicks: SearchGlobe keeps every state, panel and control, and calls the
 * handle below to fly or zoom. TORA's look, not a copy: solid countries with
 * fine borders (hover lifts one, the selection turns crimson), low crimson
 * member pins sized by how many members a city has. Travelling shows the
 * destinations as the same dots — no route lines, which turn to noise at scale.
 *
 * Like the 2D globe it only draws while something moves: idle, the render
 * loop pauses (phones keep their battery and their touch responsiveness).
 *
 * Cities are flat HTML dots, the same size on screen at any zoom (a 3D disc
 * the size of a city covered half of Japan close up). Cities closer together
 * than the zoom can separate merge into one dot with their total, and split
 * as you approach. Borders are one line layer just above the land (outlines
 * drawn at the land's own height fought it for pixels and shimmered), and
 * close in both switch to the 1:50m atlas.
 */
const CRIMSON = '#ff3366';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const WORLD_ALT = 2.3; // camera distance for the whole globe (globe radii)
const IDLE_MS = 1500; // still this long (no spin, no arcs) → stop rendering
const SETTLE_MS = 200; // still this long after a gesture → regroup the dots, change atlas
const FACING = (70 * Math.PI) / 180; // a city name shows within ~70° of the view centre
const LAND_ALT = 0.006;
const LINE_ALT = 0.0075; // borders sit just above the land, never in it
const DOT_ALT = 0.009;
// OrbitControls turns 2π × rotateSpeed per screen height; a screen height
// shows 2 × alt × tan(fov/2) radians of surface, so this keeps it 1:1 (fov 50°).
const GRAB = Math.tan((25 * Math.PI) / 180) / Math.PI;
const MIN_ALT = 0.035; // closest camera: ~200 km across, so neighbouring cities separate
const DETAIL_ALT = 0.6; // closer than this, the 1:50m atlas
const DETAIL_REACH = (35 * Math.PI) / 180; // …for the countries within this of the view centre
const LABELS = 14; // names shown for the biggest dots…
const ALL_NAMES_ALT = 0.35; // …and for every dot once this close
const dotSize = (count) => Math.round(8 + Math.min(count, 30) * 0.25);
// Two cities merge when nearer than this many degrees at the current zoom.
const mergeDeg = (alt) => Math.max(0.05, alt * 2.2);

// Greedy clustering, biggest first: each city joins the first dot within reach.
function cluster(items, alt) {
  const reach = (mergeDeg(alt) * Math.PI) / 180;
  const out = [];
  for (const it of [...items].sort((a, b) => b.count - a.count)) {
    const hit = out.find((c) => c.locked === !!it.locked && geoDistance(c.coord, it.coord) < reach);
    if (hit) { hit.members.push(it); hit.count += it.count; } else out.push({ coord: it.coord, members: [it], count: it.count, locked: !!it.locked });
  }
  return out;
}

// A tap that opens the members sheet on pointerup is followed by the
// browser's synthetic click at the same spot, which lands on the sheet's dim
// backdrop and closes it at once (the phone "list never comes out" bug).
// Swallow exactly that one click, as the 2D globe does.
const swallowNextClick = () => {
  const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 400);
};

// Borders and coasts of a whole atlas as ONE object. The library's own path
// layer draws every line by itself: 1600 draws a frame close in, which made
// zooming stutter on phones. `coords(lat, lng, alt)` is the globe's getCoords.
const borderLines = (lines, coords) => {
  const at = [];
  const point = (lng, lat) => coords(lat, lng, LINE_ALT);
  for (const line of lines) {
    let from = null; // where the line has got to
    for (let i = 1; i < line.length; i++) {
      const [x0, y0] = line[i - 1]; const [x1, y1] = line[i];
      if (Math.abs(x1 - x0) > 180) { from = null; continue; } // the seam at the date line
      // Long straight borders bend with the globe instead of cutting under it.
      const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2) || 1;
      if (!from) from = point(x0, y0);
      for (let k = 1; k <= steps; k++) {
        const to = point(x0 + ((x1 - x0) * k) / steps, y0 + ((y1 - y0) * k) / steps);
        at.push(from.x, from.y, from.z, to.x, to.y, to.z);
        from = to;
      }
    }
  }
  const obj = new LineSegments(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(at, 3)),
    new LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.2, depthWrite: false }));
  obj.raycast = () => {}; // a tap on a border is a tap on the country
  return obj;
};

// A shape across the date line (Russia) sent the library down its slow path:
// 5 seconds frozen on the detailed one, whenever Seoul, Beijing or Moscow came
// close. Cut at 180° it takes the fast path, whose cost still grows much faster
// than the coastline: long ones are cut in strips too. The pieces meet unseen.
const flat = geoEquirectangular().scale(180 / Math.PI).translate([0, 0]).precision(0);
const STRIP = 20; // degrees of longitude
const LONG_RING = 1000; // points
const cutPolygon = (rings) => {
  if (rings.length > 1) return [rings];
  const [ring] = rings;
  const crosses = ring.some(([x], i) => i && Math.abs(x - ring[i - 1][0]) > 180);
  if (!crosses && ring.length < LONG_RING) return [rings];
  const out = [];
  const collect = {
    polygonStart() {}, polygonEnd() {},
    lineStart() { out.push([]); },
    point(x, y) { out[out.length - 1].push([x, -y]); },
    lineEnd() { const piece = out[out.length - 1]; piece.push(piece[0]); },
  };
  const wide = ring.length < LONG_RING ? 360 : STRIP;
  const lngs = ring.map(([x]) => x);
  const [west, east] = crosses ? [-180, 180] : [Math.min(...lngs), Math.max(...lngs)];
  for (let x = -180; x < 180; x += wide) if (x <= east && x + wide >= west) geoStream({ type: 'Polygon', coordinates: rings }, flat.clipExtent([[x, -90], [x + wide, 90]]).stream(collect));
  return out.map((piece) => [piece]);
};
const POLAR = 'Antarctica'; // round the pole: cannot be cut, and stays coarse
const shapes = new WeakMap(); // the library rebuilds a shape whose coordinates are a new object
const shapeOf = (f) => {
  if (!shapes.has(f)) {
    const { type, coordinates } = f.geometry;
    shapes.set(f, f.properties?.name === POLAR ? f.geometry
      : { type: 'MultiPolygon', coordinates: (type === 'Polygon' ? [coordinates] : coordinates).flatMap(cutPolygon) });
  }
  return shapes.get(f);
};
const pointsIn = (f) => f.geometry.coordinates.flat(f.geometry.type === 'Polygon' ? 1 : 2).length;
const SWAP_POINTS = 1500; // detailed coastline built in one go, then a breath

let detailAtlas = null; // { byName, lines } once the 1:50m atlas is in
const loadDetailAtlas = () => (detailAtlas ? Promise.resolve(detailAtlas)
  : import('world-atlas/countries-50m.json').then(({ default: w }) => {
    const land = feature(w, w.objects.countries).features;
    detailAtlas = { byName: new Map(land.map((f) => [f.properties?.name, f])), lines: mesh(w, w.objects.countries).coordinates };
    return detailAtlas;
  }));
const COARSE = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

const Globe3DStage = forwardRef(({ land, lines, cities, zones, lockedHubs, selectedKey, selectedFeature, initialCoord, onCity, onCountry, onZone, onLocked }, ref) => {
  const { language } = useLanguage();
  const elRef = useRef(null);
  const gRef = useRef(null);
  const hoverRef = useRef(null);
  // Selected countries by name: the same country is a different shape object
  // in the coarse and the detailed atlas.
  const selRef = useRef({ key: selectedKey, names: new Set() });
  const povRef = useRef({ lat: 0, lng: 0 });
  const itemsRef = useRef([]); // cities + locked hubs, before clustering
  const altRef = useRef(null); // altitude the dots were last clustered at
  const settleRef = useRef(() => {});
  const wakeRef = useRef(() => {});
  const repaintRef = useRef(() => {});
  const handlers = useRef({});
  handlers.current = { onCity, onCountry, onZone, onLocked };

  const fly = (g, pov, ms) => { wakeRef.current(ms); g.pointOfView(pov, ms); settleRef.current(ms); };
  useImperativeHandle(ref, () => ({
    // Mobile: aim a little south so the place sits above the bottom sheet.
    flyTo(lng, lat, sheetBelow) {
      const g = gRef.current; if (!g) return;
      g.controls().autoRotate = false;
      const alt = Math.min(g.pointOfView().altitude, 1.1);
      fly(g, { lat: sheetBelow ? lat - 12 * alt : lat, lng, altitude: alt }, 900);
    },
    zoomBy(f) {
      const g = gRef.current; if (!g) return;
      const pov = g.pointOfView();
      fly(g, { ...pov, altitude: Math.max(MIN_ALT, Math.min(4, pov.altitude * f)) }, 300);
    },
  }), []);

  // Build once.
  useEffect(() => {
    const el = elRef.current;
    const isSel = (f) => selRef.current.names.has(f.properties?.name);
    let notACountryTap = false; // this press began on a dot or a name, or had two fingers
    const g = Globe({ rendererConfig: { antialias: true, alpha: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' } })(el)
      .backgroundColor('rgba(0,0,0,0)')
      .showAtmosphere(false)
      .showGraticules(false)
      .globeMaterial(new MeshPhongMaterial({ color: new Color('#0c0c15'), emissive: new Color('#05050a'), shininess: 6 }))
      // Countries as solid, slightly raised shapes with hairline borders: each
      // one readable at a glance. Hover lifts it; the selection turns crimson.
      .polygonsData(land)
      .polygonGeoJsonGeometry(shapeOf)
      // No sides: see-through ones are still drawn, twice each, every frame.
      .polygonSideColor(() => false)
      .polygonStrokeColor(() => false)
      .polygonsTransitionDuration(180)
      // Touch: no hover colour (a passing finger tinted every country it
      // crossed); only the tapped one turns crimson.
      .onPolygonHover(COARSE ? null : (f) => {
        if ((f || null) === hoverRef.current) return;
        hoverRef.current = f || null;
        el.style.cursor = f ? 'pointer' : 'grab';
        paintLand();
      })
      .onPolygonClick((f) => { if (notACountryTap) return; swallowNextClick(); handlers.current.onCountry?.(f); })
      // Names are HTML, not 3D text: crisp and the same size at any zoom.
      .htmlLat((l) => l.coord[1]).htmlLng((l) => l.coord[0]).htmlAltitude((l) => l.alt)
      .htmlElement((l) => {
        const b = document.createElement('button');
        b.type = 'button';
        if (l.zone) {
          b.textContent = l.text;
          b.style.cssText = 'pointer-events:auto;cursor:pointer;transform:translate(-50%,-50%);padding:4px 11px;border-radius:12px;border:1px solid rgba(255,51,102,.85);background:rgba(7,7,9,.88);color:#fff;font:700 11px Inter,sans-serif;white-space:nowrap';
          b.__open = () => handlers.current.onZone?.(l.ref);
        } else {
          const size = dotSize(l.count);
          // The button is a finger-sized target around a small dot.
          const hit = Math.max(size, COARSE ? 36 : 24);
          b.title = l.locked ? `${l.text} · Premium` : l.text;
          b.style.cssText = `pointer-events:auto;cursor:pointer;position:relative;width:${hit}px;height:${hit}px;padding:0;border:0;background:none;transform:translate(-50%,-50%);display:flex;align-items:center;justify-content:center;-webkit-tap-highlight-color:transparent`;
          b.dataset.dot = '1';
          const dot = document.createElement('span');
          dot.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;display:flex;align-items:center;justify-content:center;font:700 10px Inter,sans-serif;color:#fff;border:1.5px solid rgba(4,4,9,.85);box-shadow:0 0 0 3px rgba(255,51,102,.18);pointer-events:none`;
          b.appendChild(dot);
          if (l.showName) {
            const n = document.createElement('span');
            n.textContent = l.text;
            n.style.cssText = `position:absolute;left:${hit / 2 + size / 2 + 4}px;top:50%;transform:translateY(-50%);color:rgba(255,255,255,.9);font:600 12px Inter,sans-serif;white-space:nowrap;pointer-events:none;text-shadow:0 0 3px #040409,0 0 3px #040409`;
            b.appendChild(n);
          }
          b.__open = () => {
            // A tap always opens a list: a merged dot opens its biggest city
            // (the flight to it brings the camera close enough to split the rest).
            if (l.locked) handlers.current.onLocked?.(l.members[0].name);
            else handlers.current.onCity?.(l.members[0].ref);
          };
          l.paint = () => {
            const sel = l.members.some((m) => m.ref?.key && m.ref.key === selRef.current.key);
            dot.style.background = l.locked ? 'rgba(255,255,255,0.28)' : sel ? '#ffffff' : CRIMSON;
            dot.style.color = sel ? '#040409' : '#fff';
          };
          l.paint();
        }
        // Taps open through the press handling below: phones never get a click
        // here. This one is for the keyboard.
        b.onclick = (e) => { e.stopPropagation(); b.__open(); };
        b.__coord = l.coord;
        return b;
      })
      // The library hides names behind the globe; names near the horizon would
      // still pile up along the edge, so they also need to face the camera.
      .htmlElementVisibilityModifier((b, inFront) => {
        const { lat, lng } = povRef.current;
        b.style.visibility = inFront && geoDistance(b.__coord, [lng, lat]) < FACING ? 'visible' : 'hidden';
      })
      .htmlTransitionDuration(0);
    const borders = { coarse: borderLines(lines || [], g.getCoords), detail: null };
    g.scene().add(borders.coarse);
    g.renderer().setPixelRatio(Math.min(window.devicePixelRatio || 1, COARSE ? 1.5 : 2));

    // Land colours: graphite, a lighter hover, crimson for the selection.
    // New accessor functions each time: the library only re-colours on a new function.
    function paintLand() {
      g.polygonCapColor((f) => (isSel(f) ? 'rgba(255,51,102,0.55)' : f === hoverRef.current ? '#34344a' : '#23232f'))
        .polygonAltitude((f) => (f === hoverRef.current || isSel(f) ? 0.012 : LAND_ALT));
    }
    const paintPins = () => { for (const l of g.htmlElementsData()) l.paint?.(); };
    paintLand(); paintPins();

    // Dots regroup when the zoom has changed enough to matter; close in, the
    // detailed atlas replaces the coarse one (once, loaded on first need).
    // Detailed shapes only for the countries near the view, nearest first and a
    // few at a time: built all together they froze the globe. A new gesture
    // stops the rest until it is still again. Far out, back to the coarse ones.
    const centroids = new Map(land.map((f) => [f, geoCentroid(f)]));
    const detailed = new Set(); // features of `land` now shown with their 1:50m shape
    let landTimer = 0;
    const refreshLand = (alt) => {
      clearTimeout(landTimer);
      const { lat, lng } = g.pointOfView();
      const away = (f) => geoDistance(centroids.get(f), [lng, lat]);
      const near = alt < DETAIL_ALT && detailAtlas
        ? land.filter((f) => away(f) < DETAIL_REACH && f.properties?.name !== POLAR && detailAtlas.byName.has(f.properties?.name)).sort((a, b) => away(a) - away(b))
        : [];
      const missing = near.filter((f) => !detailed.has(f));
      const stale = [...detailed].filter((f) => !near.includes(f));
      if (!missing.length && !stale.length) return;
      if (near.length && !borders.detail) { // long enough for a task of its own
        borders.detail = borderLines(detailAtlas.lines, g.getCoords);
        borders.detail.visible = false;
        g.scene().add(borders.detail);
        landTimer = setTimeout(refreshLand, 0, alt);
        return;
      }
      stale.forEach((f) => detailed.delete(f));
      hoverRef.current = null;
      if (borders.detail) borders.detail.visible = !!near.length;
      borders.coarse.visible = !near.length;
      const step = () => {
        for (let left = SWAP_POINTS; missing.length && left > 0;) {
          const f = missing.shift();
          detailed.add(f);
          left -= pointsIn(detailAtlas.byName.get(f.properties?.name));
        }
        g.polygonsData(land.map((f) => (detailed.has(f) ? detailAtlas.byName.get(f.properties?.name) : f)));
        wake(600);
        if (missing.length) landTimer = setTimeout(step, 40);
      };
      paintLand(); step();
    };
    const recluster = () => {
      const alt = g.pointOfView().altitude;
      if (alt < DETAIL_ALT && !detailAtlas) {
        // With fingers down, their lift settles.
        loadDetailAtlas().then(() => { if (gRef.current === g && !fingers.size) settle(); }).catch(() => {});
      }
      else refreshLand(alt);
      const prev = altRef.current;
      if (prev && Math.abs(Math.log(alt / prev)) < 0.2) return;
      altRef.current = alt;
      buildDots();
    };
    repaintRef.current = () => { paintLand(); paintPins(); };

    // Render only while something moves: spinning, arcs, a drag or a flight.
    let hidden = false;
    let idleTimer = 0;
    const c = g.controls();
    const wake = (ms = 0) => {
      if (hidden) return;
      g.resumeAnimation();
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { if (!c.autoRotate) g.pauseAnimation(); }, ms + IDLE_MS);
    };
    wakeRef.current = wake;
    c.autoRotate = !initialCoord; c.autoRotateSpeed = 0.35;
    // Move like the 2D globe: the place under the finger follows the finger
    // and the globe stops when it's let go (no fling).
    c.enableDamping = false;
    c.minDistance = g.getGlobeRadius() * (1 + MIN_ALT);
    c.maxDistance = g.getGlobeRadius() * (1 + 4);
    let byTouch = COARSE;
    const calibrate = () => {
      const alt = g.pointOfView().altitude;
      c.rotateSpeed = alt * GRAB; // the library sets alt × 0.3, about twice too fast
      // Fingers: 1:1, the two places stay under them. The controls scale the
      // distance to the centre of the globe, not the altitude.
      c.zoomSpeed = byTouch ? alt / (1 + alt) : Math.min(1, Math.sqrt(alt) * 0.6);
    };
    calibrate();
    // Regrouping dots and swapping the atlas takes long enough to stall a
    // zoom (a trackpad ends a gesture at every tick): wait until it is still.
    let settleTimer = 0;
    let flyingUntil = 0;
    const settle = (flight = 0) => {
      if (flight) flyingUntil = Date.now() + flight;
      clearTimeout(settleTimer); clearTimeout(landTimer); // recluster picks up what is missing
      settleTimer = setTimeout(recluster, Math.max(flyingUntil - Date.now(), 0) + SETTLE_MS);
    };
    settleRef.current = settle;
    c.addEventListener('start', () => {
      c.autoRotate = false; wake(); clearTimeout(settleTimer); clearTimeout(landTimer);
      // Fingers win over a flight still under way.
      if (Date.now() < flyingUntil) { flyingUntil = 0; g.pointOfView(g.pointOfView(), 0); }
    });
    c.addEventListener('end', () => { wake(); settle(); });
    // Two fingers zoom and move the globe together, as on any map.
    c.touches.TWO = TOUCH.DOLLY_ROTATE;
    c.addEventListener('change', () => { calibrate(); povRef.current = g.pointOfView(); });
    el.addEventListener('pointermove', () => wake()); // hover highlights need frames
    // Dots and names lie beside the canvas the controls listen to: a finger or
    // a wheel that landed on one never moved the globe, and a pinch with one
    // finger there froze it. The controls listen to the box around both.
    const box = g.renderer().domElement.parentElement;
    c.connect(box);
    g.renderer().domElement.style.cursor = ''; // connect() set one, over ours
    // A press that ends where it began, alone, is a tap on that dot.
    const fingers = new Set();
    let press = null; // { x, y, name }
    const onDown = (e) => {
      if (!e.isTrusted) return; // our own, below
      if (e.isPrimary) fingers.clear(); // a lift the page never heard of
      fingers.add(e.pointerId);
      byTouch = e.pointerType === 'touch'; calibrate();
      const name = e.target.closest?.('button');
      const alone = fingers.size === 1;
      press = alone && name && e.button === 0 && !e.ctrlKey ? { x: e.clientX, y: e.clientY, name } : null;
      notACountryTap = !alone || !!name;
      // The moves keep coming even if the dots are regrouped under the finger.
      if (name) try { box.setPointerCapture(e.pointerId); } catch { /* already lifted */ }
    };
    const onUp = (e) => {
      if (!e.isTrusted || !fingers.delete(e.pointerId)) return;
      // A dot replaced meanwhile would open the members it had before.
      if (press?.name.isConnected && e.type === 'pointerup' && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 10) {
        swallowNextClick(); press.name.__open();
      }
      // The library follows one pointer: after a pinch (or a cancelled touch)
      // it still believed a drag was on and ignored the next tap. Close it.
      if (!fingers.size && (notACountryTap || e.type === 'pointercancel')) {
        notACountryTap = true;
        c.enabled = false; // for the library alone, not the controls
        for (const type of ['pointerdown', 'pointerup']) box.dispatchEvent(new PointerEvent(type, { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId, pointerType: e.pointerType }));
        c.enabled = true;
      }
    };
    el.addEventListener('pointerdown', onDown, { capture: true });
    el.addEventListener('wheel', () => { byTouch = false; calibrate(); }, { capture: true, passive: true });
    document.addEventListener('pointerup', onUp, { capture: true });
    document.addEventListener('pointercancel', onUp, { capture: true });
    // iOS Safari ignores user-scalable=no: a pinch that starts on a dot or a
    // name zoomed the whole page (search bar gone, no easy way back).
    const noPageZoom = (e) => e.preventDefault();
    el.addEventListener('gesturestart', noPageZoom);
    el.addEventListener('gesturechange', noPageZoom);

    // Narrow phone screens need the camera further back to show the sphere's edge.
    const near = el.clientWidth < 600 ? 2.2 : 1.5;
    g.pointOfView(initialCoord ? { lat: initialCoord[1], lng: initialCoord[0], altitude: near } : { lat: 30, lng: 15, altitude: WORLD_ALT }, 0);
    povRef.current = g.pointOfView();
    gRef.current = g;
    wake();

    // Size to the stage; a hidden keep-mounted tab stops rendering entirely.
    const ro = new ResizeObserver(() => {
      const { width, height } = el.getBoundingClientRect();
      hidden = width < 10 || height < 10;
      if (hidden) { g.pauseAnimation(); return; }
      g.width(width).height(height); wake();
    });
    ro.observe(el);
    return () => {
      document.removeEventListener('pointerup', onUp, { capture: true });
      document.removeEventListener('pointercancel', onUp, { capture: true });
      clearTimeout(settleTimer); clearTimeout(landTimer); ro.disconnect(); clearTimeout(idleTimer); g.pauseAnimation();
      g._destructor?.(); g.renderer().dispose(); el.innerHTML = ''; gRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dots + names: member cities (with this view's role counts) and, for FREE
  // members, dim Premium hubs; zone badges on top.
  const zonesRef = useRef([]);
  const buildDots = () => {
    const g = gRef.current; if (!g) return;
    const alt = g.pointOfView().altitude;
    const groups = cluster(itemsRef.current, alt);
    // Names for the biggest dots, each kept clear of the names already placed.
    const sep = (mergeDeg(alt) * 3 * Math.PI) / 180;
    const named = new Set();
    for (const c of groups) {
      if (c.locked || named.size >= LABELS) continue;
      if ([...named].every((n) => geoDistance(n.coord, c.coord) > sep)) named.add(c);
    }
    g.htmlElementsData([
      ...groups.map((c) => ({
        ...c,
        text: c.members.length > 1 ? `${c.members[0].label} +${c.members.length - 1}` : c.members[0].label,
        showName: named.has(c) || (alt < ALL_NAMES_ALT && !c.locked && [...named].every((n) => n === c || geoDistance(n.coord, c.coord) > sep / 3)),
        alt: DOT_ALT,
      })),
      ...zonesRef.current,
    ]);
    wakeRef.current();
  };
  useEffect(() => {
    const g = gRef.current; if (!g) return;
    itemsRef.current = [
      ...cities.filter((ct) => ct._cnt > 0).map((ct) => ({ ref: ct, name: ct.name, label: cityLabel(ct.name, language), coord: ct.coord, count: ct._cnt })),
      ...lockedHubs.map((h) => ({ ref: h, name: h.name, label: cityLabel(h.name, language), coord: h.coord, count: 0, locked: true })),
    ];
    zonesRef.current = zones.filter((z) => z._cnt > 0).map((z) => ({ ref: z, zone: true, coord: z.coord, text: `${z.name} · ${z._cnt}`, alt: 0.02 }));
    altRef.current = g.pointOfView().altitude;
    buildDots();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cities, zones, lockedHubs, language]);

  // Selection: the city's pin turns white, the country (or a zone's countries)
  // crimson. Only the colours are refreshed, not the pins or names.
  useEffect(() => {
    const g = gRef.current; if (!g) return;
    const list = selectedFeature?.features || (selectedFeature ? [selectedFeature] : []);
    selRef.current = { key: selectedKey, names: new Set(list.map((f) => f.properties?.name)) };
    repaintRef.current();
    wakeRef.current();
  }, [selectedKey, selectedFeature]);

  // isolate: the dots carry z-indexes of their own and showed through the open sheet.
  return <div ref={elRef} className="absolute inset-0 isolate touch-none" style={{ cursor: 'grab' }} />;
});

Globe3DStage.displayName = 'Globe3DStage';
export default Globe3DStage;
