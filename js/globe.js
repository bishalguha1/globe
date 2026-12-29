/* ঘূর্ণায়মান গ্লোব — d3 অর্থোগ্রাফিক প্রজেকশন, ক্যানভাসে আঁকা
   টেনে ঘোরানো, স্ক্রল/পিঞ্চ করে জুম, দেশে ক্লিক করলে সেখানে যাওয়া */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const G = window.GL_GEO, LB = window.GL_LABELS;
  const canvas = $('#globe'), ctx = canvas.getContext('2d');
  const starCv = $('#stars'), sctx = starCv.getContext('2d');
  const FONT = '"Bn1", "Hind Siliguri", "Noto Sans Bengali", sans-serif';
  const RAD = Math.PI / 180, EARTH_KM = 6371;

  /* ---------- ডেটা ---------- */
  const cObj = G.countries.objects[Object.keys(G.countries.objects)[0]];
  const features = topojson.feature(G.countries, cObj).features;
  const borders = topojson.mesh(G.countries, cObj, (a, b) => a !== b);
  const coast = topojson.mesh(G.countries, cObj, (a, b) => a === b);
  const lObj = G.lakes.objects[Object.keys(G.lakes.objects)[0]];
  const lakes = topojson.feature(G.lakes, lObj);
  const CI = LB.countries;
  const CONT = { AS: '#f0a35e', EU: '#6ea6dc', AF: '#efc94c', NA: '#79c173', SA: '#c486d4', OC: '#4fbfb2', AN: '#e9eef4' };

  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
  function shade(hex, t) { // t: -1..1 (কালো..সাদা)
    const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    const m = t < 0 ? 0 : 255, k = Math.abs(t);
    r = Math.round(r + (m - r) * k); g = Math.round(g + (m - g) * k); b = Math.round(b + (m - b) * k);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  features.forEach(f => {
    const id = f.properties.id, info = CI[id];
    const base = CONT[(info && info[4]) || 'AN'] || '#d9d2c3';
    const v = ((hash(id) % 7) - 3) / 3; // -1..1
    f.fill = id === 'BGD' ? '#2fa36b' : shade(base, v * 0.16 + 0.12);
    f.hoverFill = id === 'BGD' ? '#3fbf80' : shade(base, 0.45);
    f.bounds = d3.geoBounds(f);
  });
  const byId = Object.fromEntries(features.map(f => [f.properties.id, f]));

  // দূর থেকে দেখার সময় সরলীকৃত সীমানা (দ্রুত আঁকার জন্য), কাছে গেলে পূর্ণ বিবরণ
  features.forEach(f => {
    f.cen = d3.geoCentroid(f); let r = 0;
    (function walk(a) { if (typeof a[0] === 'number') { const d = d3.geoDistance(a, f.cen); if (d > r) r = d; } else a.forEach(walk); })(f.geometry.coordinates);
    f.rad = r;
  });
  const topoP = topojson.presimplify(JSON.parse(JSON.stringify(G.countries)));
  const oP = topoP.objects[Object.keys(topoP.objects)[0]];
  const LOD = [];
  function lod(S) {
    const lvl = Math.max(0, Math.min(5, Math.floor(Math.log2(S / base) + 0.5)));
    if (lvl >= 5) return { feats: features, borders, coast };
    if (!LOD[lvl]) {
      const degPx = 57.3 / (base * Math.pow(2, lvl));
      const t = topojson.simplify(topoP, degPx * degPx * 2.2);
      const o = t.objects[Object.keys(t.objects)[0]];
      LOD[lvl] = { feats: topojson.feature(t, o).features, borders: topojson.mesh(t, o, (a, b) => a !== b), coast: topojson.mesh(t, o, (a, b) => a === b) };
    }
    return LOD[lvl];
  }

  /* ---------- প্রজেকশন ---------- */
  const proj = d3.geoOrthographic().clipAngle(90).precision(0.35);
  const path = d3.geoPath(proj, ctx);
  const grat = d3.geoGraticule().step([15, 15])();
  const sphere = { type: 'Sphere' };
  let W = 0, H = 0, DPR = 1, base = 300;
  let zoom = 1, rot = [-88, -18, 0];
  const ZMIN = 0.75, ZMAX = 80;
  let showLabels = true, spinning = true, hoverId = null, dirty = true;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    [canvas, starCv].forEach(c => { c.width = W * DPR; c.height = H * DPR; });
    base = Math.min(W, H) * 0.43;
    drawStars(); dirty = true;
  }
  function applyProj() { proj.scale(base * zoom).translate([W / 2, H / 2]).rotate(rot).precision(0); }

  function drawStars() {
    sctx.setTransform(DPR, 0, 0, DPR, 0, 0); sctx.clearRect(0, 0, W, H);
    let s = 12345; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < Math.round(W * H / 2600); i++) {
      const x = rnd() * W, y = rnd() * H, r = rnd() < 0.08 ? 1.3 : rnd() * 0.9 + 0.2;
      sctx.fillStyle = 'rgba(255,255,255,' + (0.25 + rnd() * 0.6).toFixed(2) + ')';
      sctx.beginPath(); sctx.arc(x, y, r, 0, 2 * Math.PI); sctx.fill();
    }
  }

  /* ---------- আঁকা ---------- */
  const center = () => [-rot[0], -rot[1]];
  function visAlpha(ll) { // গোলকের কিনারার দিকে ফিকে
    const d = d3.geoDistance(ll, center());
    return d > 1.45 ? 0 : Math.min(1, (1.45 - d) / 0.35);
  }
  function draw() {
    applyProj();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, W, H);
    const R = proj.scale(), cx = W / 2, cy = H / 2;

    // বায়ুমণ্ডলের আভা
    const glow = ctx.createRadialGradient(cx, cy, R * 0.96, cx, cy, R * 1.12);
    glow.addColorStop(0, 'rgba(120,190,255,0.45)'); glow.addColorStop(1, 'rgba(120,190,255,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(cx, cy, R * 1.12, 0, 2 * Math.PI); ctx.fill();

    // সমুদ্র
    const sea = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R);
    sea.addColorStop(0, '#5fa8e0'); sea.addColorStop(0.6, '#2f78bb'); sea.addColorStop(1, '#1b4f86');
    ctx.beginPath(); path(sphere); ctx.fillStyle = sea; ctx.fill();

    // অক্ষাংশ-দ্রাঘিমা জাল
    ctx.beginPath(); path(grat); ctx.strokeStyle = 'rgba(255,255,255,0.13)'; ctx.lineWidth = 0.6; ctx.stroke();

    // দেশ (পেছনের দিকের ও পর্দার বাইরের দেশ বাদ)
    const L = lod(R), cen = center();
    const view = Math.min(Math.PI / 2, Math.asin(Math.min(1, Math.hypot(W, H) / 2 / R)));
    for (let i = 0; i < features.length; i++) {
      const f = features[i];
      if (d3.geoDistance(f.cen, cen) - f.rad > view) continue;
      ctx.beginPath(); path(L.feats[i]);
      ctx.fillStyle = f.properties.id === hoverId ? f.hoverFill : f.fill; ctx.fill();
    }
    // হ্রদ
    ctx.beginPath(); path(lakes); ctx.fillStyle = '#4a93d1'; ctx.fill();

    // নদী (জুম করলে)
    if (zoom >= 1.8) {
      ctx.strokeStyle = 'rgba(40,110,190,' + Math.min(0.85, (zoom - 1.6) * 0.6) + ')'; ctx.lineWidth = Math.min(2.2, 0.6 + zoom * 0.12);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (const r of LB.rivers) { ctx.beginPath(); path({ type: 'MultiLineString', coordinates: r[1].map(l => l.map(p => [p[1], p[0]])) }); ctx.stroke(); }
    }
    // সীমান্ত ও উপকূল
    ctx.beginPath(); path(L.borders); ctx.strokeStyle = 'rgba(45,45,55,0.55)'; ctx.lineWidth = zoom > 4 ? 0.9 : 0.6; ctx.stroke();
    ctx.beginPath(); path(L.coast); ctx.strokeStyle = 'rgba(20,50,80,0.55)'; ctx.lineWidth = 0.7; ctx.stroke();
    if (hoverId && byId[hoverId]) { ctx.beginPath(); path(byId[hoverId]); ctx.strokeStyle = 'rgba(20,30,45,0.9)'; ctx.lineWidth = 1.6; ctx.stroke(); }

    // খাল
    if (zoom >= 2.2) {
      ctx.setLineDash([5, 4]); ctx.strokeStyle = '#00e0ff'; ctx.lineWidth = 2.2;
      for (const c of LB.canals) { if (c[2] > 1 && zoom < 5) continue; ctx.beginPath(); path({ type: 'LineString', coordinates: c[1].map(p => [p[1], p[0]]) }); ctx.stroke(); }
      ctx.setLineDash([]);
    }
    // বিশেষ অক্ষরেখা
    ctx.setLineDash([6, 5]); ctx.lineWidth = 1;
    for (const [, lat] of LB.lines) {
      ctx.strokeStyle = lat === 0 ? 'rgba(255,230,120,0.75)' : 'rgba(255,230,120,0.4)';
      ctx.beginPath(); path({ type: 'LineString', coordinates: d3.range(-180, 181, 2).map(x => [x, lat]) }); ctx.stroke();
    }
    ctx.setLineDash([]);

    // গোলকের ছায়া (ত্রিমাত্রিক ভাব)
    const sh = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.2, cx, cy, R * 1.02);
    sh.addColorStop(0, 'rgba(255,255,255,0.10)'); sh.addColorStop(0.55, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,10,30,0.38)');
    ctx.beginPath(); path(sphere); ctx.fillStyle = sh; ctx.fill();

    if (showLabels) drawLabels();
    dirty = false;
  }

  /* ---------- নামফলক ---------- */
  const widthCache = new Map();
  function textW(font, s) { const k = font + '|' + s; let w = widthCache.get(k); if (w == null) { ctx.font = font; w = ctx.measureText(s).width; widthCache.set(k, w); } return w; }
  function drawLabels() {
    const placed = [];
    const fits = (x, y, w, h) => { const r = [x - w / 2 - 2, y - h / 2 - 1, x + w / 2 + 2, y + h / 2 + 1]; for (const q of placed) if (r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]) return false; placed.push(r); return true; };
    const S = proj.scale();
    function put(ll, text, o) { // ll = [lon, lat]
      const a = visAlpha(ll); if (a <= 0.05) return;
      const p = proj(ll); if (!p) return;
      if (p[0] < -50 || p[0] > W + 50 || p[1] < -30 || p[1] > H + 30) return;
      const font = (o.italic ? 'italic ' : '') + (o.wt || 600) + ' ' + o.size + 'px ' + FONT;
      const w = textW(font, text) + (o.ls ? o.ls * text.length : 0), h = o.size + 2;
      const y = p[1] + (o.dy || 0);
      if (!fits(p[0], y, w, h)) return;
      ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if ('letterSpacing' in ctx) ctx.letterSpacing = (o.ls || 0) + 'px';
      ctx.globalAlpha = a * (o.alpha || 1);
      if (o.dot) { ctx.fillStyle = o.dot; ctx.beginPath(); ctx.arc(p[0], p[1], 2.6, 0, 2 * Math.PI); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke(); }
      if (o.halo) { ctx.lineWidth = o.haloW || 3; ctx.strokeStyle = o.halo; ctx.lineJoin = 'round'; ctx.strokeText(text, p[0], y); }
      ctx.fillStyle = o.color; ctx.fillText(text, p[0], y);
      ctx.globalAlpha = 1; if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    }
    const lz = Math.log2(zoom);
    // মহাসাগর
    for (const o of LB.oceans) put([o[2], o[1]], o[0], { size: Math.max(13, Math.min(24, 15 + lz * 4)), italic: 1, wt: 600, color: '#dff1ff', halo: 'rgba(20,60,110,0.55)', ls: zoom < 3 ? 2 : 1 });
    // মহাদেশ (দূর থেকে)
    if (zoom < 2.4) for (const c of LB.continents) put([c[2], c[1]], c[0], { size: 19, wt: 700, color: '#1c2a3a', halo: 'rgba(255,255,255,0.75)', haloW: 4, ls: 2, alpha: Math.min(1, (2.4 - zoom) / 0.8) });
    // বাংলাদেশ
    const bd = CI.BGD; if (bd && bd[2]) put([bd[2][1], bd[2][0]], bd[0], { size: zoom < 2 ? 12 : 14, wt: 700, color: '#0b3d24', halo: 'rgba(255,255,255,0.9)' });
    // দেশ — আয়তন অনুযায়ী
    const cands = [];
    for (const [id, c] of Object.entries(CI)) {
      if (id === 'BGD' || !c[2] || id === 'ATA') continue;
      const rPx = Math.sqrt((c[3] || 300) / Math.PI) / EARTH_KM * S;
      const need = c[5] ? 9 : 16;
      if (rPx < need && !(zoom > 7 && c[5])) continue;
      cands.push([rPx, id, c]);
    }
    cands.sort((a, b) => b[0] - a[0]);
    for (const [rPx, id, c] of cands) put([c[2][1], c[2][0]], c[0], { size: Math.max(10, Math.min(16, 9 + rPx / 12)), wt: c[5] ? 600 : 500, color: c[5] ? '#18222e' : '#4a5563', halo: 'rgba(255,255,255,0.8)' });
    // সাগর, উপসাগর
    for (const s of LB.seas) {
      if (s[3] === 1 && zoom < 1.35) continue;
      if (s[3] === 2 && zoom < 2.6) continue;
      put([s[2], s[1]], s[0], { size: s[3] === 1 ? 12.5 : 11, italic: 1, wt: 500, color: '#e9f6ff', halo: 'rgba(20,60,110,0.6)' });
    }
    // প্রণালী
    if (zoom >= 2.4) for (const s of LB.straits) { if (s[3] === 2 && zoom < 3.6) continue; put([s[2], s[1]], s[0], { size: 11, wt: 600, color: '#fff7c2', halo: 'rgba(10,40,70,0.75)', dot: '#ffd34d' }); }
    // খাল
    if (zoom >= 2.2) for (const c of LB.canals) { if (c[2] > 1 && zoom < 5) continue; const m = c[1][Math.floor(c[1].length / 2)]; put([m[1], m[0]], c[0], { size: 11, wt: 700, color: '#bff6ff', halo: 'rgba(0,40,60,0.85)', dy: -10 }); }
    // হ্রদ
    if (zoom >= 2.4) for (const l of LB.lakes) put([l[2], l[1]], l[0], { size: 10.5, italic: 1, wt: 500, color: '#eaf6ff', halo: 'rgba(20,70,120,0.7)' });
    // নদী
    if (zoom >= 3) for (const r of LB.rivers) put([r[2][1], r[2][0]], r[0], { size: 10.5, italic: 1, wt: 600, color: '#0d4f8f', halo: 'rgba(255,255,255,0.8)' });
    // রাজধানী
    if (zoom >= 4.5) for (const [id, c] of Object.entries(CI)) { if (!c[5] || !c[7] || !c[6]) continue; put([c[7][1], c[7][0]], c[6], { size: 10, wt: 500, color: '#3a2a10', halo: 'rgba(255,255,255,0.85)', dot: '#d23b3b', dy: 11 }); }
    // অক্ষরেখার নাম
    if (zoom >= 1.3) for (const [name, lat] of LB.lines) put([-rot[0] + 18 / Math.max(1, zoom), lat], name, { size: 10, wt: 600, color: '#fff2b0', halo: 'rgba(30,40,20,0.6)', dy: -8 });
  }

  /* ---------- লুপ ---------- */
  let vel = [0, 0], dragging = false, lastT = 0, anim = null;
  function frame(t) {
    const dt = lastT ? Math.min(50, t - lastT) : 16; lastT = t;
    if (anim) { anim.step(t); dirty = true; }
    else if (!dragging && (Math.abs(vel[0]) > 0.002 || Math.abs(vel[1]) > 0.002)) {
      rot[0] += vel[0] * dt; rot[1] = clampLat(rot[1] + vel[1] * dt); vel[0] *= 0.94; vel[1] *= 0.94; dirty = true;
    } else if (spinning && !dragging) { rot[0] += 0.006 * dt; dirty = true; }
    if (dirty) draw();
    requestAnimationFrame(frame);
  }
  const clampLat = v => Math.max(-89, Math.min(89, v));
  const clampZ = z => Math.max(ZMIN, Math.min(ZMAX, z));

  function stopSpin() { if (spinning) { spinning = false; $('#spin').classList.remove('on'); } }
  function zoomAt(f, px, py) {
    applyProj();
    const g = proj.invert([px, py]);
    zoom = clampZ(zoom * f);
    if (g && d3.geoDistance(g, center()) < 1.5) {
      for (let i = 0; i < 3; i++) {
        applyProj(); const p = proj.invert([px, py]); if (!p) break;
        let dl = g[0] - p[0]; if (dl > 180) dl -= 360; if (dl < -180) dl += 360;
        rot[0] -= dl; rot[1] = clampLat(rot[1] - (g[1] - p[1]));
      }
    }
    dirty = true;
  }
  function flyTo(lon, lat, z, ms) {
    const r0 = rot.slice(), z0 = zoom, r1 = [-lon, -lat];
    let dl = r1[0] - r0[0]; dl = ((dl + 540) % 360) - 180;
    const t0 = performance.now(), dur = ms || 1400;
    const zMid = Math.min(z0, z, 1.4);
    vel = [0, 0];
    anim = { step(t) {
      let k = Math.min(1, (t - t0) / dur); const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      rot[0] = r0[0] + dl * e; rot[1] = r0[1] + (r1[1] - r0[1]) * e;
      // আগে একটু দূরে সরে তারপর কাছে আসা
      const zz = e < 0.5 ? z0 + (zMid - z0) * (e * 2) : zMid + (z - zMid) * ((e - 0.5) * 2);
      zoom = clampZ(Math.abs(z - z0) < 0.3 && z0 < 2 ? z0 + (z - z0) * e : zz);
      if (k >= 1) anim = null;
    } };
  }
  function flyCountry(id) {
    const c = CI[id]; if (!c || !c[2]) return;
    const rKm = Math.sqrt((c[3] || 1000) / Math.PI);
    const z = clampZ((Math.min(W, H) * 0.22) / (rKm / EARTH_KM * base));
    stopSpin(); flyTo(c[2][1], c[2][0], Math.max(1.3, Math.min(30, z)));
  }

  /* ---------- মাউস ও টাচ ---------- */
  const pts = new Map(); let downPos = null, moved = 0, lastMove = null, pinch0 = null;
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
    anim = null; stopSpin(); hideHint();
    if (pts.size === 1) { dragging = true; downPos = [e.clientX, e.clientY]; moved = 0; vel = [0, 0]; lastMove = [e.clientX, e.clientY, performance.now()]; canvas.classList.add('drag'); }
    else if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: zoom }; }
  });
  canvas.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) { hover(e); return; }
    const prev = pts.get(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2 && pinch0) {
      const [a, b] = [...pts.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      zoomAt((pinch0.z * d / pinch0.d) / zoom, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); return;
    }
    if (!dragging) return;
    const dx = e.clientX - prev[0], dy = e.clientY - prev[1]; moved += Math.abs(dx) + Math.abs(dy);
    const k = 1 / (proj.scale() * RAD); // প্রতি পিক্সেলে ডিগ্রি
    rot[0] += dx * k; rot[1] = clampLat(rot[1] - dy * k);
    const now = performance.now(), dtm = Math.max(1, now - lastMove[2]);
    vel = [dx * k / dtm, -dy * k / dtm]; lastMove = [e.clientX, e.clientY, now];
    dirty = true; tip.style.display = 'none';
  });
  function up(e) {
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch0 = null;
    if (pts.size === 0) {
      if (dragging && moved < 5 && downPos) { const id = countryAt(e.clientX, e.clientY); if (id) flyCountry(id); }
      if (performance.now() - (lastMove ? lastMove[2] : 0) > 80) vel = [0, 0];
      dragging = false; canvas.classList.remove('drag');
    }
  }
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', e => { e.preventDefault(); anim = null; stopSpin(); hideHint(); zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018)), e.clientX, e.clientY); }, { passive: false });
  canvas.addEventListener('dblclick', e => { stopSpin(); zoomAt(2, e.clientX, e.clientY); });
  canvas.addEventListener('pointerleave', () => { if (hoverId) { hoverId = null; dirty = true; } tip.style.display = 'none'; });

  function countryAt(x, y) {
    applyProj(); const g = proj.invert([x, y]);
    if (!g || d3.geoDistance(g, center()) > Math.PI / 2) return null;
    for (const f of features) {
      const b = f.bounds;
      const inLat = g[1] >= b[0][1] - 0.01 && g[1] <= b[1][1] + 0.01;
      const inLon = b[0][0] <= b[1][0] ? (g[0] >= b[0][0] - 0.01 && g[0] <= b[1][0] + 0.01) : (g[0] >= b[0][0] || g[0] <= b[1][0]);
      if (inLat && inLon && d3.geoContains(f, g)) return f.properties.id;
    }
    return null;
  }
  const tip = $('#tip'); let hoverRaf = 0;
  function hover(e) {
    if (dragging || anim) return;
    cancelAnimationFrame(hoverRaf);
    hoverRaf = requestAnimationFrame(() => {
      const id = countryAt(e.clientX, e.clientY);
      if (id !== hoverId) { hoverId = id; dirty = true; }
      canvas.classList.toggle('hover', !!id);
      if (id && CI[id]) { tip.innerHTML = CI[id][0] + (CI[id][1] ? '<small>' + CI[id][1] + '</small>' : ''); tip.style.left = e.clientX + 'px'; tip.style.top = e.clientY + 'px'; tip.style.display = 'block'; }
      else tip.style.display = 'none';
    });
  }

  /* ---------- বোতাম ও সার্চ ---------- */
  $('#zin').onclick = () => { stopSpin(); zoomAt(1.6, W / 2, H / 2); };
  $('#zout').onclick = () => { zoomAt(1 / 1.6, W / 2, H / 2); };
  $('#home').onclick = () => { flyTo(-rot[0], 15, 1, 1000); };
  $('#bd').onclick = () => flyCountry('BGD');
  $('#spin').onclick = () => { spinning = !spinning; $('#spin').classList.toggle('on', spinning); vel = [0, 0]; };
  $('#lbl').onclick = () => { showLabels = !showLabels; $('#lbl').classList.toggle('on', showLabels); dirty = true; };
  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    const k = 6 / Math.sqrt(zoom);
    if (e.key === 'ArrowLeft') rot[0] += k; else if (e.key === 'ArrowRight') rot[0] -= k;
    else if (e.key === 'ArrowUp') rot[1] = clampLat(rot[1] - k); else if (e.key === 'ArrowDown') rot[1] = clampLat(rot[1] + k);
    else if (e.key === '+' || e.key === '=') zoomAt(1.4, W / 2, H / 2); else if (e.key === '-') zoomAt(1 / 1.4, W / 2, H / 2);
    else return;
    stopSpin(); dirty = true; e.preventDefault();
  });
  const names = Object.entries(CI).filter(([, c]) => c[2]).sort((a, b) => a[1][0].localeCompare(b[1][0], 'bn'));
  $('#clist').innerHTML = names.map(([, c]) => '<option value="' + c[0] + '">' + c[1] + '</option>').join('');
  function findCountry(q) {
    q = q.trim().toLowerCase(); if (!q) return null;
    let hit = names.find(([, c]) => c[0] === q || c[1].toLowerCase() === q);
    if (!hit) hit = names.find(([, c]) => c[0].startsWith(q) || c[1].toLowerCase().startsWith(q));
    if (!hit) hit = names.find(([, c]) => c[0].includes(q) || c[1].toLowerCase().includes(q));
    return hit ? hit[0] : null;
  }
  const qi = $('#q');
  qi.addEventListener('change', () => { const id = findCountry(qi.value); if (id) { flyCountry(id); qi.blur(); } });
  qi.addEventListener('keydown', e => { if (e.key === 'Enter') { const id = findCountry(qi.value); if (id) { flyCountry(id); qi.blur(); } } });

  let hintT = setTimeout(hideHint, 9000);
  function hideHint() { clearTimeout(hintT); $('#hint').classList.add('gone'); }

  window.addEventListener('resize', resize);
  resize();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { widthCache.clear(); dirty = true; });
  window.GL = { drawMs: () => { const t = performance.now(); draw(); return performance.now() - t; }, flyTo, flyCountry, get zoom() { return zoom; }, set zoom(z) { zoom = clampZ(z); dirty = true; }, rot, redraw: () => { dirty = true; }, spin: v => { spinning = v; } };
  requestAnimationFrame(frame);
  // সব স্তরের সরলীকৃত সীমানা আগেভাগে তৈরি করে রাখা, যাতে জুমের সময় থেমে না যায়
  let pre = 1; (function prep() { if (pre < 5) { lod(base * Math.pow(2, pre++)); setTimeout(prep, 60); } })();
})();
