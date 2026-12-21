/* ============================================================
   RRPedestal3D — a small, batteries-included WebGL engine for
   the style shop.

   This file is the ONLY shared 3D machinery. Each pedestal's
   individual look lives in js/pedestals/<style>.js and registers
   itself with RRPedestal3D.register().

   What the engine gives a pedestal script:
     • a shared low-resolution WebGL renderer (the pixel look)
     • scenes, cameras, studio lighting rigs and stages
     • geometry: beveled shapes, rounded boxes, rings, gems...
     • materials: metal, glass, glow, iridescent, pixel shaders
     • textures: labels, glows, shadows, pixel noise
     • FX: particles, orbiters, pulse rings, glow sprites
     • motion: float, sway, spin, breathe, timelines, springs
     • interaction: drag-to-spin with inertia, pointer parallax
     • lifecycle: auto time uniforms, cleanup, context fallback

   Child scripts receive a `ctx` with { THREE, style, locked,
   palette, accent, world, scene, camera, rng, auto, pointer }.
   ============================================================ */
(() => {
  'use strict';

  const THREE = window.THREE;
  const LOW = 105; // 210/2 and 420/4 — crisp, even pixel blocks
  const TAU = Math.PI * 2;
  const registry = new Map();
  const cache = new Map();

  let renderer = null;
  let failed = false;
  let mounted = 0;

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
  };

  /* ==========================================================
     TEXTURES — all generated, all cached, all pixel friendly
     ========================================================== */
  function canvasTexture(size, draw, { key = null, nearest = true, srgb = true, repeat = null, width = null, height = null } = {}) {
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
    }
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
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

  function core({ variant = 'brushed', palette, locked = false } = {}) {
    const pal = palette || [new THREE.Color('#888888'), new THREE.Color('#444444'), new THREE.Color('#ffffff')];
    const v = CORE_VARIANTS[variant] ?? 0;
    const mat = shaderMaterial(`
      precision highp float;
      varying vec2 vUv;
      uniform float uTime;
      uniform float uVariant;
      uniform float uLocked;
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
        col = floor(clamp(col, 0.0, 1.0) * 32.0 + rrDither(gl_FragCoord.xy)) / 32.0;
        gl_FragColor = vec4(col, 1.0);
        ${OUTPUT_CHUNKS}
      }
    `, {
      uTime: { value: 0 },
      uVariant: { value: v },
      uLocked: { value: locked ? 1 : 0 },
      uA: { value: pal[0] },
      uB: { value: pal[1] },
      uC: { value: pal[2] },
    });
    mat.userData.variant = variant;
    return mat;
  }

  const materials = { physical, metal, glass, basic, iridescent, core, shader: shaderMaterial };

  /* ==========================================================
     LIGHTING RIGS
     ========================================================== */
  function lights(scene, accent, opts = {}) {
    const hemi = new THREE.HemisphereLight(0xffffff, 0x111118, opts.hemi ?? 0.9);
    const key = new THREE.DirectionalLight(0xffffff, opts.key ?? 2.0);
    key.position.set(1.6, 2.6, 3);
    const rim = new THREE.PointLight(accent, opts.rim ?? 10, 8, 2);
    rim.position.set(-1.4, 0.8, 1.4);
    const fill = new THREE.DirectionalLight(accent, opts.fill ?? 0.55);
    fill.position.set(-2, 0.5, -1);
    scene.add(hemi, key, rim, fill);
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
    const geo = roundedBox(w, h, d, opts.radius ?? 0.09, opts.bevel ?? 0.05);
    const mat = physical(opts.color || ctx.palette[1], {
      metalness: opts.metalness ?? 0.55,
      roughness: opts.roughness ?? 0.34,
      clearcoat: opts.clearcoat ?? 0.75,
      bumpMap: pixelNoiseTexture(opts.seed || 1),
      bumpScale: opts.bump ?? 0.012,
    });
    const mesh = new THREE.Mesh(geo, mat);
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

    const ped = opts.pedestal === false ? null : pedestal(ctx, opts.pedestal || {});
    if (ped) world.add(ped);

    const shadow = opts.shadow === false ? null : floorShadow(ctx, opts.shadow || {});
    if (shadow) world.add(shadow);

    const rig = lights(ctx.scene, ctx.accent, opts.lights || {});
    ctx.auto.push((t, dt) => rig.update(t, dt));

    const button = new THREE.Group();
    button.position.set(0, opts.buttonY ?? 0.02, opts.buttonZ ?? 0.40);
    world.add(button);

    return { world, pedestal: ped, shadow, lights: rig, button };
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
    const base = buttonBase(ctx, opts);
    stage.button.add(base.mesh);

    const coreRadius = opts.coreRadius ?? (base.kind === 'square' ? 0.22 : base.kind === 'squircle' ? 0.235 : 0.24);
    const coreMat = core({ variant: opts.variant || 'brushed', palette: ctx.palette, locked: ctx.locked });
    const coreMesh = new THREE.Mesh(new THREE.CircleGeometry(coreRadius, 48), coreMat);
    coreMesh.position.z = base.zFront + 0.008;
    stage.button.add(coreMesh);

    const ring = opts.ring ? addRing(ctx, stage.button, base, opts.ring) : null;

    const lab = label(ctx, opts.text || 'ROLL', { size: opts.labelSize || 0.42 });
    lab.position.z = base.zFront + (opts.labelZ ?? 0.04);
    stage.button.add(lab);

    const glow = glowSprite(ctx.accent, {
      opacity: opts.glow ?? (ctx.locked ? 0.04 : 0.26),
      scale: opts.glowScale ?? 1.0,
    });
    glow.position.z = -0.05;
    stage.button.add(glow);

    if (opts.glowPulse) {
      ctx.auto.push(motion.breathe(glow.material, {
        min: opts.glowPulse[0], max: opts.glowPulse[1], speed: opts.glowPulse[2] || 1.2,
      }));
    }

    return { stage, base, core: coreMesh, coreMaterial: coreMat, ring, label: lab, glow, group: stage.button };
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

  const fx = {
    glow: glowSprite,
    particles,
    orbit,
    pulseRing,
    label,
  };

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
        antialias: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(1);
      renderer.setSize(LOW, LOW, false);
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

  function createCamera() {
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
    camera.position.set(0, 0.85, 4.0);
    camera.lookAt(0, -0.05, 0);
    return camera;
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

    const pal = paletteFor(style, locked);
    const scene = new THREE.Scene();
    const camera = createCamera();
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
      pointer: { x: 0, y: 0, down: false },
      baseAngle: -0.38,
    };

    let instance = null;
    const def = registry.get(style.id);
    try {
      instance = def ? def.build(api, ctx) : defaultBuild(ctx);
    } catch (err) {
      console.error(`[RRPedestal3D] "${style.id}" failed to build; using default.`, err);
      world.clear();
      for (const child of [...scene.children]) if (child !== world) scene.remove(child);
      ctx.auto.length = 0;
      instance = defaultBuild(ctx);
    }
    if (!instance) instance = {};
    if (instance.group && !instance.group.parent) world.add(instance.group);

    /* ---- drag-to-spin with a little inertia ---- */
    let dragX = null;
    let spin = 0, spinTarget = 0;
    displayCanvas.style.cursor = 'grab';
    displayCanvas.style.touchAction = 'pan-y';
    const onDown = (e) => {
      dragX = e.clientX;
      ctx.pointer.down = true;
      displayCanvas.style.cursor = 'grabbing';
      try { displayCanvas.setPointerCapture(e.pointerId); } catch { /* older Safari */ }
    };
    const onMove = (e) => {
      const rect = displayCanvas.getBoundingClientRect();
      ctx.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ctx.pointer.y = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
      if (dragX === null) return;
      spinTarget += (e.clientX - dragX) * 0.012;
      dragX = e.clientX;
    };
    const onUp = () => {
      dragX = null;
      ctx.pointer.down = false;
      displayCanvas.style.cursor = 'grab';
    };
    displayCanvas.addEventListener('pointerdown', onDown);
    displayCanvas.addEventListener('pointermove', onMove);
    displayCanvas.addEventListener('pointerup', onUp);
    displayCanvas.addEventListener('pointercancel', onUp);

    let destroyed = false;
    let last = 0;

    function frame(t) {
      if (destroyed || failed) return false;
      const dt = last ? Math.min(0.05, Math.max(0, t - last)) : 0;
      last = t;

      spin = damp(spin, spinTarget, 12, dt || 0.016);
      world.rotation.y = ctx.baseAngle + spin;

      for (const fn of ctx.auto) fn(t, dt, ctx);
      if (typeof instance.update === 'function') instance.update(t, dt, ctx);

      scene.traverse((o) => {
        if (o.material && o.material.userData && o.material.userData.tick) {
          o.material.userData.tick(t, dt);
        }
      });

      renderer.render(scene, camera);

      const out = displayCanvas.getContext('2d');
      out.imageSmoothingEnabled = false;
      out.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
      out.drawImage(
        renderer.domElement, 0, 0, LOW, LOW,
        0, 0, displayCanvas.width, displayCanvas.height
      );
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
      disposeScene(scene);
      scene.clear();
      mounted--;
    }

    mounted++;
    frame(0); // paint immediately so tab snapshots aren't blank

    return {
      frame,
      destroy,
      ctx,
      get spin() { return spinTarget; },
      set spin(v) { spinTarget = v; },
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
    version: '2.0.0',
    THREE,
    LOW,
    TAU,
    register,
    available,
    mount,
    list: () => [...registry.keys()],
    has: (id) => registry.has(id),
    get: (id) => registry.get(id),
    stats: () => ({ registered: registry.size, mounted, lowRes: LOW, webgl: available() }),
    // namespaces — child scripts can use as much or as little as they like
    math: { clamp, lerp, damp, smooth, ease, TAU },
    random: { mulberry32, hashSeed },
    color,
    texture,
    geometry,
    materials,
    lights,
    stage: stage,
    pedestal,
    buttonBase,
    addRing,
    standardButton,
    fx,
    motion,
    compose,
  };

  window.RRPedestal3D = api;
})();