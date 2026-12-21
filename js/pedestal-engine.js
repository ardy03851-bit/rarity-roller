/* ============================================================
   RRPedestal3D — a small, batteries-included WebGL engine for
   the style shop.

   This file is the ONLY shared 3D machinery. Each pedestal's
   individual look lives in js/pedestals/<style>.js and registers
   itself with RRPedestal3D.register().

   What the engine gives a pedestal script:
     • a shared high-quality, antialiased WebGL renderer (smooth by default)
     • optional post FX — pixelation, scanlines and grain are opt-in only
     • scenes, cameras, environments, lighting rigs and stages
     • geometry: beveled shapes, rounded boxes, rings, gems, gears...
     • materials: standard/physical, metal, glass, velvet, ceramic, shaders
     • textures: labels, glows, shadows, noise, matcaps (linear by default)
     • FX: particles, sparkles, orbiters, pulse rings, beams, trails...
     • post: pixelate (optional), bloom, vignette, grade, chromatic, blur...
     • motion: float, sway, spin, breathe, springs, keyframes, paths...
     • interaction: drag-to-spin with inertia, pointer parallax
     • lifecycle: auto time uniforms, cleanup, context fallback

   Child scripts receive a `ctx` with { THREE, style, locked,
   palette, accent, world, scene, camera, renderer, rng, auto, post,
   render, pointer, environment }.
   ============================================================ */
