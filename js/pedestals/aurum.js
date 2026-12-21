/* AURUM — Solar Relic: sculpted gilded monolith, molten sunburst core,
   animated god-rays, astrolabe crown, orbiting trail-satellites, and
   alpha-aware golden star-bloom. */
(() => {
  const api = window.RRPedestal3D;
  if (!api) return;

  const { TAU, lerp, clamp } = api.math;

  /* ----------------------------------------------------------
     Helper: tapered ribbon arc for orbital light trails
     ---------------------------------------------------------- */
  function makeArcTrail(THREE, {
    radius = 0.43,
    width = 0.018,
    arc = 0.85,
    segments = 36,
    color = '#ffd875',
    opacity = 0.75,
  } = {}) {
    const positions = new Float32Array((segments + 1) * 2 * 3);
    const uvs = new Float32Array((segments + 1) * 2 * 2);
    const indices = [];

    for (let i = 0; i <= segments; i++) {
      const u = i / segments; // 0 = tail, 1 = head (satellite)
      const a = -arc * (1 - u);
      const halfW = width * 0.5 * Math.pow(u, 0.7);
      const rIn = radius - halfW;
      const rOut = radius + halfW;
      const ca = Math.cos(a);
      const sa = Math.sin(a);

      const vi = i * 2;
      positions[vi * 3] = ca * rIn;
      positions[vi * 3 + 1] = sa * rIn;
      positions[vi * 3 + 2] = 0;

      positions[(vi + 1) * 3] = ca * rOut;
      positions[(vi + 1) * 3 + 1] = sa * rOut;
      positions[(vi + 1) * 3 + 2] = 0;

      uvs[vi * 2] = u;
      uvs[vi * 2 + 1] = 0;
      uvs[(vi + 1) * 2] = u;
      uvs[(vi + 1) * 2 + 1] = 1;

      if (i < segments) {
        const a0 = vi, a1 = vi + 1, b0 = vi + 2, b1 = vi + 3;
        indices.push(a0, a1, b1, a0, b1, b0);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);

    const mat = api.materials.shader(`
      precision highp float;
      varying vec2 vUv;
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      void main() {
        float along = smoothstep(0.0, 0.92, vUv.x);
        float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
        across = pow(clamp(across, 0.0, 1.0), 1.6);
        float pulse = 0.85 + 0.15 * sin(uTime * 4.0 - vUv.x * 8.0);
        float head = pow(vUv.x, 5.0) * 0.65;
        vec3 col = mix(uColor, vec3(1.0, 0.98, 0.88), head);
        float alpha = along * across * uOpacity * pulse;
        gl_FragColor = vec4(col * (1.2 + head), alpha);
      }
    `, {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
    }, { transparent: true, side: THREE.DoubleSide });

    mat.blending = THREE.AdditiveBlending;
    mat.depthWrite = false;
    return new THREE.Mesh(geo, mat);
  }

  /* ----------------------------------------------------------
     Custom Shaders: Solar Core, God-Ray Fan, Engraved Floor Seal
     ---------------------------------------------------------- */
  function createSolarCoreMaterial(ctx) {
    const { THREE, palette, locked } = ctx;
    const mat = api.materials.shader(`
      precision highp float;
      varying vec2 vUv;
      uniform float uTime;
      uniform float uLocked;
      uniform vec3 uA;
      uniform vec3 uB;
      uniform vec3 uC;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbm(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.04 + vec2(7.3, 13.1);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = clamp(length(p), 0.0, 1.0);
        float ang = atan(p.y, p.x);
        float t = uTime * (uLocked > 0.5 ? 0.18 : 1.0);

        // Molten gold plasma base
        float swirl = fbm(vec2(ang * 1.4 + r * 2.6 - t * 0.22, r * 3.8 - t * 0.35));
        float plasma = fbm(p * 3.2 + vec2(cos(t * 0.2), sin(t * 0.2)) * 0.5 + swirl * 0.6);

        // Dual counter-rotating sunburst rays
        float raysA = pow(0.5 + 0.5 * sin(ang * 12.0 + t * 0.45), 6.0);
        float raysB = pow(0.5 + 0.5 * sin(ang * 24.0 - t * 0.25 + r * 2.2), 10.0);
        float rayMask = smoothstep(0.18, 0.85, r) * (1.0 - smoothstep(0.86, 1.0, r));

        // Engraved concentric astrolabe grooves
        float ring1 = smoothstep(0.018, 0.0, abs(r - 0.58));
        float ring2 = smoothstep(0.014, 0.0, abs(r - 0.80));
        float ticks = smoothstep(0.025, 0.0, abs(r - 0.70)) *
                      smoothstep(0.55, 0.85, sin(ang * 24.0 + t * 0.18));

        // Base color: slightly richer in center so ROLL label stays crisp
        vec3 deep = uB * 0.55;
        vec3 col = mix(deep, uA, smoothstep(0.15, 0.92, plasma * 0.65 + (1.0 - r) * 0.45));
        col = mix(col, uC, (raysA * 0.42 + raysB * 0.24) * rayMask);
        col += uC * (ring1 * 0.32 + ring2 * 0.45 + ticks * 0.42);

        // Hot outer rim & subtle breathing core
        float rimGlow = smoothstep(0.76, 0.99, r);
        col += uC * rimGlow * (0.48 + 0.12 * sin(t * 2.2));
        col += uA * pow(1.0 - r, 2.5) * (0.28 + 0.1 * sin(t * 1.6));

        // Periodic diagonal metallic glint sweep (indie rare-item shine)
        float sweepPhase = fract(t * 0.19) * 3.6 - 1.3;
        float diag = p.x * 0.72 + p.y * 0.69 - sweepPhase;
        float sheen = exp(-diag * diag * 38.0) * (1.0 - uLocked);
        col += mix(uC, vec3(1.0), 0.65) * sheen * 0.75;

        if (uLocked > 0.5) {
          float g = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = vec3(g * 0.52);
        }

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `, {
      uTime: { value: 0 },
      uLocked: { value: locked ? 1 : 0 },
      uA: { value: palette[0].clone() },
      uB: { value: palette[1].clone() },
      uC: { value: palette[2].clone() },
    });
    return mat;
  }

  function createGodRayHalo(ctx) {
    const { THREE, accent, palette } = ctx;
    const mat = api.materials.shader(`
      precision highp float;
      varying vec2 vUv;
      uniform float uTime;
      uniform vec3 uInner;
      uniform vec3 uOuter;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        float ang = atan(p.y, p.x);

        float r1 = pow(0.5 + 0.5 * sin(ang * 10.0 + uTime * 0.35), 4.0);
        float r2 = pow(0.5 + 0.5 * sin(ang * 16.0 - uTime * 0.22 + 1.2), 6.0);
        float r3 = pow(0.5 + 0.5 * sin(ang * 5.0 + uTime * 0.14), 2.5);
        float rays = r1 * 0.52 + r2 * 0.34 + r3 * 0.28;

        // Soft volumetric radial falloff
        float radial = smoothstep(1.0, 0.18, r) * smoothstep(0.14, 0.36, r);
        float coreHalo = pow(max(0.0, 1.0 - r), 2.8) * 0.65;
        float breathe = 0.88 + 0.12 * sin(uTime * 1.4);

        float intensity = (rays * radial * 0.85 + coreHalo) * breathe;
        vec3 col = mix(uInner, uOuter, smoothstep(0.25, 0.9, r));
        gl_FragColor = vec4(col * 1.35, clamp(intensity * 0.62, 0.0, 1.0));
      }
    `, {
      uTime: { value: 0 },
      uInner: { value: api.color.mix(palette[2], '#fff7dc', 0.45) },
      uOuter: { value: accent.clone() },
    }, { transparent: true, side: THREE.DoubleSide });

    mat.blending = THREE.AdditiveBlending;
    mat.depthWrite = false;
    return new THREE.Mesh(new THREE.PlaneGeometry(1.42, 1.42), mat);
  }

  function createFloorSeal(ctx) {
    const { THREE, accent, palette, locked } = ctx;
    const mat = api.materials.shader(`
      precision highp float;
      varying vec2 vUv;
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uHot;
      uniform float uOpacity;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        float ang = atan(p.y, p.x);

        // Rotating solar geometry rings
        float outerRing = smoothstep(0.022, 0.004, abs(r - 0.88));
        float midRing = smoothstep(0.016, 0.003, abs(r - 0.64));
        float innerRing = smoothstep(0.018, 0.003, abs(r - 0.42));

        // 12-point solar compass rays & segmented arcs
        float ticks = smoothstep(0.055, 0.0, abs(r - 0.76)) *
                      smoothstep(0.62, 0.92, sin(ang * 24.0 + uTime * 0.35));
        float majorTicks = smoothstep(0.10, 0.0, abs(r - 0.76)) *
                           smoothstep(0.88, 0.98, sin(ang * 6.0 - uTime * 0.2));
        float dashedArc = smoothstep(0.015, 0.003, abs(r - 0.53)) *
                          step(0.15, sin(ang * 12.0 - uTime * 0.4));

        // Traveling golden ripple pulse
        float waveR = fract(uTime * 0.28);
        float wave = smoothstep(0.055, 0.0, abs(r - waveR)) * (1.0 - waveR);

        float pattern = clamp(
          outerRing * 0.75 + midRing * 0.55 + innerRing * 0.5 +
          ticks * 0.48 + majorTicks * 0.8 + dashedArc * 0.45 + wave * 0.7,
          0.0, 1.0
        );
        float fade = smoothstep(1.0, 0.88, r) * (0.82 + 0.18 * sin(uTime * 1.5));
        vec3 col = mix(uColor, uHot, majorTicks * 0.6 + wave * 0.8);
        gl_FragColor = vec4(col * 1.25, pattern * fade * uOpacity);
      }
    `, {
      uTime: { value: 0 },
      uColor: { value: accent.clone() },
      uHot: { value: api.color.mix(palette[2], '#fff8de', 0.4) },
      uOpacity: { value: locked ? 0.08 : 0.52 },
    }, { transparent: true, side: THREE.DoubleSide });

    mat.blending = THREE.AdditiveBlending;
    mat.depthWrite = false;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.88, 1.88), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(0, -0.558, 0.08);
    return mesh;
  }

  /* ----------------------------------------------------------
     Post-FX: Alpha-Aware Golden Bloom + Subtle 4-Point Glint
     ---------------------------------------------------------- */
  function createAurumPost(ctx) {
    const { THREE, locked, accent } = ctx;
    const bloomStrength = locked ? 0.14 : 0.46;
    const bloomThreshold = locked ? 0.68 : 0.48;
    const glintStrength = locked ? 0.0 : 0.24;

    const goldenBloom = api.post.custom(`
      uniform float uStrength;
      uniform float uThreshold;
      uniform float uGlint;
      uniform vec3 uTint;

      vec3 bright(vec2 uv) {
        vec4 s = texture2D(tDiffuse, clamp(uv, 0.001, 0.999));
        vec3 c = s.rgb * s.a;
        float l = max(c.r, max(c.g, c.b));
        float soft = smoothstep(uThreshold * 0.75, uThreshold + 0.35, l);
        return c * soft;
      }

      void main() {
        vec4 base = texture2D(tDiffuse, vUv);
        vec3 acc = vec3(0.0);

        // Tight inner halo (4 diagonal taps)
        float r1 = 0.0055;
        acc += bright(vUv + vec2( r1,  r1));
        acc += bright(vUv + vec2(-r1,  r1));
        acc += bright(vUv + vec2( r1, -r1));
        acc += bright(vUv + vec2(-r1, -r1));

        // Wider warm bloom ring (8 taps)
        float r2 = 0.0135;
        acc += bright(vUv + vec2( r2, 0.0)) * 0.8;
        acc += bright(vUv + vec2(-r2, 0.0)) * 0.8;
        acc += bright(vUv + vec2(0.0,  r2)) * 0.8;
        acc += bright(vUv + vec2(0.0, -r2)) * 0.8;
        acc += bright(vUv + vec2( r2 * 0.7,  r2 * 0.7)) * 0.6;
        acc += bright(vUv + vec2(-r2 * 0.7,  r2 * 0.7)) * 0.6;
        acc += bright(vUv + vec2( r2 * 0.7, -r2 * 0.7)) * 0.6;
        acc += bright(vUv + vec2(-r2 * 0.7, -r2 * 0.7)) * 0.6;
        acc /= 9.6;

        // Subtle indie 4-point cross-glint on hottest gold highlights
        vec3 glint = vec3(0.0);
        if (uGlint > 0.001) {
          float g1 = 0.010, g2 = 0.024;
          glint += bright(vUv + vec2( g1, 0.0)) + bright(vUv + vec2(-g1, 0.0));
          glint += bright(vUv + vec2(0.0,  g1)) + bright(vUv + vec2(0.0, -g1));
          glint += (bright(vUv + vec2( g2, 0.0)) + bright(vUv + vec2(-g2, 0.0))) * 0.45;
          glint += (bright(vUv + vec2(0.0,  g2)) + bright(vUv + vec2(0.0, -g2))) * 0.45;
          glint *= (uGlint / 5.8);
        }

        vec3 glow = (acc * uStrength + glint) * uTint;
        float glowAlpha = clamp(max(glow.r, max(glow.g, glow.b)) * 0.9, 0.0, 1.0);
        vec3 outRgb = base.rgb + glow;
        float outA = clamp(base.a + glowAlpha * (1.0 - base.a), 0.0, 1.0);
        gl_FragColor = vec4(outRgb, outA);
      }
    `, {
      uStrength: { value: bloomStrength },
      uThreshold: { value: bloomThreshold },
      uGlint: { value: glintStrength },
      uTint: { value: locked ? new THREE.Color('#d8dce4') : api.color.mix(accent, '#fff1c2', 0.55) },
    });

    const grade = api.post.colorGrade(
      locked
        ? { exposure: 0.98, contrast: 1.04, saturation: 0.85, tint: '#edf0f5' }
        : { exposure: 1.04, contrast: 1.07, saturation: 1.12, tint: '#fff9ed' }
    );

    const sharpen = api.post.sharpen({ amount: 0.22, radius: 0.0017 });

    return [goldenBloom, grade, sharpen];
  }

  /* ----------------------------------------------------------
     Register AURUM
     ---------------------------------------------------------- */
  api.register('aurum', {
    name: 'Aurum Sunburst',
    render: {
      exposure: 1.18,
      envIntensity: 1.35,
      interaction: { mode: 'both', tilt: 0.085, inertia: 10 },
    },
    post: createAurumPost,

    build(ctx) {
      const { THREE, palette, accent, locked } = ctx;

      // Cohesive gold material hierarchy (auto-desaturated when locked)
      const darkBronzeColor = api.color.scale(palette[1], 0.46);
      const richGoldColor = api.color.mix(palette[0], accent, 0.45);
      const brightGoldColor = api.color.mix(palette[2], '#fff7da', locked ? 0.0 : 0.35);

      const matDarkSlab = api.materials.physical(darkBronzeColor, {
        metalness: 0.72,
        roughness: 0.34,
        clearcoat: 0.85,
        clearcoatRoughness: 0.18,
      });
      const matPolishedGold = api.materials.metal(accent, {
        metalness: 0.95,
        roughness: 0.14,
        clearcoat: 1.0,
      });
      const matBurnishedGold = api.materials.metal(richGoldColor, {
        metalness: 0.88,
        roughness: 0.22,
        clearcoat: 0.9,
      });
      const matHotGold = api.materials.emissive(brightGoldColor, {
        intensity: locked ? 0.12 : 1.55,
        roughness: 0.2,
        metalness: 0.4,
      });

      /* ---- 1. Stage & Sculpted Gilded Monolith Pedestal ---- */
      const stage = api.stage(ctx, {
        angle: -0.36,
        environment: { key: 'aurum-studio', room: '#1c150c', sigma: 0.04 },
        pedestal: {
          w: 1.46,
          h: 1.0,
          d: 0.44,
          radius: 0.09,
          bevel: 0.045,
          material: matDarkSlab,
          edgeColor: brightGoldColor,
          edgeOpacity: locked ? 0.16 : 0.42,
        },
        lights: {
          preset: 'dramatic',
          hemi: 0.72,
          key: 2.35,
          rim: locked ? 6 : 15,
          fill: locked ? 0.4 : 0.95,
        },
        buttonY: 0.02,
        buttonZ: 0.41,
      });

      // Warm golden under-bounce light to make bottom bevels gleam
      const warmBounce = new THREE.PointLight(
        locked ? '#88909c' : accent,
        locked ? 1.5 : 5.5,
        4.5,
        2
      );
      warmBounce.position.set(0.3, -0.75, 0.9);
      ctx.scene.add(warmBounce);

      // Ornate pedestal architecture group (moves with stage.world)
      const pedTrim = new THREE.Group();
      stage.world.add(pedTrim);

      // Front & back beveled gold inlay frames
      const frontFrame = api.geometry.rim(1.34, 0.88, 0.075, 0.036, matPolishedGold, { depth: 0.02, bevel: 0.007 });
      frontFrame.position.z = 0.262;
      pedTrim.add(frontFrame);

      const backFrame = api.geometry.rim(1.30, 0.84, 0.07, 0.032, matBurnishedGold, { depth: 0.018, bevel: 0.006 });
      backFrame.position.z = -0.262;
      pedTrim.add(backFrame);

      // Inner glowing hairline trim on the front recess
      const innerLine = api.geometry.rim(1.22, 0.76, 0.055, 0.01, matHotGold, { depth: 0.008, bevel: 0.002 });
      innerLine.position.z = 0.264;
      pedTrim.add(innerLine);

      // Sculpted stepped base plinth
      const plinth = new THREE.Mesh(
        api.geometry.roundedBox(1.58, 0.08, 0.56, 0.07, 0.022),
        matBurnishedGold
      );
      plinth.position.y = -0.525;
      pedTrim.add(plinth);

      // Crown crest perched atop the monolith (sun-bar + central diamond finial)
      const crownBar = new THREE.Mesh(
        api.geometry.roundedBox(0.92, 0.05, 0.14, 0.02, 0.014),
        matPolishedGold
      );
      crownBar.position.set(0, 0.535, 0.02);
      pedTrim.add(crownBar);

      const crownCrest = api.geometry.gem(0.068, matHotGold, 0);
      crownCrest.scale.set(0.85, 1.35, 0.45);
      crownCrest.position.set(0, 0.625, 0.02);
      pedTrim.add(crownCrest);

      const crownHalo = api.geometry.torus(0.11, 0.007, matPolishedGold, { arc: Math.PI, radial: 10, tubular: 32 });
      crownHalo.position.set(0, 0.56, 0.02);
      pedTrim.add(crownHalo);

      // 4 Corner gold rivets with glowing solar pins
      const rivetCoords = [[-0.58, 0.35], [0.58, 0.35], [-0.58, -0.35], [0.58, -0.35]];
      const rivetGeo = new THREE.OctahedronGeometry(0.036, 0);
      const pinGeo = new THREE.OctahedronGeometry(0.018, 0);
      for (const [rx, ry] of rivetCoords) {
        const rivet = new THREE.Mesh(rivetGeo, matPolishedGold);
        rivet.scale.set(1, 1, 0.45);
        rivet.position.set(rx, ry, 0.275);
        pedTrim.add(rivet);

        const pin = new THREE.Mesh(pinGeo, matHotGold);
        pin.scale.set(1, 1, 0.5);
        pin.position.set(rx, ry, 0.292);
        pedTrim.add(pin);
      }

      // Back medallion so 360-degree drag-spin feels crafted on all sides
      const backSun = api.geometry.star(8, 0.22, 0.10, 0.02, matPolishedGold, { bevel: 0.006 });
      backSun.position.z = -0.275;
      pedTrim.add(backSun);
      const backRing = api.geometry.torus(0.26, 0.012, matBurnishedGold);
      backRing.position.z = -0.272;
      pedTrim.add(backRing);

      // Engraved rotating solar floor seal
      const floorSeal = createFloorSeal(ctx);
      stage.world.add(floorSeal);

      /* ---- 2. Hero Sunburst Button + Crown Spikes ---- */
      const coreMat = createSolarCoreMaterial(ctx);
      const btn = api.standardButton(ctx, {
        stage,
        material: matBurnishedGold,
        coreMaterial: coreMat,
        coreRadius: 0.245,
        ring: {
          type: 'thick',
          radius: 0.258,
          tube: 0.026,
          material: matPolishedGold,
        },
        glow: locked ? 0.05 : 0.42,
        glowScale: 1.25,
        glowPulse: locked ? null : [0.28, 0.48, 1.3],
      });

      // Subtle Fresnel golden rim sheen hugging the button disc
      const fresnelShell = new THREE.Mesh(
        btn.base.geometry,
        api.materials.fresnel({
          color: brightGoldColor,
          power: 2.6,
          intensity: locked ? 0.25 : 0.95,
        })
      );
      fresnelShell.material.blending = THREE.AdditiveBlending;
      fresnelShell.material.depthWrite = false;
      fresnelShell.scale.setScalar(1.018);
      btn.group.add(fresnelShell);

      // Inner rotating sundial bezel ticks
      const dialTicks = api.geometry.segmentedRing(24, 0.225, matHotGold, {
        dash: [0.007, 0.02, 0.008],
      });
      dialTicks.position.z = btn.base.zFront + 0.014;
      btn.group.add(dialTicks);

      // Baroque 16-ray forged gold sunburst crown around the button bezel
      const sunCrown = new THREE.Group();
      sunCrown.position.z = 0.015;
      const rayCount = 16;
      for (let i = 0; i < rayCount; i++) {
        const a = (i / rayCount) * TAU;
        const isMajor = i % 2 === 0;
        const spike = api.geometry.crystal(
          isMajor ? 0.028 : 0.018,
          isMajor ? 0.115 : 0.068,
          isMajor ? matPolishedGold : matBurnishedGold,
          4
        );
        spike.position.set(Math.cos(a) * 0.305, Math.sin(a) * 0.305, 0);
        spike.rotation.z = a - Math.PI / 2;
        spike.scale.set(1, 1, 0.36);
        sunCrown.add(spike);

        if (isMajor && !locked) {
          const tipGlint = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.012, 0),
            matHotGold
          );
          tipGlint.position.set(Math.cos(a) * 0.425, Math.sin(a) * 0.425, 0.005);
          sunCrown.add(tipGlint);
        }
      }
      btn.group.add(sunCrown);

      /* ---- 3. Astrolabe Gimbal Rings (cleanly in front of slab) ---- */
      const gimbalA = new THREE.Group();
      gimbalA.add(api.geometry.torus(0.365, 0.0065, matPolishedGold, { radial: 10, tubular: 72 }));
      gimbalA.add(api.geometry.segmentedRing(12, 0.365, matHotGold, { dash: [0.018, 0.007, 0.01] }));
      gimbalA.position.z = 0.025;
      gimbalA.rotation.set(0.18, -0.14, 0);
      btn.group.add(gimbalA);

      const gimbalB = new THREE.Group();
      gimbalB.add(api.geometry.torus(0.415, 0.0045, matBurnishedGold, { radial: 8, tubular: 72 }));
      gimbalB.position.z = 0.02;
      gimbalB.rotation.set(-0.16, 0.18, 0.4);
      btn.group.add(gimbalB);

      /* ---- 4. Unlocked Indie VFX Layer ---- */
      let godRayHalo = null;
      let innerOrbit = null;
      let outerMoons = null;
      let embers = null;
      let sparkles = null;
      let pulseA = null;
      let pulseB = null;
      let floorWave = null;

      const satelliteGems = [];
      const outerMoonGems = [];

      if (!locked) {
        // Volumetric rotating god-ray fan behind the sunburst
        godRayHalo = createGodRayHalo(ctx);
        godRayHalo.position.z = -0.065;
        btn.group.add(godRayHalo);

        // 4 Inner Solar Satellites + mini halos + glowing curved arc trails
        innerOrbit = new THREE.Group();
        innerOrbit.position.z = 0.032;
        innerOrbit.rotation.set(0.14, -0.08, 0);
        btn.group.add(innerOrbit);

        const satCount = 4;
        const satRadius = 0.455;
        for (let i = 0; i < satCount; i++) {
          const pivot = new THREE.Group();
          pivot.rotation.z = (i / satCount) * TAU;

          const trail = makeArcTrail(THREE, {
            radius: satRadius,
            width: 0.022,
            arc: 0.78,
            color: brightGoldColor,
            opacity: 0.72,
          });
          pivot.add(trail);

          const satHolder = new THREE.Group();
          satHolder.position.set(satRadius, 0, 0);

          const gemMesh = api.geometry.gem(0.032, matPolishedGold, 0);
          gemMesh.scale.set(0.85, 1.25, 0.85);
          satHolder.add(gemMesh);

          const miniHalo = api.geometry.torus(0.048, 0.004, matHotGold, { radial: 8, tubular: 28 });
          miniHalo.rotation.x = Math.PI * 0.38;
          satHolder.add(miniHalo);

          const starGlow = api.fx.glow(brightGoldColor, { opacity: 0.65, scale: 0.19 });
          satHolder.add(starGlow);

          pivot.add(satHolder);
          innerOrbit.add(pivot);
          satelliteGems.push({ gem: gemMesh, halo: miniHalo, phase: i * 1.57 });
        }

        // 2 Outer Sovereign Gold Moons sweeping around the entire monolith (zero clipping)
        outerMoons = new THREE.Group();
        stage.world.add(outerMoons);
        for (let i = 0; i < 2; i++) {
          const moonGroup = new THREE.Group();
          const body = api.geometry.icosahedron(0.038, matPolishedGold, 0);
          const ring = api.geometry.torus(0.064, 0.0045, matHotGold, { radial: 8, tubular: 32 });
          ring.rotation.set(0.9, 0.4, 0);
          const halo = api.fx.glow(accent, { opacity: 0.55, scale: 0.24 });
          moonGroup.add(body, ring, halo);
          outerMoons.add(moonGroup);
          outerMoonGems.push({ group: moonGroup, body, ring, phase: i * Math.PI });
        }

        // Rising gold-leaf embers
        embers = api.fx.particles(ctx, {
          count: 30,
          spread: 1.25,
          size: 0.022,
          color: brightGoldColor,
          opacity: 0.78,
          mode: 'rise',
          speed: 0.55,
          pulse: [0.55, 0.92],
        });
        embers.object.position.set(0, 0.02, 0.15);
        stage.world.add(embers.object);
        ctx.auto.push(embers.update);

        // Crisp 4-point indie star sparkles twinkling around the sunburst
        sparkles = api.fx.sparkles(ctx, {
          count: 26,
          spread: 1.15,
          size: 0.062,
          color: '#fff6d1',
          opacity: 0.92,
          speed: 0.95,
        });
        sparkles.object.position.set(0, 0.04, 0.36);
        stage.world.add(sparkles.object);
        ctx.auto.push(sparkles.update);

        // Dual staggered solar pulse rings radiating from the button
        pulseA = api.fx.pulseRing(ctx, {
          radius: 0.31,
          tube: 0.0055,
          color: brightGoldColor,
          opacity: 0.55,
          speed: 0.36,
          min: 0.88,
          max: 1.62,
        });
        pulseA.object.position.z = 0.01;
        btn.group.add(pulseA.object);
        ctx.auto.push(pulseA.update);

        pulseB = api.fx.pulseRing(ctx, {
          radius: 0.31,
          tube: 0.004,
          color: accent,
          opacity: 0.38,
          speed: 0.36,
          min: 0.88,
          max: 1.62,
        });
        pulseB.object.position.z = 0.008;
        btn.group.add(pulseB.object);
        ctx.auto.push((t) => pulseB.update(t + 1.38));

        // Subtle golden shockwave ripple across the floor plane
        floorWave = api.fx.shockwave(ctx, {
          color: accent,
          opacity: 0.32,
          speed: 0.28,
          min: 0.32,
          max: 1.05,
        });
        floorWave.object.rotation.x = -Math.PI / 2;
        floorWave.object.position.set(0, -0.552, 0.08);
        stage.world.add(floorWave.object);
        ctx.auto.push(floorWave.update);
      }

      /* ---- 5. Choreography & Pointer-Reactive Polish ---- */
      const baseBtnY = btn.group.position.y;
      const baseBtnX = btn.group.position.x;

      return {
        update: api.motion.compose(
          api.motion.float(btn.group, { base: baseBtnY, amplitude: locked ? 0.005 : 0.012, speed: 0.95 }),
          api.motion.sway(btn.group, { axis: 'y', amplitude: 0.03, speed: 0.42 }),
          api.motion.pointer(btn.group, { x: 0.11, y: 0.08, baseX: 0, baseY: 0, lambda: 5.5 }),
          (t, dt) => {
            const rate = locked ? 0.2 : 1.0;

            // Slow regal rotation of crown spikes & sundial ticks
            sunCrown.rotation.z += dt * 0.14 * rate;
            dialTicks.rotation.z -= dt * 0.22 * rate;

            // Counter-precessing astrolabe gimbals
            gimbalA.rotation.z += dt * 0.34 * rate;
            gimbalA.rotation.x = 0.18 + Math.sin(t * 0.65) * 0.07;
            gimbalB.rotation.z -= dt * 0.26 * rate;
            gimbalB.rotation.y = 0.18 + Math.cos(t * 0.52) * 0.07;

            // Subtle depth parallax on button + key light shimmer on hover
            const px = ctx.pointer.inside ? ctx.pointer.x : 0;
            const py = ctx.pointer.inside ? ctx.pointer.y : 0;
            btn.group.position.x = api.math.damp(btn.group.position.x, baseBtnX + px * 0.025, 5, dt || 0.016);
            stage.lights.key.position.x += px * 0.65;
            stage.lights.key.position.y = 2.6 + py * 0.45;

            // Crown finial gentle hover spin
            crownCrest.rotation.y = t * 0.7 * rate;
            crownCrest.position.y = 0.625 + Math.sin(t * 1.4) * 0.008 * rate;

            // Warm bounce breathing
            warmBounce.intensity = locked ? 1.5 : 4.8 + Math.sin(t * 1.6) * 1.1;

            // Inner satellites + trails
            if (innerOrbit) {
              innerOrbit.rotation.z += dt * 0.46;
              innerOrbit.rotation.x = 0.14 + Math.sin(t * 0.5) * 0.05;
              for (const s of satelliteGems) {
                s.gem.rotation.y = t * 1.8 + s.phase;
                s.gem.rotation.x = Math.sin(t * 1.2 + s.phase) * 0.35;
                s.halo.rotation.y = -t * 1.4 + s.phase;
              }
            }

            // Outer sovereign moons sweeping around the whole monolith
            for (const m of outerMoonGems) {
              const a = t * 0.42 + m.phase;
              m.group.position.set(
                Math.cos(a) * 0.90,
                Math.sin(a * 1.5 + m.phase) * 0.24 + 0.04,
                Math.sin(a) * 0.66
              );
              m.body.rotation.y = t * 1.3;
              m.body.rotation.x = t * 0.8;
              m.ring.rotation.z = t * 1.1;
            }
          }
        ),
      };
    },
  });
})();
