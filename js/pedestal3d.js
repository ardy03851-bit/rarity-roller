/* ============================================================
   REAL 3D PEDESTAL RENDERER — Three.js / WebGL

   The shop boxes are genuine perspective-rendered 3D cubes, not
   a 2D drawing of a cube. Each style gets its own little scene:
   a shaded box whose faces carry an animated pixel-cell texture,
   a button decal floating just off the front face, and a soft
   contact shadow on the floor.

   The "pixel thing" is deliberate: the whole scene is rendered
   at a tiny internal resolution and blown up with nearest-
   neighbour sampling, so every pixel of the 3D render is a
   crisp square. One WebGL context is shared by every shop item.

   If WebGL or Three.js is unavailable, app.js falls back to the
   original canvas pedestal in styles.js.
   ============================================================ */
(() => {
  'use strict';

  const THREE = window.THREE;
  const LOW = 105;              /* internal render resolution: 210/2, 420/4 — pixel-perfect upscales */
  const BOX = { w: 1.5, h: 1.12, d: 0.9 };

  let renderer = null;
  let failed = false;
  let boxGeo = null, btnGeo = null, shadowGeo = null, camera = null;
  const texCache = new Map();

  const lerp = (a, b, t) => a + (b - a) * t;

  function hexToRgb(h) {
    const m = /^#?([0-9a-f]{6})$/i.exec(h || '');
    const n = m ? parseInt(m[1], 16) : 0x888888;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgba(c, a) {
    return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  }

  /* grayscale locked palettes exactly like the 2D renderer */
  function paletteFor(style, locked) {
    const pal = style.palette.map(hexToRgb);
    if (locked) {
      for (const c of pal) {
        const g = Math.round((c[0] + c[1] + c[2]) / 3 * 0.6);
        c[0] = c[1] = c[2] = g;
      }
    }
    return pal;
  }

  /* ----------------------------------------------------------
     shared renderer / geometry — created once, lazily
     ---------------------------------------------------------- */
  function available() {
    if (failed) return false;
    if (!THREE) return false;
    if (renderer) return true;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: false,          /* hard pixel edges are the look */
        preserveDrawingBuffer: true,
        powerPreference: 'low-power',
      });
      renderer.setPixelRatio(1);
      renderer.setSize(LOW, LOW, false);
      renderer.setClearColor(0x000000, 0);
      renderer.domElement.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        failed = true;
      });

      boxGeo = new THREE.BoxGeometry(BOX.w, BOX.h, BOX.d);
      btnGeo = new THREE.PlaneGeometry(0.92, 0.92);
      shadowGeo = new THREE.PlaneGeometry(2.3, 1.15);
      camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
      camera.position.set(0, 2.0, 4.0);
      camera.lookAt(0, -0.05, 0);
      return true;
    } catch (err) {
      failed = true;
      renderer = null;
      return false;
    }
  }

  /* ----------------------------------------------------------
     pixel-cube shader: face lighting + a mosaic of palette
     cells that drifts with time, dissolving toward the floor.
     ---------------------------------------------------------- */
  const vertexShader = `
    varying vec3 vN;
    varying vec3 vP;
    void main() {
      vN = normal;
      vP = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  const fragmentShader = `
    precision highp float;
    varying vec3 vN;
    varying vec3 vP;
    uniform float uTime;
    uniform vec3 uPalA;
    uniform vec3 uPalB;
    uniform vec3 uPalC;

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    vec3 paletteAt(float p) {
      float m = mod(floor(p), 3.0);
      float f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      vec3 a = m < 0.5 ? uPalA : (m < 1.5 ? uPalB : uPalC);
      vec3 b = m < 0.5 ? uPalB : (m < 1.5 ? uPalC : uPalA);
      return mix(a, b, f);
    }

    void main() {
      vec3 n = normalize(vN);
      vec3 an = abs(n);
      vec2 uv;
      float strength;
      if (an.y > 0.5)      { uv = vP.xz; strength = 0.30; } /* top */
      else if (an.z > 0.5) { uv = vP.xy; strength = 0.52; } /* front */
      else                 { uv = vP.zy; strength = 0.16; } /* side */

      /* one light direction: top brightest, front mid, right dark */
      vec3 L = normalize(vec3(0.15, 0.85, 0.45));
      float shade = 0.20 + 0.80 * max(dot(n, L), 0.0);

      vec3 mat = paletteAt(uTime * 0.06);
      vec3 body = mat * shade;

      float cellSize = 0.20;
      vec2 q = uv / cellSize;
      vec2 cell = floor(q);
      float phase = uTime * 0.07 + uv.x * 0.9 + uv.y * 1.7;
      vec3 pcol = paletteAt(phase) * (0.45 + 0.55 * shade);
      float shimmer = 0.82 + 0.18 * sin(phase * 38.0 + hash21(cell) * 6.2831);

      /* the front face dissolves toward the floor */
      float fade = 1.0;
      if (n.z > 0.5) {
        float down = clamp((0.56 - vP.y) / 1.12, 0.0, 1.0);
        fade = 1.0 - 0.62 * down;
      }

      /* whisper-thin dark seams between pixel cells */
      vec2 f = fract(q);
      vec2 w = max(fwidth(q), vec2(0.001));
      vec2 e = smoothstep(vec2(0.03), vec2(0.03) + w * 1.2, f)
             * smoothstep(vec2(0.03), vec2(0.03) + w * 1.2, 1.0 - f);
      float seam = mix(0.55, 1.0, e.x * e.y);

      float a = clamp(strength * shimmer * fade * seam, 0.0, 1.0);
      gl_FragColor = vec4(mix(body, pcol, a), 1.0);
    }
  `;

  /* ----------------------------------------------------------
     button decal — the shop's 2D button drawn on a small plane
     that stands just off the cube's front face.
     ---------------------------------------------------------- */
  function roundedRect(ctx, x, y, w, h, r) {
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  }

  function buttonPath(ctx, r, shape) {
    ctx.beginPath();
    if (shape === 'squircle') roundedRect(ctx, -r, -r, r * 2, r * 2, r * 0.42);
    else if (shape === 'square') roundedRect(ctx, -r, -r, r * 2, r * 2, r * 0.22);
    else ctx.arc(0, 0, r, 0, Math.PI * 2);
  }

  function makeButtonTexture(style, locked) {
    const key = `btn:${style.id}:${locked ? 1 : 0}`;
    if (texCache.has(key)) return texCache.get(key);

    const S = 128, c = S / 2;
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const ctx = cv.getContext('2d');
    ctx.translate(c, c);

    const pal = paletteFor(style, locked);
    const accent = locked ? [150, 150, 160] : hexToRgb(style.accent);
    const prism = locked ? accent : [
      Math.round(lerp(pal[0][0], pal[1][0], 0.5)),
      Math.round(lerp(pal[0][1], pal[1][1], 0.5)),
      Math.round(lerp(pal[0][2], pal[1][2], 0.5)),
    ];
    const r = 44;

    /* soft halo */
    const halo = ctx.createRadialGradient(0, 0, r * 0.5, 0, 0, 62);
    halo.addColorStop(0, rgba(accent, locked ? 0.05 : 0.16));
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(-c, -c, S, S);

    /* dark disc */
    ctx.fillStyle = 'rgba(8,8,11,0.88)';
    buttonPath(ctx, r, style.btn);
    ctx.fill();

    /* ring treatment */
    ctx.lineWidth = style.btn === 'circle-thick' ? 4.5 : 2.4;
    ctx.strokeStyle = locked
      ? 'rgba(255,255,255,0.22)'
      : rgba(style.btn === 'circle-prism' ? prism : accent, 0.9);
    if (style.btn === 'circle-dashed') ctx.setLineDash([8, 6]);
    buttonPath(ctx, r, style.btn);
    ctx.stroke();
    ctx.setLineDash([]);

    if (!locked && style.btn === 'circle-double') {
      ctx.strokeStyle = rgba(accent, 0.4);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r + 8, 0, Math.PI * 2);
      ctx.stroke();
    }

    /* label or lock glyph */
    if (locked) {
      ctx.strokeStyle = 'rgba(255,255,255,0.42)';
      ctx.fillStyle = 'rgba(255,255,255,0.42)';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, -5, 9, Math.PI, 0);
      ctx.stroke();
      ctx.fillRect(-12, -3, 24, 20);
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.82)';
      ctx.font = '600 14px Sora, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('ROLL', 0, 1);
    }

    const tex = new THREE.CanvasTexture(cv);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    texCache.set(key, tex);
    return tex;
  }

  /* contact shadow + faint accent glow on the floor */
  function makeShadowTexture(style, locked) {
    const key = `sh:${style.id}:${locked ? 1 : 0}`;
    if (texCache.has(key)) return texCache.get(key);

    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 128;
    const ctx = cv.getContext('2d');
    const accent = paletteFor(style, locked)[0];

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

    paint(124, rgba(accent, locked ? 0.03 : 0.09), 'rgba(0,0,0,0)');
    paint(92, 'rgba(0,0,0,0.46)', 'rgba(0,0,0,0)');

    const tex = new THREE.CanvasTexture(cv);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    texCache.set(key, tex);
    return tex;
  }

  /* ----------------------------------------------------------
     mount one shop item onto its display canvas
     ---------------------------------------------------------- */
  function mount(displayCanvas, style, locked) {
    if (!available()) return null;

    const pal = paletteFor(style, locked);
    const scene = new THREE.Scene();

    const uniforms = {
      uTime: { value: 0 },
      uPalA: { value: new THREE.Color(pal[0][0] / 255, pal[0][1] / 255, pal[0][2] / 255) },
      uPalB: { value: new THREE.Color(pal[1][0] / 255, pal[1][1] / 255, pal[1][2] / 255) },
      uPalC: { value: new THREE.Color(pal[2][0] / 255, pal[2][1] / 255, pal[2][2] / 255) },
    };

    const cubeMat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader,
      extensions: { derivatives: true },
    });

    const group = new THREE.Group();
    const cube = new THREE.Mesh(boxGeo, cubeMat);
    group.add(cube);

    const btnMat = new THREE.MeshBasicMaterial({
      map: makeButtonTexture(style, locked),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    const btn = new THREE.Mesh(btnGeo, btnMat);
    btn.position.set(0, -0.08, BOX.d / 2 + 0.002);
    cube.add(btn);

    scene.add(group);

    const shadow = new THREE.Mesh(
      shadowGeo,
      new THREE.MeshBasicMaterial({
        map: makeShadowTexture(style, locked),
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0, -0.60, 0.12);
    scene.add(shadow);

    let destroyed = false;
    let dragX = null;
    let spin = 0, spinTarget = 0;

    /* drag to inspect the cube — a little proof it's really 3D */
    displayCanvas.style.cursor = 'grab';
    displayCanvas.style.touchAction = 'pan-y';
    const onDown = (e) => {
      dragX = e.clientX;
      displayCanvas.style.cursor = 'grabbing';
      try { displayCanvas.setPointerCapture(e.pointerId); } catch { /* older Safari */ }
    };
    const onMove = (e) => {
      if (dragX === null) return;
      spinTarget += (e.clientX - dragX) * 0.014;
      dragX = e.clientX;
    };
    const onUp = () => {
      dragX = null;
      displayCanvas.style.cursor = 'grab';
    };
    displayCanvas.addEventListener('pointerdown', onDown);
    displayCanvas.addEventListener('pointermove', onMove);
    displayCanvas.addEventListener('pointerup', onUp);
    displayCanvas.addEventListener('pointercancel', onUp);

    function frame(t) {
      if (destroyed || failed) return false;
      /* a slow turntable sweep: the button stays in view while
         the top and side faces swing enough to read as real 3D */
      spin += (spinTarget - spin) * 0.12;
      group.rotation.y = -0.55 + Math.sin(t * 0.28) * 0.35 + spin;
      group.rotation.x = 0.02 + Math.sin(t * 0.21) * 0.025;
      group.position.y = Math.sin(t * 0.9) * 0.014;
      uniforms.uTime.value = t;

      renderer.render(scene, camera);

      const ctx = displayCanvas.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
      ctx.drawImage(
        renderer.domElement, 0, 0, LOW, LOW,
        0, 0, displayCanvas.width, displayCanvas.height
      );
      return true;
    }

    function destroy() {
      destroyed = true;
      displayCanvas.removeEventListener('pointerdown', onDown);
      displayCanvas.removeEventListener('pointermove', onMove);
      displayCanvas.removeEventListener('pointerup', onUp);
      displayCanvas.removeEventListener('pointercancel', onUp);
      cubeMat.dispose();
      btnMat.dispose();
      shadow.material.dispose();
      scene.clear();
    }

    frame(0); /* paint immediately so tab snapshots aren't blank */

    return { frame, destroy };
  }

  window.RRPedestal3D = { available, mount };
})();