(() => {
  'use strict';

  const THREE = window.THREE;
  const RENDER = 512; // reference size; default render is native-canvas-sized
  const PIXEL = 105;  // optional pixel-post resolution
  const LOW = RENDER; // backwards-compatible alias
  const MIN_RENDER = 64;
  const MAX_RENDER = 1024;
  const TAU = Math.PI * 2;
  const registry = new Map();
  const cache = new Map();

  let renderer = null;
  let failed = false;
  let mounted = 0;
  let lastResolution = RENDER;

  /* ==========================================================
     MATH / EASING / RANDOM
     ========================================================== */
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
  const smooth = (t) => t * t * (3 - 2 * t);
  const ease = {
    linear: (t) => t,
    in: (t) => t * t * t,
    out: (t) => 1 - Math.pow(1 - t, 3),
    inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    back: (t) => 1 + 2.7 * Math.pow(t - 1, 3) + 1.7 * Math.pow(t - 1, 2),
  };

  function mulberry32(seed) {
    return function () {
      seed |= 0;
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashSeed(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  /* ==========================================================
     COLOR
     ========================================================== */
  function hexToRgb(h) {
    const m = /^#?([0-9a-f]{6})$/i.exec(h || '');
    const n = m ? parseInt(m[1], 16) : 0x888888;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgbToHex(r, g, b) {
    return '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
  }

  function rgba(c, a) {
    return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  }

  function grayHex(hex, mul = 0.6) {
    const c = hexToRgb(hex);
    const g = Math.round((c[0] + c[1] + c[2]) / 3 * mul);
    return rgbToHex(g, g, g);
  }

  function paletteFor(style, locked) {
    const hexes = style.palette.map((h) => (locked ? grayHex(h) : h));
    return {
      hexes,
      colors: hexes.map((h) => new THREE.Color(h)),
      accentHex: locked ? grayHex(style.accent) : style.accent,
      accent: new THREE.Color(locked ? grayHex(style.accent) : style.accent),
    };
  }

  const color = {
    hexToRgb,
    rgbToHex,
    rgba,
    gray: grayHex,
    make: (hex) => new THREE.Color(hex),
    scale(hex, f) {
      const c = new THREE.Color(hex);
      c.r *= f; c.g *= f; c.b *= f;
      return c;
    },
    mix(a, b, t) {
      return new THREE.Color(a).lerp(new THREE.Color(b), t);
    },
    ramp(a, b, c, t) {
      const u = clamp(t);
      return u < 0.5
        ? new THREE.Color(a).lerp(new THREE.Color(b), u * 2)
        : new THREE.Color(b).lerp(new THREE.Color(c), u * 2 - 1);
    },
  };

  /* ==========================================================
     MOTION — tiny reusable animation primitives
     ========================================================== */
  function compose(...fns) {
    const list = fns.flat().filter(Boolean);
    return (t, dt, ctx) => {
      for (const fn of list) fn(t, dt, ctx);
    };
  }

  const motion = {
    compose,
    float(obj, { base = obj.position.y, amplitude = 0.012, speed = 1.1, phase = 0 } = {}) {
      return (t) => { obj.position.y = base + Math.sin(t * speed + phase) * amplitude; };
    },
    sway(obj, { axis = 'y', base = obj.rotation[axis], amplitude = 0.04, speed = 0.5, phase = 0 } = {}) {
      return (t) => { obj.rotation[axis] = base + Math.sin(t * speed + phase) * amplitude; };
    },
    spin(obj, { axis = 'y', speed = 0.25 } = {}) {
      return (t, dt) => { obj.rotation[axis] += dt * speed; };
    },
    breathe(mat, { min = 0.15, max = 0.35, speed = 1.2, phase = 0 } = {}) {
      return (t) => { mat.opacity = lerp(min, max, 0.5 + 0.5 * Math.sin(t * speed + phase)); };
    },
    orbit(obj, { center = [0, 0, 0], radius = 0.4, speed = 0.5, phase = 0, tilt = 0 } = {}) {
      return (t) => {
        const a = t * speed + phase;
        obj.position.set(
          center[0] + Math.cos(a) * radius,
          center[1] + Math.sin(a * 0.83) * radius * tilt,
          center[2] + Math.sin(a) * radius
        );
      };
    },
    tween(duration, update, options = {}) {
      const easeFn = options.ease || ease.inOut;
      let start = null;
      return (t, dt, ctx) => {
        if (start === null) start = t;
        const k = clamp((t - start) / duration);
        update(easeFn(k), k, ctx);
        return k >= 1;
      };
    },
    spring(obj, { axis = 'y', target = obj.position[axis], stiffness = 90, damping = 14 } = {}) {
      let v = 0;
      return (t, dt) => {
        const goal = typeof target === 'function' ? target(t) : target;
        const d = dt || 0.016;
        v += (goal - obj.position[axis]) * stiffness * d;
        v *= Math.exp(-damping * d);
        obj.position[axis] += v * d;
      };
    },
    keyframes(obj, tracks, { duration = 2, loop = true, ease: easeFn = ease.inOut } = {}) {
      return (t) => {
        const time = loop ? t % duration : Math.min(t, duration);
        for (const [path, keys] of Object.entries(tracks)) {
          const [group, prop] = path.split('.');
          let i = 0;
          while (i < keys.length - 2 && time > keys[i + 1][0]) i++;
          const a = keys[i], b = keys[i + 1] || keys[i];
          const span = Math.max(0.0001, b[0] - a[0]);
          const k = easeFn(clamp((time - a[0]) / span));
          obj[group][prop] = lerp(a[1], b[1], k);
        }
      };
    },
    lookAt(obj, { target = [0, 0, 0], smooth = 0 } = {}) {
      const goal = new THREE.Vector3(target[0], target[1], target[2]);
      const dummy = new THREE.Object3D();
      return (t, dt) => {
        if (obj.parent) obj.parent.updateMatrixWorld(true);
        dummy.position.copy(obj.position);
        dummy.lookAt(goal);
        if (smooth > 0) {
          obj.quaternion.slerp(dummy.quaternion, 1 - Math.exp(-smooth * (dt || 0.016)));
        } else {
          obj.quaternion.copy(dummy.quaternion);
        }
      };
    },
    shake(obj, { axis = 'x', amplitude = 0.02, speed = 13, base = obj.position[axis] } = {}) {
      return (t) => {
        obj.position[axis] = base + Math.sin(t * speed) * Math.cos(t * speed * 0.37) * amplitude;
      };
    },
    damp(obj, { prop = 'position', target = [0, 0, 0], lambda = 6 } = {}) {
      const goal = new THREE.Vector3(target[0], target[1], target[2]);
      return (t, dt) => {
        const v = obj[prop];
        v.x = damp(v.x, goal.x, lambda, dt || 0.016);
        v.y = damp(v.y, goal.y, lambda, dt || 0.016);
        v.z = damp(v.z, goal.z, lambda, dt || 0.016);
      };
    },
    pointer(obj, { x = 0.08, y = 0.06, baseX = obj.rotation.x, baseY = obj.rotation.y, lambda = 5 } = {}) {
      return (t, dt, ctx) => {
        const px = ctx && ctx.pointer ? ctx.pointer.x : 0;
        const py = ctx && ctx.pointer ? ctx.pointer.y : 0;
        obj.rotation.y = damp(obj.rotation.y, baseY + px * x, lambda, dt || 0.016);
        obj.rotation.x = damp(obj.rotation.x, baseX - py * y, lambda, dt || 0.016);
      };
    },
    path(obj, { points = [[0, 0, 0], [0.2, 0.1, 0], [0, 0, 0]], speed = 0.15, loop = true, closed = false, look = false } = {}) {
      const curve = new THREE.CatmullRomCurve3(
        points.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
        closed,
        'catmullrom',
        0.5
      );
      const p = new THREE.Vector3();
      const q = new THREE.Vector3();
      return (t) => {
        const u = loop ? ((t * speed) % 1 + 1) % 1 : clamp(t * speed);
        curve.getPointAt(u, p);
        obj.position.copy(p);
        if (look) {
          curve.getPointAt((u + 0.002) % 1, q);
          obj.lookAt(q);
        }
      };
    },
    pulse(obj, { min = 0.96, max = 1.04, speed = 1.2, phase = 0, base = 1 } = {}) {
      return (t) => {
        const s = base * lerp(min, max, 0.5 + 0.5 * Math.sin(t * speed + phase));
        obj.scale.setScalar(s);
      };
    },
    wobble(obj, { amplitude = 0.08, speed = 1.4, phase = 0 } = {}) {
      const bx = obj.rotation.x, bz = obj.rotation.z;
      return (t) => {
        obj.rotation.x = bx + Math.sin(t * speed + phase) * amplitude;
        obj.rotation.z = bz + Math.cos(t * speed * 0.83 + phase) * amplitude * 0.7;
      };
    },
    noise(obj, { amplitude = 0.01, speed = 0.7, seed = 1, prop = 'position' } = {}) {
      const base = obj[prop].clone();
      const s = seed * 1.731;
      return (t) => {
        obj[prop].x = base.x + Math.sin(t * speed * 1.13 + s) * Math.cos(t * speed * 0.61) * amplitude;
        obj[prop].y = base.y + Math.sin(t * speed * 0.91 + s * 2.0) * amplitude;
        obj[prop].z = base.z + Math.cos(t * speed * 1.37 + s * 0.7) * Math.sin(t * speed * 0.47) * amplitude;
      };
    },
    sequence(steps, { duration = 2, loop = true } = {}) {
      const list = steps.filter(Boolean);
      let start = null;
      return (t, dt, ctx) => {
        if (!list.length) return true;
        if (start === null) start = t;
        let elapsed = t - start;
        if (loop) elapsed %= duration;
        else elapsed = Math.min(elapsed, duration);
        const scaled = (elapsed / duration) * list.length;
        const i = Math.min(list.length - 1, Math.floor(scaled));
        list[i](clamp(scaled - i), elapsed, dt, ctx);
        return !loop && elapsed >= duration;
      };
    },
    stagger(items, factory, { delay = 0.1, duration = 1, loop = false, start = 0 } = {}) {
      const fns = items.map((item, i) => factory(item, i));
      let begin = null;
      return (t, dt, ctx) => {
        if (begin === null) begin = t + start;
        const elapsed = t - begin;
        fns.forEach((fn, i) => {
          let local = clamp((elapsed - i * delay) / duration);
          if (loop) local = ((elapsed / duration - i * delay / duration) % 1 + 1) % 1;
          fn(local, t, dt, ctx);
        });
        return !loop && elapsed > duration + delay * (fns.length - 1);
      };
    },
    delay(fn, seconds = 0.2) {
      return (t, dt, ctx) => { if (t >= seconds) fn(t - seconds, dt, ctx); };
    },
  };

  /* ==========================================================
     TEXTURES — generated, cached, smooth unless explicitly pixelated
     ========================================================== */
  function canvasTexture(size, draw, { key = null, nearest = false, srgb = true, repeat = null, width = null, height = null, mipmaps = true, anisotropy = 4 } = {}) {
    if (key && cache.has(key)) return cache.get(key);
    const cv = document.createElement('canvas');
    cv.width = width || size;
    cv.height = height || size;
    const ctx = cv.getContext('2d');
    draw(ctx, cv.width, cv.height);
    const tex = new THREE.CanvasTexture(cv);
    if (nearest) {
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
    } else {
      const pow2 = (v) => (v & (v - 1)) === 0;
      const useMips = !!mipmaps && pow2(cv.width) && pow2(cv.height);
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = useMips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
      tex.generateMipmaps = useMips;
    }
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    if (anisotropy && renderer && renderer.capabilities) {
      tex.anisotropy = Math.min(anisotropy, renderer.capabilities.getMaxAnisotropy());
    }
    if (repeat) {
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeat[0], repeat[1]);
    }
    if (key) cache.set(key, tex);
    return tex;
  }

  function glowTexture() {
    return canvasTexture(128, (ctx, s) => {
      const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
      g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }, { key: 'glow:white' });
  }

  function shadowTexture(style, locked) {
    const pal = paletteFor(style, locked);
    const key = `shadow:${style.id}:${locked ? 1 : 0}`;
    return canvasTexture(256, (ctx) => {
      const paint = (radius, inner, outer) => {
        ctx.save();
        ctx.translate(128, 64);
        ctx.scale(1, 0.5);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
        g.addColorStop(0, inner);
        g.addColorStop(1, outer);
        ctx.fillStyle = g;
        ctx.fillRect(-140, -140, 280, 280);
        ctx.restore();
      };
      paint(124, rgba(hexToRgb(pal.accentHex), locked ? 0.03 : 0.09), 'rgba(0,0,0,0)');
      paint(92, 'rgba(0,0,0,0.46)', 'rgba(0,0,0,0)');
    }, { key, srgb: true, width: 256, height: 128 });
  }

  function labelTexture({ text = 'ROLL', locked = false, accent = '#ffffff', font = 'Sora' } = {}) {
    const key = `label:${text}:${locked ? 1 : 0}:${accent}:${font}`;
    return canvasTexture(128, (ctx, s) => {
      ctx.translate(s / 2, s / 2);
      if (locked) {
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, -7, 12, Math.PI, 0);
        ctx.stroke();
        ctx.fillRect(-17, -4, 34, 28);
        return;
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `600 17px ${font}, sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.shadowColor = accent;
      ctx.shadowBlur = 8;
      ctx.fillText(text, 0, 1);
    }, { key });
  }

  function pixelNoiseTexture(seed = 1) {
    const key = `noise:${seed}`;
    if (cache.has(key)) return cache.get(key);
    const size = 16;
    const data = new Uint8Array(size * size * 4);
    const rnd = mulberry32(seed);
    for (let i = 0; i < size * size; i++) {
      const v = 96 + Math.floor(rnd() * 96);
      data[i * 4] = v;
      data[i * 4 + 1] = v;
      data[i * 4 + 2] = v;
      data[i * 4 + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.needsUpdate = true;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 2);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    cache.set(key, tex);
    return tex;
  }

  const texture = {
    canvas: canvasTexture,
    glow: glowTexture,
    shadow: shadowTexture,
    label: labelTexture,
    noise: pixelNoiseTexture,
    pixel: (size, draw, opts = {}) => canvasTexture(size, draw, { ...opts, nearest: true }),
    matcap({ inner = '#ffffff', mid = '#8a93a6', outer = '#151821', size = 128 } = {}) {
      const key = `matcap:${inner}:${mid}:${outer}:${size}`;
      return canvasTexture(size, (ctx, s) => {
        const g = ctx.createRadialGradient(s * 0.36, s * 0.32, s * 0.04, s * 0.5, s * 0.5, s * 0.56);
        g.addColorStop(0, inner);
        g.addColorStop(0.45, mid);
        g.addColorStop(1, outer);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, s, s);
      }, { key, srgb: true });
    },
    gradient({
      colors = ['#ffffff', '#8899aa', '#111318'],
      angle = 90,
      size = 256,
      key = null,
    } = {}) {
      const a = (angle * Math.PI) / 180;
      const dx = Math.cos(a) * size * 0.5;
      const dy = Math.sin(a) * size * 0.5;
      return canvasTexture(size, (ctx, s) => {
        const g = ctx.createLinearGradient(s / 2 - dx, s / 2 - dy, s / 2 + dx, s / 2 + dy);
        colors.forEach((c, i) => g.addColorStop(colors.length === 1 ? 0 : i / (colors.length - 1), c));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, s, s);
      }, { key: key || `gradient:${colors.join(',')}:${angle}:${size}` });
    },
  };

  /* ==========================================================
     GEOMETRY — beveled, rounded, faceted, extruded
     ========================================================== */
  function roundedRectShape(w, h, r, reverse = false) {
    const rad = Math.min(r, w / 2, h / 2);
    const pts = [];
    const corners = [
      [w / 2 - rad, h / 2 - rad, 0, Math.PI / 2],
      [-w / 2 + rad, h / 2 - rad, Math.PI / 2, Math.PI],
      [-w / 2 + rad, -h / 2 + rad, Math.PI, Math.PI * 1.5],
      [w / 2 - rad, -h / 2 + rad, Math.PI * 1.5, TAU],
    ];
    for (const [cx, cy, a0, a1] of corners) {
      for (let i = 0; i <= 6; i++) {
        const a = lerp(a0, a1, i / 6);
        pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
      }
    }
    if (reverse) pts.reverse();
    const sh = new THREE.Shape();
    sh.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
    sh.closePath();
    return sh;
  }

  function circleShape(radius) {
    const sh = new THREE.Shape();
    sh.absarc(0, 0, radius, 0, TAU, false);
    return sh;
  }

  function polygonShape(sides, radius) {
    const sh = new THREE.Shape();
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * TAU + Math.PI / 2;
      const x = Math.cos(a) * radius, y = Math.sin(a) * radius;
      i ? sh.lineTo(x, y) : sh.moveTo(x, y);
    }
    sh.closePath();
    return sh;
  }

  function starShape(points, outer, inner) {
    const sh = new THREE.Shape();
    for (let i = 0; i < points * 2; i++) {
      const a = (i / (points * 2)) * TAU + Math.PI / 2;
      const r = i % 2 ? inner : outer;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      i ? sh.lineTo(x, y) : sh.moveTo(x, y);
    }
    sh.closePath();
    return sh;
  }

  function extrude(shape, { depth = 0.1, bevel = 0.035, bevelSegments = 3, curveSegments = 24 } = {}) {
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      steps: 1,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments,
      curveSegments,
    });
    geo.center();
    return geo;
  }

  function roundedBox(w, h, d, r = 0.08, bevel = 0.04) {
    return extrude(roundedRectShape(w, h, r), { depth: d, bevel, bevelSegments: 3, curveSegments: 12 });
  }

  function beveledDisc(radius, { depth = 0.1, bevel = 0.035 } = {}) {
    return extrude(circleShape(radius), { depth, bevel, bevelSegments: 4, curveSegments: 48 });
  }

  function torus(radius, tube, material, { arc = TAU, radial = 12, tubular = 64 } = {}) {
    return new THREE.Mesh(new THREE.TorusGeometry(radius, tube, radial, tubular, arc), material);
  }

  function rim(w, h, r, thickness, material, { depth = 0.02, bevel = 0.006 } = {}) {
    const outer = roundedRectShape(w, h, r);
    const inner = roundedRectShape(w - thickness * 2, h - thickness * 2, Math.max(0.01, r - thickness), true);
    outer.holes.push(inner);
    return new THREE.Mesh(extrude(outer, { depth, bevel, bevelSegments: 2, curveSegments: 12 }), material);
  }

  function segmentedRing(count, radius, material, { dash = [0.05, 0.018, 0.02], phase = 0 } = {}) {
    const group = new THREE.Group();
    const geo = new THREE.BoxGeometry(dash[0], dash[1], dash[2]);
    for (let i = 0; i < count; i++) {
      const a = phase + (i / count) * TAU;
      const m = new THREE.Mesh(geo, material);
      m.position.set(Math.cos(a) * radius, Math.sin(a) * radius, 0);
      m.rotation.z = a + Math.PI / 2;
      group.add(m);
    }
    return group;
  }

  function gem(radius, material, detail = 0) {
    return new THREE.Mesh(new THREE.OctahedronGeometry(radius, detail), material);
  }

  function sphere(radius, material, width = 32, height = 16) {
    return new THREE.Mesh(new THREE.SphereGeometry(radius, width, height), material);
  }

  function box(w, h, d, material) {
    return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  }

  function cylinder(radiusTop, radiusBottom, height, material, segments = 32) {
    return new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments), material);
  }

  function cone(radius, height, material, segments = 32) {
    return new THREE.Mesh(new THREE.ConeGeometry(radius, height, segments), material);
  }

  function capsule(radius, length, material, capSegments = 8, radialSegments = 16) {
    return new THREE.Mesh(new THREE.CapsuleGeometry(radius, length, capSegments, radialSegments), material);
  }

  function icosahedron(radius, material, detail = 0) {
    return new THREE.Mesh(new THREE.IcosahedronGeometry(radius, detail), material);
  }

  function torusKnot(radius, tube, material, tubular = 96, radial = 12, p = 2, q = 3) {
    return new THREE.Mesh(new THREE.TorusKnotGeometry(radius, tube, tubular, radial, p, q), material);
  }

  function plane(w, h, material) {
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  }

  function ring(inner, outer, material, segments = 64) {
    return new THREE.Mesh(new THREE.RingGeometry(inner, outer, segments), material);
  }

  function lathe(points, material, segments = 32) {
    const pts = points.map((p) => new THREE.Vector2(p[0], p[1]));
    return new THREE.Mesh(new THREE.LatheGeometry(pts, segments), material);
  }

  function tube(pathPoints, radius, material, tubular = 48, radial = 8) {
    const curve = new THREE.CatmullRomCurve3(pathPoints.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    return new THREE.Mesh(new THREE.TubeGeometry(curve, tubular, radius, radial, false), material);
  }

  function edges(geo, material, threshold = 20) {
    return new THREE.LineSegments(new THREE.EdgesGeometry(geo, threshold), material);
  }

  function polyhedron(type, radius, detail, material) {
    const Ctor = {
      tetra: THREE.TetrahedronGeometry,
      octa: THREE.OctahedronGeometry,
      dodeca: THREE.DodecahedronGeometry,
      icosa: THREE.IcosahedronGeometry,
    }[type] || THREE.IcosahedronGeometry;
    return new THREE.Mesh(new Ctor(radius, detail), material);
  }

  function disc(radius, material, segments = 64) {
    return new THREE.Mesh(new THREE.CircleGeometry(radius, segments), material);
  }

  function star(points, outer, inner, depth, material, opts = {}) {
    const geo = extrude(starShape(points, outer, inner), {
      depth,
      bevel: opts.bevel ?? Math.min(0.02, depth * 0.25),
      bevelSegments: opts.bevelSegments ?? 2,
      curveSegments: opts.curveSegments ?? 1,
    });
    return new THREE.Mesh(geo, material);
  }

  function gear(teeth, radius, depth, material, opts = {}) {
    const inner = radius * (opts.root ?? 0.82);
    const hole = radius * (opts.hole ?? 0.28);
    const shape = new THREE.Shape();
    const steps = teeth * 4;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * TAU;
      const phase = i % 4;
      const r = phase === 0 || phase === 3 ? inner : radius;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      i ? shape.lineTo(x, y) : shape.moveTo(x, y);
    }
    shape.closePath();
    if (hole > 0) {
      const h = new THREE.Path();
      h.absarc(0, 0, hole, 0, TAU, true);
      shape.holes.push(h);
    }
    const geo = extrude(shape, {
      depth,
      bevel: opts.bevel ?? 0.008,
      bevelSegments: 2,
      curveSegments: 1,
    });
    return new THREE.Mesh(geo, material);
  }

  function helix(radius, height, turns, tubeRadius, material, opts = {}) {
    const points = [];
    const segments = opts.segments ?? 96;
    for (let i = 0; i <= segments; i++) {
      const k = i / segments;
      const a = k * turns * TAU;
      points.push(new THREE.Vector3(
        Math.cos(a) * radius * (opts.taper ? 1 - k * 0.55 : 1),
        (k - 0.5) * height,
        Math.sin(a) * radius * (opts.taper ? 1 - k * 0.55 : 1)
      ));
    }
    const curve = new THREE.CatmullRomCurve3(points);
    return new THREE.Mesh(
      new THREE.TubeGeometry(curve, segments, tubeRadius, opts.radial ?? 6, false),
      material
    );
  }

  function crystal(radius, height, material, sides = 6) {
    const geo = new THREE.CylinderGeometry(0, radius, height, sides, 1, false);
    geo.translate(0, height / 2, 0);
    return new THREE.Mesh(geo, material);
  }

  function terrain(w, h, material, { segments = 24, amplitude = 0.06, seed = 1 } = {}) {
    const geo = new THREE.PlaneGeometry(w, h, segments, segments);
    const rnd = mulberry32(seed);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i);
      pos.setZ(i, Math.sin(x * 3.1 + seed) * Math.cos(y * 2.7) * amplitude + (rnd() - 0.5) * amplitude * 0.25);
    }
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, material);
  }

  function scatter(source, count, area, opts = {}) {
    const mesh = new THREE.InstancedMesh(source.geometry, source.material, count);
    const dummy = new THREE.Object3D();
    const rnd = mulberry32(opts.seed ?? 1);
    for (let i = 0; i < count; i++) {
      dummy.position.set(
        (rnd() - 0.5) * area[0],
        (rnd() - 0.5) * area[1],
        (rnd() - 0.5) * area[2]
      );
      dummy.rotation.set(rnd() * TAU, rnd() * TAU, rnd() * TAU);
      const s = lerp(opts.minScale ?? 0.6, opts.maxScale ?? 1.4, rnd());
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (opts.colors) {
      for (let i = 0; i < count; i++) {
        const c = new THREE.Color(opts.colors[i % opts.colors.length]);
        mesh.setColorAt(i, c);
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    return mesh;
  }

  function outline(mesh, { color = '#ffffff', opacity = 0.35, scale = 1.045 } = {}) {
    const group = new THREE.Group();
    group.add(mesh);
    const shell = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({
      color,
      side: THREE.BackSide,
      transparent: true,
      opacity,
      depthWrite: false,
      toneMapped: false,
    }));
    shell.position.copy(mesh.position);
    shell.rotation.copy(mesh.rotation);
    shell.scale.copy(mesh.scale).multiplyScalar(scale);
    group.add(shell);
    return group;
  }

  function instanced(geo, material, matrices) {
    const mesh = new THREE.InstancedMesh(geo, material, matrices.length);
    const dummy = new THREE.Object3D();
    matrices.forEach((m, i) => {
      dummy.position.set(0, 0, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      if (m.position) dummy.position.set(m.position[0], m.position[1], m.position[2]);
      if (m.rotation) dummy.rotation.set(m.rotation[0], m.rotation[1], m.rotation[2]);
      const s = m.scale;
      if (Array.isArray(s)) dummy.scale.set(s[0], s[1], s[2]);
      else dummy.scale.setScalar(s ?? 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    return mesh;
  }

  const geometry = {
    roundedRectShape,
    circleShape,
    polygonShape,
    starShape,
    extrude,
    roundedBox,
    beveledDisc,
    torus,
    rim,
    segmentedRing,
    gem,
    mesh: (geo, mat) => new THREE.Mesh(geo, mat),
    sphere,
    box,
    cylinder,
    cone,
    capsule,
    icosahedron,
    torusKnot,
    plane,
    ring,
    lathe,
    tube,
    edges,
    polyhedron,
    disc,
    star,
    gear,
    helix,
    crystal,
    terrain,
    scatter,
    outline,
    instanced,
  };

  /* ==========================================================
     SHADERS — shared GLSL chunks + a small material library
     ========================================================== */
  const GLSL_NOISE = `
    float rrHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
    float rrNoise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(rrHash(i), rrHash(i + vec2(1.0, 0.0)), f.x),
                 mix(rrHash(i + vec2(0.0, 1.0)), rrHash(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    float rrFbm(vec2 p) {
      float v = 0.0, a = 0.5;
      for (int i = 0; i < 4; i++) { v += a * rrNoise(p); p = p * 2.03 + 11.7; a *= 0.5; }
      return v;
    }
    vec3 rrSpectrum(float t) {
      return 0.5 + 0.5 * cos(6.2831853 * (t + vec3(0.0, 0.33, 0.67)));
    }
    float rrDither(vec2 p) {
      return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
    }
  `;

  const OUTPUT_CHUNKS = `
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  `;

  function shaderMaterial(fragment, uniforms = {}, { vertex = null, transparent = false, side = null } = {}) {
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: vertex || `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: fragment,
      transparent,
      side: side === null ? THREE.FrontSide : side,
    });
    mat.userData.tick = (t) => {
      if (mat.uniforms.uTime) mat.uniforms.uTime.value = t;
    };
    return mat;
  }

  function physical(color, opts = {}) {
    return new THREE.MeshPhysicalMaterial({
      color,
      metalness: 0.55,
      roughness: 0.28,
      clearcoat: 0.9,
      clearcoatRoughness: 0.16,
      ...opts,
    });
  }

  function metal(color, opts = {}) {
    return physical(color, { metalness: 0.88, roughness: 0.2, clearcoat: 1, ...opts });
  }

  function glass(color, opts = {}) {
    return physical(color, {
      metalness: 0.05,
      roughness: 0.08,
      transmission: 0.55,
      thickness: 0.25,
      transparent: true,
      opacity: 0.92,
      ...opts,
    });
  }

  function basic(color, opts = {}) {
    return new THREE.MeshBasicMaterial({ color, toneMapped: false, ...opts });
  }

  function standard(color, opts = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.1, ...opts });
  }

  function ceramic(color, opts = {}) {
    return physical(color, {
      metalness: 0.02,
      roughness: 0.16,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      ...opts,
    });
  }

  function velvet(color, opts = {}) {
    return new THREE.MeshPhysicalMaterial({
      color,
      metalness: 0,
      roughness: 0.82,
      sheen: 1,
      sheenRoughness: 0.55,
      sheenColor: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.25),
      ...opts,
    });
  }

  function chrome(color = '#d7dde8', opts = {}) {
    return metal(color, { metalness: 1, roughness: 0.055, clearcoat: 1, ...opts });
  }

  function frosted(color, opts = {}) {
    return physical(color, {
      metalness: 0,
      roughness: 0.36,
      transmission: 0.68,
      thickness: 0.4,
      transparent: true,
      opacity: 0.94,
      clearcoat: 0.35,
      ...opts,
    });
  }

  function emissive(color, { intensity = 1.4, ...opts } = {}) {
    return new THREE.MeshStandardMaterial({
      color,
      emissive: new THREE.Color(color),
      emissiveIntensity: intensity,
      roughness: 0.4,
      metalness: 0.15,
      ...opts,
    });
  }

  function matcap(colors = {}, opts = {}) {
    return new THREE.MeshMatcapMaterial({
      matcap: texture.matcap(colors),
      ...opts,
    });
  }

  function iridescent({ speed = 0.06, intensity = 1 } = {}) {
    return shaderMaterial(`
      precision highp float;
      varying vec2 vUv;
      uniform float uTime;
      ${GLSL_NOISE}
      void main() {
        vec2 p = vUv - 0.5;
        float band = p.x * 0.65 + p.y * 0.35 + uTime * ${speed.toFixed(4)};
        vec3 col = rrSpectrum(band) * ${intensity.toFixed(3)};
        float sheen = pow(max(0.0, 1.0 - abs(p.x + p.y - 0.25)), 10.0);
        col += sheen * 0.35;
        gl_FragColor = vec4(col, 1.0);
        ${OUTPUT_CHUNKS}
      }
    `, { uTime: { value: 0 } });
  }

  const CORE_VARIANTS = {
    brushed: 0, molten: 1, faceted: 2, ice: 3, prism: 4, void: 5,
    sunburst: 6, chroma: 7, rings: 8, grid: 9, waves: 10, hologram: 11,
  };

  function core({ variant = 'brushed', palette, locked = false, levels = 0, dither = false } = {}) {
    const pal = palette || [new THREE.Color('#888888'), new THREE.Color('#444444'), new THREE.Color('#ffffff')];
    const v = CORE_VARIANTS[variant] ?? 0;
    const mat = shaderMaterial(`
      precision highp float;
      varying vec2 vUv;
      uniform float uTime;
      uniform float uVariant;
      uniform float uLocked;
      uniform float uLevels;
      uniform float uDither;
      uniform vec3 uA;
      uniform vec3 uB;
      uniform vec3 uC;
      ${GLSL_NOISE}
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = clamp(length(p), 0.0, 1.0);
        float ang = atan(p.y, p.x);
        float t = uTime;
        vec3 col = uB;

        if (uVariant < 0.5) {                 /* brushed metal */
          float brush = 0.92 + 0.08 * sin(r * 95.0);
          col = mix(uB, uA, 0.35 + 0.65 * (1.0 - r)) * brush;
          float sheen = pow(max(0.0, 1.0 - abs(p.x * 0.8 + p.y * 0.6 - sin(t * 0.35) * 0.4)), 18.0);
          col += sheen * uC * 0.28;
        } else if (uVariant < 1.5) {          /* molten */
          float n = rrFbm(p * 3.2 + vec2(0.0, -t * 0.45));
          col = mix(uB, uA, smoothstep(0.2, 0.85, n));
          col = mix(col, uC, pow(1.0 - r, 2.0) * 0.75 + smoothstep(0.72, 0.95, n) * 0.25);
        } else if (uVariant < 2.5) {          /* faceted gem */
          float facet = 0.72 + 0.28 * abs(sin(ang * 4.0));
          col = mix(uB, uA, (1.0 - r) * 0.75 + 0.25) * facet;
          col += uC * pow(1.0 - r, 5.0) * 0.5;
          col += smoothstep(0.035, 0.0, abs(sin(ang * 4.0))) * uC * 0.15;
        } else if (uVariant < 3.5) {          /* ice */
          float bands = 0.5 + 0.5 * sin(r * 46.0 - t * 0.9);
          col = mix(uB, uA, 0.25 + 0.75 * (1.0 - r));
          col = mix(col, uC, bands * 0.28);
          col += uC * pow(1.0 - r, 6.0) * 0.35;
        } else if (uVariant < 4.5) {          /* prism */
          float hue = fract(ang / 6.2831853 + r * 0.45 + t * 0.025);
          col = mix(uB * 0.35, rrSpectrum(hue), 0.78);
          col += uC * pow(1.0 - r, 4.0) * 0.4;
        } else if (uVariant < 5.5) {          /* void */
          float n = rrFbm(p * 4.0 + t * 0.08);
          col = uB * 0.32 + uA * 0.18 * (1.0 - r) + n * 0.05;
          vec2 cell = floor((p + 1.0) * 28.0);
          float star = step(0.975, rrHash(cell));
          float tw = 0.5 + 0.5 * sin(t * 2.5 + rrHash(cell + 7.0) * 40.0);
          col += star * tw * uC;
          col += uA * pow(1.0 - r, 3.0) * 0.4;
        } else if (uVariant < 6.5) {          /* sunburst */
          float rays = pow(abs(sin(ang * 10.0 + t * 0.15)), 10.0);
          col = mix(uB, uA, 0.35 + 0.65 * (1.0 - r));
          col = mix(col, uC, rays * 0.35);
          col += uC * pow(1.0 - r, 3.0) * 0.3;
        } else if (uVariant < 7.5) {          /* chroma */
          float hue = fract(ang / 6.2831853 - r * 0.35 - t * 0.05);
          col = mix(uB * 0.4, rrSpectrum(hue), 0.8);
          col += uC * pow(1.0 - r, 5.0) * 0.35;
        } else if (uVariant < 8.5) {          /* concentric rings */
          float ring = 0.5 + 0.5 * sin(r * 55.0 - t * 0.8);
          col = mix(uB, uA, 0.25 + 0.75 * (1.0 - r));
          col = mix(col, uC, ring * 0.3);
        } else if (uVariant < 9.5) {          /* pixel grid */
          vec2 g = abs(fract(p * 5.0) - 0.5);
          float line = smoothstep(0.46, 0.5, max(g.x, g.y));
          col = mix(uB, uA, line * 0.6 + (1.0 - r) * 0.3);
          col += uC * pow(1.0 - r, 5.0) * 0.25;
        } else if (uVariant < 10.5) {         /* waves */
          float w = 0.5 + 0.5 * sin(p.x * 8.0 + sin(p.y * 6.0 + t * 0.6) + t * 0.4);
          col = mix(uB, uA, w * 0.65 + (1.0 - r) * 0.3);
          col += uC * pow(1.0 - r, 4.0) * 0.3;
        } else {                              /* hologram */
          float scan = 0.82 + 0.18 * sin(vUv.y * 160.0 - t * 3.0);
          float hue = fract(vUv.y * 0.4 + t * 0.04);
          col = mix(uB * 0.5, rrSpectrum(hue), 0.65) * scan;
          col += uC * pow(1.0 - r, 4.0) * 0.35;
        }

        col += smoothstep(0.7, 0.98, r) * uA * 0.22;
        col += (1.0 - r) * uC * 0.05;
        if (uLocked > 0.5) {
          float g = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = vec3(g * 0.5);
        }
        if (uLevels > 1.0) {
          float d = uDither > 0.5 ? rrDither(gl_FragCoord.xy) : 0.5;
          col = floor(clamp(col, 0.0, 1.0) * uLevels + d) / uLevels;
        }
        gl_FragColor = vec4(col, 1.0);
        ${OUTPUT_CHUNKS}
      }
    `, {
      uTime: { value: 0 },
      uVariant: { value: v },
      uLocked: { value: locked ? 1 : 0 },
      uLevels: { value: levels },
      uDither: { value: dither ? 1 : 0 },
      uA: { value: pal[0] },
      uB: { value: pal[1] },
      uC: { value: pal[2] },
    });
    mat.userData.variant = variant;
    return mat;
  }

  function toon(color, opts = {}) {
    return new THREE.MeshToonMaterial({ color, ...opts });
  }

  function wireframe(color, opts = {}) {
    return new THREE.MeshBasicMaterial({
      color,
      wireframe: true,
      transparent: true,
      opacity: 0.6,
      toneMapped: false,
      ...opts,
    });
  }

  function hologram({ color = '#88ccff', speed = 1, scan = 140 } = {}) {
    const c = new THREE.Color(color);
    return shaderMaterial(`
      precision highp float;
      varying vec2 vUv;
      uniform float uTime;
      uniform vec3 uColor;
      void main() {
        float line = 0.75 + 0.25 * sin(vUv.y * ${scan.toFixed(1)} - uTime * 4.0 * ${speed.toFixed(3)});
        float edge = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.75, vUv.y);
        vec3 col = uColor * (0.35 + 0.65 * line);
        gl_FragColor = vec4(col, (0.25 + 0.35 * line) * edge);
        ${OUTPUT_CHUNKS}
      }
    `, { uTime: { value: 0 }, uColor: { value: c } }, { transparent: true, side: THREE.DoubleSide });
  }

  function dissolve({ color = '#ffffff', edge = '#f0abfc', progress = 0, scale = 5 } = {}) {
    const c = new THREE.Color(color);
    const e = new THREE.Color(edge);
    return shaderMaterial(`
      precision highp float;
      varying vec2 vUv;
      uniform float uTime;
      uniform float uProgress;
      uniform float uScale;
      uniform vec3 uColor;
      uniform vec3 uEdge;
      ${GLSL_NOISE}
      void main() {
        float n = rrFbm(vUv * uScale);
        if (n < uProgress) discard;
        float band = smoothstep(uProgress, uProgress + 0.08, n);
        vec3 col = mix(uEdge, uColor, band);
        gl_FragColor = vec4(col, 1.0);
        ${OUTPUT_CHUNKS}
      }
    `, {
      uTime: { value: 0 },
      uProgress: { value: progress },
      uScale: { value: scale },
      uColor: { value: c },
      uEdge: { value: e },
    });
  }

  function gradient({ colors = ['#ffffff', '#8899aa', '#111318'], axis = 'y', sheen = 0.25 } = {}) {
    const stops = colors.map((c) => new THREE.Color(c));
    while (stops.length < 3) stops.push(stops[stops.length - 1].clone());
    return shaderMaterial(`
      precision highp float;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      uniform vec3 uA;
      uniform vec3 uB;
      uniform vec3 uC;
      uniform float uAxis;
      uniform float uSheen;
      void main() {
        float t = uAxis < 0.5 ? vUv.x : (uAxis < 1.5 ? vUv.y : clamp(length(vUv - 0.5) * 1.4, 0.0, 1.0));
        vec3 col = t < 0.5
          ? mix(uA, uB, smoothstep(0.0, 0.5, t))
          : mix(uB, uC, smoothstep(0.5, 1.0, t));
        float ndv = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
        col *= 0.72 + 0.28 * ndv;
        col += uSheen * pow(1.0 - ndv, 3.0);
        gl_FragColor = vec4(col, 1.0);
        ${OUTPUT_CHUNKS}
      }
    `, {
      uA: { value: stops[0] },
      uB: { value: stops[1] },
      uC: { value: stops[2] },
      uAxis: { value: axis === 'x' ? 0 : axis === 'y' ? 1 : 2 },
      uSheen: { value: sheen },
    }, {
      vertex: `
        varying vec2 vUv;
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
    });
  }

  function fresnel({ color = '#88ccff', power = 2.5, intensity = 1 } = {}) {
    return shaderMaterial(`
      precision highp float;
      varying vec3 vN;
      varying vec3 vV;
      uniform vec3 uColor;
      uniform float uPower;
      uniform float uIntensity;
      void main() {
        float f = pow(1.0 - clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0), uPower);
        gl_FragColor = vec4(uColor * f * uIntensity, f);
        ${OUTPUT_CHUNKS}
      }
    `, {
      uColor: { value: new THREE.Color(color) },
      uPower: { value: power },
      uIntensity: { value: intensity },
    }, {
      transparent: true,
      vertex: `
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
    });
  }

  function lava({ a = '#1a0500', b = '#ff5a0a', c = '#ffe08a', speed = 0.35, scale = 3.5 } = {}) {
    return shaderMaterial(`
      precision highp float;
      varying vec2 vUv;
      uniform float uTime;
      uniform float uSpeed;
      uniform float uScale;
      uniform vec3 uA;
      uniform vec3 uB;
      uniform vec3 uC;
      ${GLSL_NOISE}
      void main() {
        vec2 p = vUv * uScale;
        float n = rrFbm(p + vec2(0.0, -uTime * uSpeed));
        float veins = smoothstep(0.32, 0.72, n + 0.18 * rrFbm(p * 2.3 + uTime * uSpeed * 0.4));
        vec3 col = mix(uA, uB, smoothstep(0.18, 0.68, n));
        col = mix(col, uC, pow(veins, 3.0));
        gl_FragColor = vec4(col, 1.0);
        ${OUTPUT_CHUNKS}
      }
    `, {
      uTime: { value: 0 },
      uSpeed: { value: speed },
      uScale: { value: scale },
      uA: { value: new THREE.Color(a) },
      uB: { value: new THREE.Color(b) },
      uC: { value: new THREE.Color(c) },
    });
  }

  const materials = {
    physical, standard, metal, chrome, glass, frosted, ceramic, velvet,
    basic, emissive, matcap, iridescent, gradient, fresnel, lava, core,
    toon, wireframe, hologram, dissolve,
    shader: shaderMaterial,
  };

  /* ==========================================================
     ENVIRONMENT — generated studio reflections, no image assets
     ========================================================== */
  const envCache = new Map();

  function studioEnvironment({ key = 'studio', room = '#171820', sigma = 0.05 } = {}) {
    if (!renderer) return null;
    if (envCache.has(key)) return envCache.get(key);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const roomMesh = new THREE.Mesh(
      new THREE.BoxGeometry(12, 12, 12),
      new THREE.MeshBasicMaterial({ color: room, side: THREE.BackSide })
    );
    envScene.add(roomMesh);

    const panel = (color, intensity, position, size) => {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(intensity),
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size[0], size[1]), mat);
      mesh.position.set(position[0], position[1], position[2]);
      mesh.lookAt(0, 0, 0);
      envScene.add(mesh);
    };
    panel('#ffffff', 5.0, [-3.2, 3.8, 2.4], [3.5, 2.4]);
    panel('#a9c7ff', 2.4, [3.4, 1.4, 1.2], [2.0, 3.2]);
    panel('#ffd6ad', 1.8, [0.5, -2.8, -2.6], [3.0, 1.8]);

    const rt = pmrem.fromScene(envScene, sigma);
    envCache.set(key, rt.texture);
    envScene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    pmrem.dispose();
    return rt.texture;
  }

  function applyEnvironment(scene, value = true) {
    if (!scene || value === false || value === null) return null;
    if (value && value.isTexture) {
      scene.environment = value;
      return value;
    }
    const opts = typeof value === 'object' ? value : {};
    const env = studioEnvironment(opts);
    if (env) scene.environment = env;
    return env;
  }

  /* ==========================================================
     LIGHTING RIGS
     ========================================================== */
  const LIGHT_PRESETS = {
    studio: { hemi: 0.9, key: 2.0, rim: 10, fill: 0.55 },
    soft: { hemi: 1.15, key: 1.4, rim: 6, fill: 0.8 },
    dramatic: { hemi: 0.45, key: 2.6, rim: 14, fill: 0.25 },
    neon: { hemi: 0.5, key: 1.2, rim: 18, fill: 1.1 },
    flat: { hemi: 1.25, key: 1.1, rim: 2, fill: 1.0 },
  };

  function lights(scene, accent, opts = {}) {
    const p = { ...(LIGHT_PRESETS[opts.preset] || LIGHT_PRESETS.studio), ...opts };
    const hemi = new THREE.HemisphereLight(0xffffff, 0x111118, p.hemi ?? 0.9);
    const key = new THREE.DirectionalLight(0xffffff, p.key ?? 2.0);
    key.position.set(1.6, 2.6, 3);
    const rim = new THREE.PointLight(accent, p.rim ?? 10, 8, 2);
    rim.position.set(-1.4, 0.8, 1.4);
    const fill = new THREE.DirectionalLight(accent, p.fill ?? 0.55);
    fill.position.set(-2, 0.5, -1);
    scene.add(hemi, key, rim, fill);
    if (p.shadows && renderer) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      key.castShadow = true;
      const mapSize = clamp(p.shadowMapSize || 1024, 256, 2048);
      key.shadow.mapSize.set(mapSize, mapSize);
      key.shadow.camera.left = -2.5;
      key.shadow.camera.right = 2.5;
      key.shadow.camera.top = 2.5;
      key.shadow.camera.bottom = -2.5;
      key.shadow.camera.near = 0.1;
      key.shadow.camera.far = 12;
      key.shadow.bias = p.shadowBias ?? -0.0005;
      key.shadow.radius = 3;
    }
    return {
      hemi, key, rim, fill,
      update(t) {
        key.position.x = 1.6 + Math.sin(t * 0.35) * 0.7;
        rim.position.y = 0.8 + Math.sin(t * 0.5) * 0.2;
      },
    };
  }

  /* ==========================================================
     STAGE — pedestal, floor shadow, lights, button anchor
     ========================================================== */
  function pedestal(ctx, opts = {}) {
    const w = opts.w ?? 1.45, h = opts.h ?? 1.0, d = opts.d ?? 0.48;
    const shape = opts.shape || 'rounded';
    let geo;
    if (shape === 'cylinder' || shape === 'disc' || shape === 'hex') {
      const radius = opts.radius ?? Math.min(w, h) * 0.5;
      const depth = opts.depth ?? d;
      const segments = opts.segments ?? (shape === 'hex' ? 6 : 64);
      geo = new THREE.CylinderGeometry(radius, radius * (opts.taper ?? 1), depth, segments, 1, false);
      geo.rotateX(Math.PI / 2);
    } else if (shape === 'gem') {
      geo = new THREE.OctahedronGeometry(opts.radius ?? 0.65, opts.detail ?? 0);
      geo.scale(w / 1.3, h / 1.3, d / 1.3);
    } else if (shape === 'box') {
      geo = new THREE.BoxGeometry(w, h, d);
    } else {
      geo = roundedBox(w, h, d, opts.radius ?? 0.09, opts.bevel ?? 0.05);
    }
    const mat = opts.material || physical(opts.color || ctx.palette[1], {
      metalness: opts.metalness ?? 0.55,
      roughness: opts.roughness ?? 0.34,
      clearcoat: opts.clearcoat ?? 0.75,
    });
    if (opts.pixelTexture || opts.bump !== undefined) {
      mat.bumpMap = pixelNoiseTexture(opts.seed || 1);
      mat.bumpScale = opts.bump ?? 0.012;
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = !!opts.shadows;
    mesh.receiveShadow = !!opts.shadows;
    if (opts.edges !== false) {
      const edge = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo, 28),
        new THREE.LineBasicMaterial({
          color: opts.edgeColor || ctx.accent,
          transparent: true,
          opacity: opts.edgeOpacity ?? 0.18,
          toneMapped: false,
        })
      );
      mesh.add(edge);
    }
    return mesh;
  }

  function floorShadow(ctx, opts = {}) {
    const mat = new THREE.MeshBasicMaterial({
      map: shadowTexture(ctx.style, ctx.locked),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(opts.w ?? 2.1, opts.h ?? 1.05), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(0, opts.y ?? -0.57, opts.z ?? 0.12);
    return mesh;
  }

  function stage(ctx, opts = {}) {
    const world = ctx.world;
    ctx.baseAngle = opts.angle ?? -0.38;
    world.rotation.y = ctx.baseAngle;

    if (opts.environment !== undefined) applyEnvironment(ctx.scene, opts.environment);

    const ped = opts.pedestal === false ? null : pedestal(ctx, {
      ...(opts.pedestal || {}),
      shadows: (opts.pedestal && opts.pedestal.shadows) ?? opts.shadows,
    });
    if (ped) world.add(ped);

    const shadow = opts.shadow === false ? null : floorShadow(ctx, opts.shadow || {});
    if (shadow) {
      shadow.receiveShadow = !!opts.shadows;
      world.add(shadow);
    }

    const rig = lights(ctx.scene, ctx.accent, {
      ...(opts.lights || {}),
      shadows: (opts.lights && opts.lights.shadows) ?? opts.shadows,
    });
    ctx.auto.push((t, dt) => rig.update(t, dt));

    const button = new THREE.Group();
    button.position.set(0, opts.buttonY ?? 0.02, opts.buttonZ ?? 0.40);
    world.add(button);

    return { world, pedestal: ped, shadow, lights: rig, button, group: button };
  }

  /* ==========================================================
     BUTTON BUILDER — shared base + core + label + glow
     ========================================================== */
  function buttonBase(ctx, opts = {}) {
    const kind = opts.shape || ctx.style.btn || 'circle';
    const radius = opts.radius ?? 0.32;
    const size = opts.size ?? 0.62;
    let shape;
    if (kind === 'circle' || kind === 'circle-double' || kind === 'circle-dashed' ||
        kind === 'circle-thick' || kind === 'circle-prism') {
      shape = circleShape(radius);
    } else if (kind === 'square') {
      shape = roundedRectShape(size, size, size * 0.16);
    } else {
      shape = roundedRectShape(size, size, size * 0.32);
    }
    const depth = opts.depth ?? 0.1;
    const bevel = opts.bevel ?? 0.035;
    const geo = extrude(shape, { depth, bevel, bevelSegments: 4, curveSegments: 48 });
    const mat = opts.material || physical(opts.color || ctx.palette[1], {
      metalness: opts.metalness ?? 0.62,
      roughness: opts.roughness ?? 0.26,
      clearcoat: 1,
    });
    return {
      mesh: new THREE.Mesh(geo, mat),
      geometry: geo,
      material: mat,
      zFront: depth / 2 + bevel,
      kind,
      radius,
      size,
    };
  }

  function addRing(ctx, button, base, opts = {}) {
    const type = opts.type || 'torus';
    const color = opts.color || ctx.accent;
    const mat = opts.material || metal(color, { roughness: opts.roughness ?? 0.18 });
    const z = base.zFront + (opts.z ?? 0.012);
    const group = new THREE.Group();

    if (type === 'rim') {
      const size = opts.size ?? base.size;
      const r = opts.radius ?? (base.kind === 'square' ? size * 0.16 : size * 0.32);
      const m = rim(size, size, r, opts.thickness ?? 0.035, mat, { depth: 0.02, bevel: 0.006 });
      m.position.z = z;
      group.add(m);
    } else if (type === 'dashed') {
      const g = segmentedRing(opts.count ?? 14, opts.radius ?? 0.27, mat, { dash: opts.dash });
      g.position.z = z;
      group.add(g);
    } else {
      const radii = type === 'double' ? [opts.radius ?? 0.25, opts.outer ?? 0.325]
        : type === 'thick' ? [opts.radius ?? 0.25]
        : [opts.radius ?? 0.255];
      const tubes = type === 'double' ? [opts.tube ?? 0.014, opts.outerTube ?? 0.008]
        : [opts.tube ?? (type === 'thick' ? 0.028 : 0.012)];
      radii.forEach((r, i) => {
        const t = torus(r, tubes[i] || tubes[0], mat);
        t.position.z = z;
        group.add(t);
      });
    }
    button.add(group);
    return group;
  }

  function label(ctx, text = 'ROLL', opts = {}) {
    const mat = new THREE.MeshBasicMaterial({
      map: labelTexture({ text, locked: ctx.locked, accent: ctx.accentHex }),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    return new THREE.Mesh(new THREE.PlaneGeometry(opts.size ?? 0.42, opts.size ?? 0.42), mat);
  }

  function standardButton(ctx, opts = {}) {
    const stage = opts.stage;
    const group = opts.group || (stage && stage.button);
    if (!group) throw new Error('standardButton requires { stage }');
    const base = buttonBase(ctx, opts);
    group.add(base.mesh);

    const coreRadius = opts.coreRadius ?? (base.kind === 'square' ? 0.22 : base.kind === 'squircle' ? 0.235 : 0.24);
    let coreMesh = null;
    let coreMat = null;
    if (opts.core !== false) {
      coreMat = opts.coreMaterial || core({
        variant: opts.variant || 'brushed',
        palette: ctx.palette,
        locked: ctx.locked,
        levels: opts.levels ?? (opts.pixelate ? 32 : 0),
        dither: opts.dither ?? !!opts.pixelate,
      });
      coreMesh = new THREE.Mesh(new THREE.CircleGeometry(coreRadius, opts.coreSegments ?? 64), coreMat);
      coreMesh.position.z = base.zFront + (opts.coreZ ?? 0.008);
      group.add(coreMesh);
    }

    const ring = opts.ring ? addRing(ctx, group, base, opts.ring) : null;

    let lab = null;
    if (opts.label !== false) {
      lab = label(ctx, opts.text || 'ROLL', { size: opts.labelSize || 0.42 });
      lab.position.z = base.zFront + (opts.labelZ ?? 0.04);
      group.add(lab);
    }

    let glow = null;
    if (opts.glow !== false) {
      glow = glowSprite(ctx.accent, {
        opacity: opts.glow ?? (ctx.locked ? 0.04 : 0.26),
        scale: opts.glowScale ?? 1.0,
      });
      glow.position.z = -0.05;
      group.add(glow);
    }

    if (opts.glowPulse && glow) {
      ctx.auto.push(motion.breathe(glow.material, {
        min: opts.glowPulse[0], max: opts.glowPulse[1], speed: opts.glowPulse[2] || 1.2,
      }));
    }

    return { stage, base, core: coreMesh, coreMaterial: coreMat, ring, label: lab, glow, group };
  }

  /* ==========================================================
     FX — glows, particles, orbiters, pulse rings
     ========================================================== */
  function glowSprite(color, { opacity = 0.28, scale = 1, position = null } = {}) {
    const mat = new THREE.SpriteMaterial({
      map: glowTexture(),
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(scale, scale, 1);
    if (position) sprite.position.set(position[0], position[1], position[2]);
    return sprite;
  }

  function particles(ctx, opts = {}) {
    const count = opts.count ?? 14;
    const spread = opts.spread ?? 0.55;
    const rnd = mulberry32(opts.seed ?? hashSeed(ctx.style.id));
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const a = rnd() * TAU;
      const r = spread * (0.35 + rnd() * 0.65);
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = (rnd() - 0.5) * spread;
      positions[i * 3 + 2] = Math.sin(a) * r * 0.6;
      phases[i] = rnd();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: opts.color || ctx.accent,
      size: opts.size ?? 0.022,
      transparent: true,
      opacity: opts.opacity ?? 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
      toneMapped: false,
    });
    const points = new THREE.Points(geo, mat);
    const base = positions.slice();
    const mode = opts.mode || 'drift';
    const speed = opts.speed ?? 1;
    const update = (t) => {
      if (mode === 'rise') {
        for (let i = 0; i < count; i++) {
          const y = base[i * 3 + 1] + ((t * 0.12 * speed + phases[i]) % 1) * spread;
          positions[i * 3 + 1] = y - spread * 0.5;
          positions[i * 3] = base[i * 3] + Math.sin(t * 1.4 + phases[i] * 9.0) * 0.02;
        }
        geo.attributes.position.needsUpdate = true;
      } else if (mode === 'orbit') {
        points.rotation.y = t * 0.18 * speed;
        points.rotation.z = Math.sin(t * 0.3) * 0.08;
      } else {
        points.rotation.y = t * 0.08 * speed;
        points.position.y = Math.sin(t * 0.8) * 0.015;
      }
      if (opts.pulse) mat.opacity = opts.pulse[0] + (opts.pulse[1] - opts.pulse[0]) * (0.5 + 0.5 * Math.sin(t * 1.5));
    };
    return { object: points, points, material: mat, geometry: geo, update };
  }

  function orbit(ctx, opts = {}) {
    const group = new THREE.Group();
    const count = opts.count ?? 3;
    const radius = opts.radius ?? 0.4;
    const mat = opts.material || metal(opts.color || ctx.accent, { emissive: opts.color || ctx.accent, emissiveIntensity: 0.25 });
    const items = [];
    for (let i = 0; i < count; i++) {
      const pivot = new THREE.Group();
      pivot.rotation.z = (i / count) * TAU;
      const item = opts.item || gem(opts.size ?? 0.035, mat, 0);
      item.position.x = radius;
      pivot.add(item);
      group.add(pivot);
      items.push(pivot);
    }
    group.rotation.x = opts.tilt ?? 0.35;
    const speed = opts.speed ?? 0.35;
    const update = (t, dt) => {
      group.rotation.y += dt * speed;
      group.rotation.z = Math.sin(t * 0.3) * 0.08;
    };
    return { object: group, group, items, update };
  }

  function pulseRing(ctx, opts = {}) {
    const mat = new THREE.MeshBasicMaterial({
      color: opts.color || ctx.accent,
      transparent: true,
      opacity: opts.opacity ?? 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(opts.radius ?? 0.34, opts.tube ?? 0.005, 8, 64), mat);
    const speed = opts.speed ?? 0.45;
    const min = opts.min ?? 0.85, max = opts.max ?? 1.35;
    const update = (t) => {
      const k = (t * speed) % 1;
      const s = lerp(min, max, k);
      mesh.scale.setScalar(s);
      mat.opacity = (1 - k) * (opts.opacity ?? 0.4);
    };
    return { object: mesh, mesh, material: mat, update };
  }

  function beam(ctx, opts = {}) {
    const mat = new THREE.MeshBasicMaterial({
      color: opts.color || ctx.accent,
      transparent: true,
      opacity: opts.opacity ?? 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(opts.radius ?? 0.05, opts.radius ?? 0.05, opts.height ?? 1.2, 24, 1, true),
      mat
    );
    if (opts.position) mesh.position.set(opts.position[0], opts.position[1], opts.position[2]);
    const base = mat.opacity;
    const update = (t) => { mat.opacity = base * (0.75 + 0.25 * Math.sin(t * (opts.speed ?? 1.4))); };
    return { object: mesh, mesh, material: mat, update };
  }

  function shockwave(ctx, opts = {}) {
    const mat = new THREE.MeshBasicMaterial({
      color: opts.color || ctx.accent,
      transparent: true,
      opacity: opts.opacity ?? 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 64), mat);
    const speed = opts.speed ?? 0.5;
    const min = opts.min ?? 0.25, max = opts.max ?? 0.7;
    const update = (t) => {
      const k = (t * speed) % 1;
      mesh.scale.setScalar(lerp(min, max, k));
      mat.opacity = (1 - k) * (opts.opacity ?? 0.5);
    };
    return { object: mesh, mesh, material: mat, update };
  }

  function dust(ctx, opts = {}) {
    return particles(ctx, {
      count: 26,
      size: 0.012,
      spread: 0.8,
      mode: 'drift',
      opacity: 0.35,
      speed: 0.4,
      ...opts,
    });
  }

  function trail(ctx, opts = {}) {
    const pts = (opts.points || [[0, -0.5, 0], [0.2, 0, 0], [0, 0.5, 0]])
      .map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.TubeGeometry(curve, opts.segments ?? 48, opts.radius ?? 0.008, 6, false);
    const mat = new THREE.MeshBasicMaterial({
      color: opts.color || ctx.accent,
      transparent: true,
      opacity: opts.opacity ?? 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    return { object: mesh, mesh, material: mat, geometry: geo };
  }

  function sparkles(ctx, opts = {}) {
    const count = opts.count ?? 22;
    const spread = opts.spread ?? 0.6;
    const rnd = mulberry32(opts.seed ?? hashSeed(`${ctx.style.id}:sparkles`));
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = rnd() * TAU;
      const r = spread * Math.sqrt(rnd());
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = (rnd() - 0.5) * spread;
      positions[i * 3 + 2] = Math.sin(a) * r * 0.65;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const starMap = texture.canvas(32, (c, s) => {
      const g = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.18, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.18)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, s, s);
      c.globalCompositeOperation = 'lighter';
      c.fillStyle = 'rgba(255,255,255,0.8)';
      c.fillRect(s / 2 - 1, 2, 2, s - 4);
      c.fillRect(2, s / 2 - 1, s - 4, 2);
    }, { key: 'fx:sparkle', srgb: true });
    const mat = new THREE.PointsMaterial({
      color: opts.color || ctx.accent,
      size: opts.size ?? 0.045,
      map: starMap,
      transparent: true,
      opacity: opts.opacity ?? 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
      toneMapped: false,
    });
    const points = new THREE.Points(geo, mat);
    const baseOpacity = mat.opacity;
    const speed = opts.speed ?? 1;
    const update = (t) => {
      points.rotation.y = t * 0.06 * speed;
      mat.opacity = baseOpacity * (0.7 + 0.3 * Math.sin(t * 2.2 * speed));
    };
    return { object: points, points, material: mat, geometry: geo, update };
  }

  function fireflies(ctx, opts = {}) {
    const count = opts.count ?? 18;
    const spread = opts.spread ?? 0.75;
    const rnd = mulberry32(opts.seed ?? hashSeed(`${ctx.style.id}:fireflies`));
    const positions = new Float32Array(count * 3);
    const base = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const color = new THREE.Color(opts.color || ctx.accent);
    for (let i = 0; i < count; i++) {
      base[i * 3] = (rnd() - 0.5) * spread;
      base[i * 3 + 1] = (rnd() - 0.5) * spread * 0.7;
      base[i * 3 + 2] = (rnd() - 0.5) * spread * 0.6;
      phases[i] = rnd() * TAU;
      const c = color.clone().lerp(new THREE.Color('#ffffff'), rnd() * 0.45);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    positions.set(base);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: opts.size ?? 0.022,
      map: glowTexture(),
      vertexColors: true,
      transparent: true,
      opacity: opts.opacity ?? 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const points = new THREE.Points(geo, mat);
    const speed = opts.speed ?? 0.8;
    const update = (t) => {
      for (let i = 0; i < count; i++) {
        positions[i * 3] = base[i * 3] + Math.sin(t * 0.9 * speed + phases[i]) * 0.06;
        positions[i * 3 + 1] = base[i * 3 + 1] + Math.cos(t * 0.7 * speed + phases[i] * 1.3) * 0.05;
        positions[i * 3 + 2] = base[i * 3 + 2] + Math.sin(t * 0.5 * speed + phases[i] * 0.7) * 0.04;
      }
      geo.attributes.position.needsUpdate = true;
      mat.opacity = (opts.opacity ?? 0.85) * (0.78 + 0.22 * Math.sin(t * 1.8 * speed));
    };
    return { object: points, points, material: mat, geometry: geo, update };
  }

  function vortex(ctx, opts = {}) {
    const count = opts.count ?? 70;
    const radius = opts.radius ?? 0.42;
    const height = opts.height ?? 0.9;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const k = i / count;
      const a = k * TAU * 5.5;
      const r = radius * (0.25 + 0.75 * k);
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = (k - 0.5) * height;
      positions[i * 3 + 2] = Math.sin(a) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: opts.color || ctx.accent,
      size: opts.size ?? 0.018,
      map: glowTexture(),
      transparent: true,
      opacity: opts.opacity ?? 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const points = new THREE.Points(geo, mat);
    const speed = opts.speed ?? 0.7;
    const update = (t) => {
      points.rotation.y = t * speed;
      points.rotation.z = Math.sin(t * 0.4) * 0.08;
      points.scale.y = 1 + Math.sin(t * 0.8) * 0.04;
    };
    return { object: points, points, material: mat, geometry: geo, update };
  }

  function energyOrb(ctx, opts = {}) {
    const group = new THREE.Group();
    const radius = opts.radius ?? 0.16;
    const color = opts.color || ctx.accent;
    const coreMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: opts.opacity ?? 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const core = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 20), coreMat);
    group.add(core);
    const glow = glowSprite(color, { opacity: 0.55, scale: radius * 7 });
    group.add(glow);
    const rings = [];
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    for (let i = 0; i < (opts.rings ?? 2); i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(radius * (1.5 + i * 0.45), radius * 0.035, 8, 64), ringMat);
      ring.rotation.set(i * 1.1, i * 0.7, 0);
      group.add(ring);
      rings.push(ring);
    }
    const update = (t, dt) => {
      const s = 1 + Math.sin(t * 1.8) * 0.06;
      core.scale.setScalar(s);
      glow.material.opacity = 0.45 + Math.sin(t * 1.4) * 0.12;
      rings.forEach((r, i) => {
        r.rotation.x += dt * (0.35 + i * 0.2);
        r.rotation.y += dt * (0.5 + i * 0.15);
      });
    };
    return { object: group, group, core, rings, material: coreMat, update };
  }

  function smoke(ctx, opts = {}) {
    const group = new THREE.Group();
    const count = opts.count ?? 8;
    const color = opts.color || ctx.accent;
    const sprites = [];
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: glowTexture(),
        color,
        transparent: true,
        opacity: 0.06,
        depthWrite: false,
        toneMapped: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.userData.phase = i / count;
      sprite.userData.x = (i % 2 ? 1 : -1) * (0.05 + (i / count) * 0.12);
      group.add(sprite);
      sprites.push(sprite);
    }
    const speed = opts.speed ?? 0.15;
    const update = (t) => {
      sprites.forEach((s) => {
        const k = (t * speed + s.userData.phase) % 1;
        s.position.set(s.userData.x + Math.sin(k * 5 + s.userData.phase * 8) * 0.05, k * 0.8 - 0.25, 0);
        const scale = 0.08 + k * 0.4;
        s.scale.set(scale, scale, 1);
        s.material.opacity = Math.sin(k * Math.PI) * (opts.opacity ?? 0.09);
      });
    };
    return { object: group, group, sprites, update };
  }

  function lightning(ctx, opts = {}) {
    const from = opts.from || [-0.4, -0.4, 0];
    const to = opts.to || [0.4, 0.4, 0];
    const segments = opts.segments ?? 12;
    const positions = new Float32Array((segments + 1) * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: opts.color || ctx.accent,
      transparent: true,
      opacity: opts.opacity ?? 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const line = new THREE.Line(geo, mat);
    const rnd = mulberry32(opts.seed ?? 5);
    let lastStep = -1;
    const update = (t) => {
      const step = Math.floor(t * 14);
      if (step === lastStep) return;
      lastStep = step;
      for (let i = 0; i <= segments; i++) {
        const k = i / segments;
        const envelope = Math.sin(k * Math.PI);
        positions[i * 3] = lerp(from[0], to[0], k) + (rnd() - 0.5) * 0.12 * envelope;
        positions[i * 3 + 1] = lerp(from[1], to[1], k) + (rnd() - 0.5) * 0.12 * envelope;
        positions[i * 3 + 2] = lerp(from[2], to[2], k) + (rnd() - 0.5) * 0.05 * envelope;
      }
      geo.attributes.position.needsUpdate = true;
      mat.opacity = (opts.opacity ?? 0.75) * (0.35 + rnd() * 0.65);
    };
    return { object: line, line, material: mat, geometry: geo, update };
  }

  const fx = {
    glow: glowSprite,
    particles,
    sparkles,
    fireflies,
    vortex,
    energyOrb,
    smoke,
    lightning,
    orbit,
    pulseRing,
    label,
    beam,
    shockwave,
    dust,
    trail,
  };

  /* ==========================================================
     POST — optional screen-space effects, never forced.
     A pedestal opts in with ctx.post.push(api.post.vignette())
     or a definition's `post: [...]` / `render: { pixelate }`.
     ========================================================== */
  const POST_VERTEX = `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `;

  function postEffect(name, fragment, uniforms = {}) {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        ...uniforms,
      },
      vertexShader: POST_VERTEX,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D tDiffuse;
        uniform float uTime;
        ${fragment.replace(/}\s*$/, '\n#include <colorspace_fragment>\n}')}
      `,
      depthTest: false,
      depthWrite: false,
    });
    return { name, material, uniforms: material.uniforms };
  }

  const post = {
    custom: (fragment, uniforms) => postEffect('custom', fragment, uniforms),

    /* optional retro pixelation — the engine itself is smooth */
    pixelate({ size = PIXEL, levels = 0, dither = false } = {}) {
      return postEffect('pixelate', `
        uniform float uSize;
        uniform float uLevels;
        uniform float uDither;
        ${GLSL_NOISE}
        void main() {
          vec2 cells = vec2(max(2.0, uSize));
          vec2 uv = (floor(vUv * cells) + 0.5) / cells;
          vec4 col = texture2D(tDiffuse, uv);
          if (uLevels > 1.0) {
            float d = uDither > 0.5 ? rrDither(gl_FragCoord.xy) : 0.5;
            col.rgb = floor(clamp(col.rgb, 0.0, 1.0) * uLevels + d) / uLevels;
          }
          gl_FragColor = col;
        }
      `, {
        uSize: { value: size },
        uLevels: { value: levels },
        uDither: { value: dither ? 1 : 0 },
      });
    },

    vignette({ strength = 0.3, softness = 0.62 } = {}) {
      return postEffect('vignette', `
        uniform float uStrength;
        uniform float uSoftness;
        void main() {
          vec4 col = texture2D(tDiffuse, vUv);
          float d = length((vUv - 0.5) * vec2(1.0, 0.85));
          float v = 1.0 - smoothstep(uSoftness - 0.35, uSoftness, d);
          col.rgb *= mix(1.0 - uStrength, 1.0, v);
          gl_FragColor = col;
        }
      `, { uStrength: { value: strength }, uSoftness: { value: softness } });
    },

    bloom({ strength = 0.3, threshold = 0.62, radius = 0.008 } = {}) {
      return postEffect('bloom', `
        uniform float uStrength;
        uniform float uThreshold;
        uniform float uRadius;
        void main() {
          vec4 col = texture2D(tDiffuse, vUv);
          vec3 sum = vec3(0.0);
          for (int x = -1; x <= 1; x++) {
            for (int y = -1; y <= 1; y++) {
              vec2 off = vec2(float(x), float(y)) * uRadius;
              vec3 c = texture2D(tDiffuse, vUv + off).rgb;
              sum += max(c - uThreshold, 0.0);
            }
          }
          col.rgb += sum * (uStrength / 9.0);
          gl_FragColor = col;
        }
      `, {
        uStrength: { value: strength },
        uThreshold: { value: threshold },
        uRadius: { value: radius },
      });
    },

    chromatic({ amount = 0.002 } = {}) {
      return postEffect('chromatic', `
        uniform float uAmount;
        void main() {
          vec2 d = (vUv - 0.5) * uAmount;
          vec4 col = texture2D(tDiffuse, vUv);
          col.r = texture2D(tDiffuse, vUv + d).r;
          col.b = texture2D(tDiffuse, vUv - d).b;
          gl_FragColor = col;
        }
      `, { uAmount: { value: amount } });
    },

    grain({ amount = 0.04 } = {}) {
      return postEffect('grain', `
        uniform float uAmount;
        ${GLSL_NOISE}
        void main() {
          vec4 col = texture2D(tDiffuse, vUv);
          float n = rrHash(vUv * 913.7 + fract(uTime) * 17.0) - 0.5;
          col.rgb += n * uAmount;
          gl_FragColor = col;
        }
      `, { uAmount: { value: amount } });
    },

    scanlines({ intensity = 0.08, count = 240.0 } = {}) {
      return postEffect('scanlines', `
        uniform float uIntensity;
        uniform float uCount;
        void main() {
          vec4 col = texture2D(tDiffuse, vUv);
          float line = 0.5 + 0.5 * sin(vUv.y * uCount * 3.14159265);
          col.rgb *= 1.0 - uIntensity * line;
          gl_FragColor = col;
        }
      `, { uIntensity: { value: intensity }, uCount: { value: count } });
    },

    colorGrade({ exposure = 1, contrast = 1, saturation = 1, tint = '#ffffff' } = {}) {
      const c = new THREE.Color(tint);
      return postEffect('colorGrade', `
        uniform float uExposure;
        uniform float uContrast;
        uniform float uSaturation;
        uniform vec3 uTint;
        void main() {
          vec4 col = texture2D(tDiffuse, vUv);
          col.rgb *= uExposure;
          col.rgb = (col.rgb - 0.5) * uContrast + 0.5;
          float g = dot(col.rgb, vec3(0.2126, 0.7152, 0.0722));
          col.rgb = mix(vec3(g), col.rgb, uSaturation) * uTint;
          gl_FragColor = col;
        }
      `, {
        uExposure: { value: exposure },
        uContrast: { value: contrast },
        uSaturation: { value: saturation },
        uTint: { value: c },
      });
    },

    blur({ radius = 0.004 } = {}) {
      return postEffect('blur', `
        uniform float uRadius;
        void main() {
          vec4 col = vec4(0.0);
          for (int x = -1; x <= 1; x++) {
            for (int y = -1; y <= 1; y++) {
              col += texture2D(tDiffuse, vUv + vec2(float(x), float(y)) * uRadius);
            }
          }
          gl_FragColor = col / 9.0;
        }
      `, { uRadius: { value: radius } });
    },

    /* high-quality helpers — all optional, all chainable */
    fxaa() {
      return postEffect('fxaa', `
        uniform vec2 uResolution;
        float rrLuma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
        void main() {
          vec2 px = 1.0 / uResolution;
          vec3 rgbNW = texture2D(tDiffuse, vUv + vec2(-1.0, -1.0) * px).rgb;
          vec3 rgbNE = texture2D(tDiffuse, vUv + vec2( 1.0, -1.0) * px).rgb;
          vec3 rgbSW = texture2D(tDiffuse, vUv + vec2(-1.0,  1.0) * px).rgb;
          vec3 rgbSE = texture2D(tDiffuse, vUv + vec2( 1.0,  1.0) * px).rgb;
          vec4 col = texture2D(tDiffuse, vUv);
          float lumaNW = rrLuma(rgbNW), lumaNE = rrLuma(rgbNE);
          float lumaSW = rrLuma(rgbSW), lumaSE = rrLuma(rgbSE);
          float lumaMin = min(rrLuma(col.rgb), min(min(lumaNW, lumaNE), min(lumaSW, lumaSE)));
          float lumaMax = max(rrLuma(col.rgb), max(max(lumaNW, lumaNE), max(lumaSW, lumaSE)));
          vec2 dir = vec2(-((lumaNW + lumaNE) - (lumaSW + lumaSE)),
                           ((lumaNW + lumaSW) - (lumaNE + lumaSE)));
          float reduce = max((lumaNW + lumaNE + lumaSW + lumaSE) * 0.03125, 0.0078125);
          float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
          dir = clamp(dir * rcp, -8.0, 8.0) * px;
          vec3 a = 0.5 * (
            texture2D(tDiffuse, vUv + dir * (1.0 / 3.0 - 0.5)).rgb +
            texture2D(tDiffuse, vUv + dir * (2.0 / 3.0 - 0.5)).rgb);
          vec3 b = a * 0.5 + 0.25 * (
            texture2D(tDiffuse, vUv + dir * -0.5).rgb +
            texture2D(tDiffuse, vUv + dir * 0.5).rgb);
          float lumaB = rrLuma(b);
          gl_FragColor = vec4((lumaB < lumaMin || lumaB > lumaMax) ? a : b, col.a);
        }
      `);
    },

    sharpen({ amount = 0.35, radius = 0.002 } = {}) {
      return postEffect('sharpen', `
        uniform float uAmount;
        uniform float uRadius;
        void main() {
          vec4 col = texture2D(tDiffuse, vUv);
          vec3 blur =
            texture2D(tDiffuse, vUv + vec2( uRadius, 0.0)).rgb +
            texture2D(tDiffuse, vUv + vec2(-uRadius, 0.0)).rgb +
            texture2D(tDiffuse, vUv + vec2(0.0,  uRadius)).rgb +
            texture2D(tDiffuse, vUv + vec2(0.0, -uRadius)).rgb;
          blur *= 0.25;
          col.rgb = clamp(col.rgb + (col.rgb - blur) * uAmount, 0.0, 1.0);
          gl_FragColor = col;
        }
      `, { uAmount: { value: amount }, uRadius: { value: radius } });
    },

    halftone({ scale = 7.0, angle = 0.4, intensity = 0.35 } = {}) {
      return postEffect('halftone', `
        uniform float uScale;
        uniform float uAngle;
        uniform float uIntensity;
        void main() {
          vec4 col = texture2D(tDiffuse, vUv);
          float luma = dot(col.rgb, vec3(0.2126, 0.7152, 0.0722));
          float s = sin(uAngle), c = cos(uAngle);
          vec2 p = mat2(c, -s, s, c) * gl_FragCoord.xy / uScale;
          vec2 cell = fract(p) - 0.5;
          float dotR = length(cell);
          float ink = 1.0 - smoothstep(luma * 0.6, luma * 0.6 + 0.06, dotR);
          col.rgb = mix(col.rgb, col.rgb * (1.0 - ink) + ink * 0.08, uIntensity);
          gl_FragColor = col;
        }
      `, {
        uScale: { value: scale },
        uAngle: { value: angle },
        uIntensity: { value: intensity },
      });
    },
  };

  function createPostProcessor(scene, camera, effects, size, quality = {}) {
    const opts = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
    };
    const a = new THREE.WebGLRenderTarget(size, size, opts);
    a.texture.colorSpace = THREE.SRGBColorSpace;
    const samples = quality.multisample === false ? 0 : (renderer.capabilities.isWebGL2 ? 4 : 0);
    a.samples = samples;
    const b = a.clone();
    b.texture.colorSpace = THREE.SRGBColorSpace;
    b.samples = samples;

    const quadScene = new THREE.Scene();
    const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
    quad.frustumCulled = false;
    quadScene.add(quad);

    let current = a, next = b;

    function render(t) {
      current = a;
      next = b;
      renderer.setRenderTarget(current);
      renderer.render(scene, camera);

      for (let i = 0; i < effects.length; i++) {
        const fx = effects[i];
        const mat = fx.material;
        if (mat.uniforms.tDiffuse) mat.uniforms.tDiffuse.value = current.texture;
        if (mat.uniforms.uTime) mat.uniforms.uTime.value = t;
        if (mat.uniforms.uResolution) mat.uniforms.uResolution.value.set(size, size);
        quad.material = mat;
        const last = i === effects.length - 1;
        renderer.setRenderTarget(last ? null : next);
        renderer.render(quadScene, quadCam);
        if (!last) {
          const tmp = current;
          current = next;
          next = tmp;
        }
      }
    }

    function dispose() {
      a.dispose();
      b.dispose();
      quad.geometry.dispose();
      for (const fx of effects) fx.material.dispose();
    }

    return { render, dispose };
  }

  /* ==========================================================
     DEFAULT PEDESTAL — used if a child script is missing
     ========================================================== */
  function defaultBuild(ctx) {
    const stageRig = stage(ctx);
    const variant = ['brushed', 'molten', 'faceted', 'ice', 'prism', 'void', 'sunburst', 'chroma'][ctx.index] || 'brushed';
    const ringType = {
      'circle-double': 'double',
      'circle-dashed': 'dashed',
      'circle-thick': 'thick',
      'circle-prism': 'iridescent',
      squircle: 'rim',
      square: 'rim',
    }[ctx.style.btn] || 'torus';
    const btn = standardButton(ctx, {
      stage: stageRig,
      variant,
      ring: { type: ringType, material: ringType === 'iridescent' ? iridescent({ speed: 0.08 }) : null },
      glowPulse: [0.18, 0.3, 1.2],
    });
    return {
      update: compose(
        motion.float(btn.group, { amplitude: 0.01, speed: 1.0 }),
        motion.sway(btn.group, { amplitude: 0.03, speed: 0.45 })
      ),
    };
  }

  /* ==========================================================
     RENDERER / MOUNT / INTERACTION
     ========================================================== */
  function available() {
    if (failed) return false;
    if (!THREE) return false;
    if (renderer) return true;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(1);
      renderer.setSize(RENDER, RENDER, false);
      renderer.setClearColor(0x000000, 0);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.domElement.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        failed = true;
      });
      return true;
    } catch (err) {
      failed = true;
      renderer = null;
      return false;
    }
  }

  function createCamera(opts = {}) {
    const aspect = opts.aspect ?? 1;
    let camera;
    if (opts.orthographic) {
      const size = opts.size ?? 2.2;
      camera = new THREE.OrthographicCamera(
        -size * aspect / 2, size * aspect / 2, size / 2, -size / 2,
        opts.near ?? 0.1, opts.far ?? 50
      );
    } else {
      camera = new THREE.PerspectiveCamera(
        opts.fov ?? 30, aspect, opts.near ?? 0.1, opts.far ?? 50
      );
    }
    const p = opts.position || [0, 0.85, 4.0];
    camera.position.set(p[0], p[1], p[2]);
    const target = opts.target || [0, -0.05, 0];
    camera.lookAt(target[0], target[1], target[2]);
    camera.userData.target = new THREE.Vector3(target[0], target[1], target[2]);
    return camera;
  }

  function configureCamera(camera, opts = {}) {
    if (!opts) return camera;
    const needsOrtho = opts.orthographic !== undefined
      ? !!opts.orthographic
      : !!camera.isOrthographicCamera;
    if (needsOrtho !== !!camera.isOrthographicCamera) {
      return createCamera(opts);
    }
    if (!needsOrtho && opts.fov !== undefined) camera.fov = opts.fov;
    if (opts.aspect !== undefined && !needsOrtho) camera.aspect = opts.aspect;
    if (opts.near !== undefined) camera.near = opts.near;
    if (opts.far !== undefined) camera.far = opts.far;
    if (needsOrtho && opts.size !== undefined) {
      const aspect = opts.aspect ?? 1;
      const size = opts.size;
      camera.left = -size * aspect / 2;
      camera.right = size * aspect / 2;
      camera.top = size / 2;
      camera.bottom = -size / 2;
    }
    if (opts.position) camera.position.set(opts.position[0], opts.position[1], opts.position[2]);
    const target = opts.target || [
      camera.userData.target ? camera.userData.target.x : 0,
      camera.userData.target ? camera.userData.target.y : -0.05,
      camera.userData.target ? camera.userData.target.z : 0,
    ];
    camera.lookAt(target[0], target[1], target[2]);
    camera.userData.target = new THREE.Vector3(target[0], target[1], target[2]);
    camera.updateProjectionMatrix();
    return camera;
  }

  const TONE_MAPPINGS = {
    aces: 'ACESFilmicToneMapping',
    agx: 'AgXToneMapping',
    neutral: 'NeutralToneMapping',
    reinhard: 'ReinhardToneMapping',
    cineon: 'CineonToneMapping',
    linear: 'LinearToneMapping',
    none: 'NoToneMapping',
  };

  function resolveToneMapping(value) {
    if (value === undefined || value === null) return THREE.ACESFilmicToneMapping;
    if (typeof value === 'number') return value;
    const key = TONE_MAPPINGS[String(value).toLowerCase()];
    return key && THREE[key] !== undefined ? THREE[key] : THREE.ACESFilmicToneMapping;
  }

  function disposeScene(scene) {
    const geometries = new Set();
    const materials = new Set();
    scene.traverse((o) => {
      if (o.geometry) geometries.add(o.geometry);
      if (o.material) {
        const list = Array.isArray(o.material) ? o.material : [o.material];
        list.forEach((m) => materials.add(m));
      }
    });
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
  }

  function mount(displayCanvas, style, locked) {
    if (!available()) return null;
    if (!displayCanvas || typeof displayCanvas.getContext !== 'function') return null;

    const pal = paletteFor(style, locked);
    const def = registry.get(style.id);
    const scene = new THREE.Scene();
    let camera = createCamera((def && def.render && def.render.camera) || {});
    const world = new THREE.Group();
    scene.add(world);

    const ctx = {
      THREE,
      style,
      locked,
      index: ['classic', 'ember', 'verdant', 'azure', 'prism', 'void', 'aurum', 'chroma'].indexOf(style.id),
      palette: pal.colors,
      paletteHexes: pal.hexes,
      accent: pal.accent,
      accentHex: pal.accentHex,
      world,
      scene,
      camera,
      renderer,
      rng: mulberry32(hashSeed(`${style.id}:${locked ? 1 : 0}`)),
      auto: [],
      post: [],
      render: { ...((def && def.render) || {}) },
      pointer: { x: 0, y: 0, down: false, inside: false },
      baseAngle: -0.38,
      api,
      engine: api,
      environment: { studio: studioEnvironment, apply: applyEnvironment },
    };

    /* ---- build the child design; a bad/missing child never breaks the shop ---- */
    let instance = null;
    let usedFallback = false;
    const hasBuild = def && typeof def.build === 'function';
    try {
      instance = hasBuild ? def.build(ctx, api) : defaultBuild(ctx);
    } catch (err) {
      console.error(`[RRPedestal3D] "${style.id}" failed to build; using default.`, err);
      try { disposeScene(world); } catch { /* ignore */ }
      world.clear();
      for (const child of [...scene.children]) {
        if (child !== world) scene.remove(child);
      }
      ctx.auto.length = 0;
      ctx.post.length = 0;
      ctx.render = {};
      ctx.baseAngle = -0.38;
      usedFallback = true;
      try {
        instance = defaultBuild(ctx);
      } catch (fallbackErr) {
        console.error(`[RRPedestal3D] "${style.id}" default fallback failed.`, fallbackErr);
        try { disposeScene(scene); } catch { /* ignore */ }
        scene.clear();
        return null;
      }
    }
    if (typeof instance === 'function') instance = { update: instance };
    else if (instance && instance.isObject3D) instance = { group: instance };
    if (!instance) instance = {};
    if (Array.isArray(instance.update)) instance.update = compose(...instance.update);
    if (instance.group && !instance.group.parent) world.add(instance.group);
    if (usedFallback) {
      camera = createCamera();
      ctx.camera = camera;
    }

    /* ---- per-pedestal render options (all optional) ---- */
    const renderOpts = {
      resolution: 'auto',
      scale: 1,
      exposure: 1.15,
      toneMapping: 'aces',
      motionScale: 1,
      fps: 0,
      paused: false,
      environment: true,
      ...ctx.render,
    };
    const nativeSize = Math.max(displayCanvas.width || 0, displayCanvas.height || 0, 128);
    const requestedSize = typeof renderOpts.resolution === 'number' && isFinite(renderOpts.resolution)
      ? renderOpts.resolution
      : nativeSize * (Number(renderOpts.scale) || 1);
    const renderSize = Math.round(clamp(requestedSize, MIN_RENDER, MAX_RENDER));
    ctx.render = renderOpts;
    ctx.resolution = renderSize;

    camera = configureCamera(camera, renderOpts.camera);
    ctx.camera = camera;

    if (renderOpts.environment !== false && !scene.environment) {
      applyEnvironment(scene, renderOpts.environment);
    }
    if (renderOpts.envIntensity !== undefined) {
      scene.traverse((o) => {
        if (!o.material) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const mat of mats) mat.envMapIntensity = renderOpts.envIntensity;
      });
    }
    if (renderOpts.background) scene.background = new THREE.Color(renderOpts.background);
    if (renderOpts.fog) {
      if (typeof renderOpts.fog === 'string') {
        scene.fog = new THREE.Fog(renderOpts.fog, 3, 8);
      } else if (renderOpts.fog.density !== undefined) {
        scene.fog = new THREE.FogExp2(renderOpts.fog.color || '#0b0b0d', renderOpts.fog.density);
      } else {
        scene.fog = new THREE.Fog(
          renderOpts.fog.color || '#0b0b0d',
          renderOpts.fog.near ?? 3,
          renderOpts.fog.far ?? 8
        );
      }
    }

    /* Optional post FX. Nothing pixelates unless a design asks for it. */
    const addPost = (value) => {
      if (!value) return;
      if (Array.isArray(value)) {
        value.forEach(addPost);
        return;
      }
      if (typeof value === 'function') {
        let made;
        try { made = value(ctx); } catch (err) {
          console.error(`[RRPedestal3D] "${style.id}" post effect failed.`, err);
          return;
        }
        addPost(made);
        return;
      }
      if (value.material) ctx.post.push(value);
    };
    if (renderOpts.pixelate) {
      const pixelOpts = renderOpts.pixelate === true
        ? {}
        : (typeof renderOpts.pixelate === 'number'
          ? { size: renderOpts.pixelate }
          : renderOpts.pixelate);
      ctx.post.push(post.pixelate(pixelOpts));
    }
    if (renderOpts.post) addPost(renderOpts.post);
    if (!usedFallback && def && def.post) addPost(def.post);

    const effects = ctx.post.filter((fx) => fx && fx.material);
    ctx.post.length = 0;
    ctx.post.push(...effects);
    const hasPixelEffect = effects.some((fx) => fx.name === 'pixelate');
    const postChain = effects.length
      ? createPostProcessor(scene, camera, effects, renderSize, renderOpts)
      : null;

    /* ---- interaction: spin by default; tilt/none/auto-rotate are options ---- */
    const interaction = renderOpts.interaction === false
      ? { mode: 'none' }
      : (typeof renderOpts.interaction === 'string'
        ? { mode: renderOpts.interaction }
        : (renderOpts.interaction || {}));
    const mode = interaction.mode
      || (renderOpts.drag === false ? 'none' : renderOpts.drag)
      || 'spin';
    const spinEnabled = mode === 'spin' || mode === 'both';
    const tiltAmount = interaction.tilt ?? (mode === 'tilt' || mode === 'both' ? 0.08 : 0);
    const rotateSpeed = interaction.rotateSpeed ?? 0.012;
    const inertia = interaction.inertia ?? 12;
    const autoRotate = renderOpts.autoRotate ?? interaction.autoRotate ?? 0;

    displayCanvas.style.imageRendering = renderOpts.pixelatedUpscale ? 'pixelated' : 'auto';
    displayCanvas.style.cursor = spinEnabled ? 'grab' : 'default';
    displayCanvas.style.touchAction = 'pan-y';
    displayCanvas.dataset.pedestal = style.id;
    displayCanvas.dataset.renderSize = String(renderSize);
    displayCanvas.dataset.pixelEffect = (hasPixelEffect || renderOpts.pixelatedUpscale) ? 'true' : 'false';

    let destroyed = false;
    let last = 0;
    let lastPaint = 0;
    let hasPainted = false;
    let dirty = true;
    let dragX = null;
    let spin = 0;
    let spinTarget = 0;
    const sizeVec = new THREE.Vector2();
    const out = displayCanvas.getContext('2d');
    if (!out) {
      if (postChain) postChain.dispose();
      disposeScene(scene);
      scene.clear();
      return null;
    }

    const onDown = (e) => {
      ctx.pointer.down = true;
      dirty = true;
      if (!spinEnabled) return;
      dragX = e.clientX;
      displayCanvas.style.cursor = 'grabbing';
      try { displayCanvas.setPointerCapture(e.pointerId); } catch { /* older Safari */ }
    };
    const onMove = (e) => {
      const rect = displayCanvas.getBoundingClientRect();
      ctx.pointer.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      ctx.pointer.y = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
      ctx.pointer.inside = true;
      dirty = true;
      if (dragX === null || !spinEnabled) return;
      spinTarget += (e.clientX - dragX) * rotateSpeed;
      dragX = e.clientX;
      dirty = true;
    };
    const onUp = () => {
      dragX = null;
      ctx.pointer.down = false;
      displayCanvas.style.cursor = spinEnabled ? 'grab' : 'default';
    };
    const onLeave = () => {
      ctx.pointer.inside = false;
      dirty = true;
      if (dragX === null) {
        ctx.pointer.x = 0;
        ctx.pointer.y = 0;
      }
    };
    displayCanvas.addEventListener('pointerdown', onDown);
    displayCanvas.addEventListener('pointermove', onMove);
    displayCanvas.addEventListener('pointerup', onUp);
    displayCanvas.addEventListener('pointercancel', onUp);
    displayCanvas.addEventListener('pointerleave', onLeave);

    const failedUpdaters = new Set();
    const runUpdater = (fn, label, t, dt, receiver = ctx) => {
      if (typeof fn !== 'function' || failedUpdaters.has(fn)) return;
      try {
        fn.call(receiver, t, dt, ctx);
      } catch (err) {
        failedUpdaters.add(fn);
        console.error(`[RRPedestal3D] "${style.id}" ${label} was disabled after an error.`, err);
      }
    };

    function frame(t) {
      if (destroyed || failed) return false;
      if (renderOpts.paused && hasPainted && !dirty) return true;
      if (renderOpts.fps > 0 && lastPaint && t - lastPaint < 1 / renderOpts.fps) return true;
      lastPaint = t;
      dirty = false;

      const dt = last ? Math.min(0.05, Math.max(0, t - last)) : 0;
      last = t;
      const mt = t * (renderOpts.motionScale ?? 1);

      if (autoRotate && !ctx.pointer.down) spinTarget += dt * autoRotate;
      spin = damp(spin, spinTarget, inertia, dt || 0.016);
      world.rotation.y = ctx.baseAngle + spin;
      if (tiltAmount) {
        const goal = ctx.pointer.down || ctx.pointer.inside ? -ctx.pointer.y * tiltAmount : 0;
        world.rotation.x = damp(world.rotation.x, goal, 6, dt || 0.016);
      }

      for (const fn of [...ctx.auto]) runUpdater(fn, 'auto update', mt, dt);
      runUpdater(instance.update, 'update', mt, dt, instance);

      scene.traverse((o) => {
        if (o.material && o.material.userData && o.material.userData.tick) {
          runUpdater(o.material.userData.tick, 'material tick', mt, dt, o.material);
        }
      });

      if (renderer.getSize(sizeVec).width !== renderSize || renderer.getSize(sizeVec).height !== renderSize) {
        renderer.setSize(renderSize, renderSize, false);
      }
      renderer.toneMapping = resolveToneMapping(renderOpts.toneMapping);
      renderer.toneMappingExposure = renderOpts.exposure ?? 1.15;

      if (postChain) {
        postChain.render(mt);
      } else {
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
      }

      out.imageSmoothingEnabled = !renderOpts.pixelatedUpscale;
      out.imageSmoothingQuality = 'high';
      out.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
      out.drawImage(
        renderer.domElement, 0, 0, renderer.domElement.width, renderer.domElement.height,
        0, 0, displayCanvas.width, displayCanvas.height
      );
      lastResolution = renderSize;
      hasPainted = true;
      return true;
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      if (instance && typeof instance.dispose === 'function') {
        try { instance.dispose(); } catch { /* ignore */ }
      }
      displayCanvas.removeEventListener('pointerdown', onDown);
      displayCanvas.removeEventListener('pointermove', onMove);
      displayCanvas.removeEventListener('pointerup', onUp);
      displayCanvas.removeEventListener('pointercancel', onUp);
      displayCanvas.removeEventListener('pointerleave', onLeave);
      if (postChain) postChain.dispose();
      disposeScene(scene);
      scene.clear();
      displayCanvas.dataset.mounted = 'false';
      mounted = Math.max(0, mounted - 1);
    }

    mounted++;
    displayCanvas.dataset.mounted = 'true';
    frame(0); // paint immediately so tab snapshots aren't blank

    return {
      frame,
      destroy,
      ctx,
      get spin() { return spinTarget; },
      set spin(v) { spinTarget = v; dirty = true; },
      get resolution() { return renderSize; },
    };
  }

  /* ==========================================================
     PUBLIC API
     ========================================================== */
  function register(id, definition) {
    if (!id || !definition) return;
    registry.set(id, definition);
  }

  const api = {
    version: '3.1.0',
    THREE,
    LOW,
    RENDER,
    PIXEL,
    TAU,
    register,
    available,
    mount,
    list: () => [...registry.keys()],
    has: (id) => registry.has(id),
    get: (id) => registry.get(id),
    stats: () => ({
      registered: registry.size,
      mounted,
      resolution: lastResolution,
      referenceResolution: RENDER,
      pixelEffectSize: PIXEL,
      webgl: available(),
      toneMappings: Object.keys(TONE_MAPPINGS),
    }),
    // namespaces — child scripts can use as much or as little as they like
    math: { clamp, lerp, damp, smooth, ease, TAU },
    random: { mulberry32, hashSeed },
    color,
    texture,
    geometry,
    materials,
    lights,
    lightPresets: LIGHT_PRESETS,
    environment: { studio: studioEnvironment, apply: applyEnvironment },
    createCamera,
    configureCamera,
    stage: stage,
    pedestal,
    buttonBase,
    addRing,
    standardButton,
    fx,
    post,
    motion,
    compose,
  };

  window.RRPedestal3D = api;
})();