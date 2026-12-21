/* CHROMA — a living prismatic spectrum with gyroscopic halos, refraction caustics, and trailing prism shards. */
(() => {
  const api = window.RRPedestal3D;
  if (!api) return;

  // Lightweight animated rainbow Fresnel + dispersion shader for trails & energy arcs
  function createSpectrumTrailMaterial(THREE, hueOffset, opacity) {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uHueOffset: { value: hueOffset },
        uOpacity: { value: opacity },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uHueOffset;
        uniform float uOpacity;
        varying vec2 vUv;

        vec3 spectrum(float t) {
          return 0.55 + 0.45 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67)));
        }

        void main() {
          // Taper brightly at the leading head (vUv.x -> 1.0), fade cleanly at tail (0.0)
          float headFade = smoothstep(0.0, 0.85, vUv.x) * smoothstep(1.0, 0.94, vUv.x);
          float core = 1.0 - abs(vUv.y - 0.5) * 2.0;
          core = pow(clamp(core, 0.0, 1.0), 1.6);

          float hue = fract(vUv.x * 0.45 - uTime * 0.22 + uHueOffset);
          vec3 col = spectrum(hue);
          // White-hot core near the crystal head
          col = mix(col, vec3(1.0), pow(vUv.x, 3.0) * core * 0.55);

          float alpha = headFade * core * uOpacity;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
  }

  // Soft prismatic caustic / diamond-dispersion halo behind the button
  function createCausticDisc(THREE, radius, opacity) {
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: opacity },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uOpacity;
        varying vec2 vUv;

        vec3 spectrum(float t) {
          return 0.52 + 0.48 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67)));
        }

        void main() {
          float r = length(vUv);
          if (r > 1.0) discard;

          float angle = atan(vUv.y, vUv.x);
          // Overlapping rotating dispersion rays
          float rays1 = pow(0.5 + 0.5 * sin(angle * 6.0 + uTime * 0.7 - r * 3.5), 3.0);
          float rays2 = pow(0.5 + 0.5 * sin(angle * 9.0 - uTime * 0.45 + r * 2.0), 4.0);
          float ringMask = smoothstep(0.28, 0.55, r) * smoothstep(1.0, 0.58, r);

          float intensity = (rays1 * 0.65 + rays2 * 0.45 + 0.18) * ringMask;
          float hue = fract(angle / 6.28318 + r * 0.35 - uTime * 0.12);
          vec3 col = spectrum(hue);

          gl_FragColor = vec4(col, intensity * uOpacity);
        }
      `,
    });

    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), mat);
    return { mesh, material: mat };
  }

  // Curved orbital ribbon trailing behind each shard
  function createOrbitalTrail(THREE, orbitRadius, arcLength, width, hueOffset, opacity) {
    const segments = 32;
    const positions = [];
    const uvs = [];
    const indices = [];

    for (let i = 0; i <= segments; i++) {
      const t = i / segments; // 0 = tail, 1 = head (at angle 0)
      const angle = -(1 - t) * arcLength;
      const halfW = width * (0.15 + 0.85 * Math.pow(t, 0.7));
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);

      // Inner and outer ribbon vertices in the XY plane
      const rIn = orbitRadius - halfW;
      const rOut = orbitRadius + halfW;
      positions.push(cos * rIn, sin * rIn, 0);
      positions.push(cos * rOut, sin * rOut, 0);
      uvs.push(t, 0, t, 1);

      if (i < segments) {
        const base = i * 2;
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);

    const mat = createSpectrumTrailMaterial(THREE, hueOffset, opacity);
    const mesh = new THREE.Mesh(geom, mat);
    return { mesh, material: mat };
  }

  // Multi-part faceted prism crystal with glowing heart, metallic wireframe cage, and micro-satellite
  function createPrismAssembly(THREE, coreMat, accentMat, locked, hue) {
    const root = new THREE.Group();

    // Elongated crystal body
    const crystalGeo = new THREE.OctahedronGeometry(0.036, 0);
    crystalGeo.scale(0.68, 1.45, 0.68);
    const crystal = new THREE.Mesh(crystalGeo, coreMat);
    root.add(crystal);

    // Delicate faceted wireframe crown around the crystal
    const edges = new THREE.EdgesGeometry(crystalGeo);
    const edgeColor = new THREE.Color().setHSL(hue, locked ? 0.15 : 0.9, locked ? 0.45 : 0.78);
    const wireMat = new THREE.LineBasicMaterial({
      color: edgeColor,
      transparent: true,
      opacity: locked ? 0.28 : 0.72,
      blending: locked ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    const cage = new THREE.LineSegments(edges, wireMat);
    cage.scale.setScalar(1.16);
    root.add(cage);

    // Inner luminous heart (unlocked only)
    let heart = null;
    let heartMat = null;
    if (!locked) {
      heartMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color().setHSL(hue, 1.0, 0.78),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      heart = new THREE.Mesh(new THREE.OctahedronGeometry(0.015, 0), heartMat);
      heart.scale.set(0.65, 1.35, 0.65);
      root.add(heart);
    }

    // Tiny orbiting satellite sparklet
    const satPivot = new THREE.Group();
    const satGeo = new THREE.OctahedronGeometry(0.009, 0);
    const sat = new THREE.Mesh(satGeo, locked ? accentMat : heartMat);
    sat.position.set(0.055, 0.012, 0);
    satPivot.add(sat);
    root.add(satPivot);

    return { root, crystal, cage, heart, heartMat, wireMat, satPivot };
  }

  // Twinkling rainbow stardust cloud using per-vertex spectrum colors
  function createSpectralSparkles(THREE, count, radiusMin, radiusMax) {
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const c = new THREE.Color();

    // Deterministic pseudo-random so it looks balanced every load
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < count; i++) {
      const r = radiusMin + rand() * (radiusMax - radiusMin);
      const theta = rand() * Math.PI * 2;
      const phi = (rand() - 0.5) * Math.PI * 0.72;
      positions[i * 3] = Math.cos(theta) * Math.cos(phi) * r;
      positions[i * 3 + 1] = Math.sin(phi) * r;
      positions[i * 3 + 2] = Math.sin(theta) * Math.cos(phi) * r * 0.55;

      c.setHSL(rand(), 0.95, 0.72);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
      phases[i] = rand() * Math.PI * 2;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 color;
        attribute float aPhase;
        uniform float uTime;
        varying vec3 vColor;
        varying float vTwinkle;

        void main() {
          vColor = color;
          vTwinkle = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * 2.4 + aPhase), 2.0);
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = (10.0 + 9.0 * vTwinkle) * (1.0 / max(0.5, -mvPosition.z));
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vTwinkle;

        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float d = length(p);
          if (d > 1.0) discard;
          // 4-point diamond star glint + soft circular halo
          float star = exp(-abs(p.x) * 5.0) * exp(-abs(p.y) * 1.4)
                     + exp(-abs(p.y) * 5.0) * exp(-abs(p.x) * 1.4);
          float glow = pow(1.0 - d, 2.2);
          float alpha = clamp(glow * 0.75 + star * 0.35, 0.0, 1.0) * vTwinkle;
          vec3 col = mix(vColor, vec3(1.0), glow * 0.45);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const points = new THREE.Points(geom, mat);
    return { points, material: mat };
  }

  api.register('chroma', {
    name: 'Chromatic Spectrum',
    post: () => [
      api.post.bloom({ strength: 0.3, threshold: 0.52, radius: 0.012 }),
      api.post.chromatic({ amount: 0.0018 }),
    ],
    build(ctx) {
      const { THREE, palette, accent, locked } = ctx;
      const p0 = palette[0] ?? accent;
      const p1 = palette[1] ?? p0;
      const p2 = palette[2] ?? p1;

      const stage = api.stage(ctx, { lights: { rim: 14, fill: 0.9 } });
      const iri = api.materials.iridescent({ speed: locked ? 0.02 : 0.14 });
      const metalAccent = api.materials.metal(accent);

      const btn = api.standardButton(ctx, {
        stage,
        variant: 'chroma',
        ring: { type: 'iridescent', radius: 0.265, tube: 0.017, material: iri },
        glow: locked ? 0.04 : 0.42,
        glowScale: 1.22,
        glowPulse: locked ? null : [0.28, 0.5, 1.35],
      });

      // 1. Nested counter-rotating gyroscopic spectral halos
      const haloOuterGroup = new THREE.Group();
      const haloInnerGroup = new THREE.Group();

      const outerTorus = new THREE.Mesh(
        new THREE.TorusGeometry(0.345, 0.0045, 14, 72),
        locked ? metalAccent : iri
      );
      haloOuterGroup.add(outerTorus);

      // 12 micro-prism ticks seated along the outer halo
      const tickGeo = new THREE.OctahedronGeometry(0.009, 0);
      tickGeo.scale(0.6, 1.5, 0.6);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * api.TAU;
        const tick = new THREE.Mesh(tickGeo, locked ? metalAccent : iri);
        tick.position.set(Math.cos(a) * 0.345, Math.sin(a) * 0.345, 0);
        tick.rotation.z = a - Math.PI / 2;
        haloOuterGroup.add(tick);
      }

      const innerTorus = new THREE.Mesh(
        new THREE.TorusGeometry(0.305, 0.0032, 12, 64),
        locked ? metalAccent : iri
      );
      haloInnerGroup.add(innerTorus);

      haloOuterGroup.rotation.set(0.32, -0.22, 0);
      haloInnerGroup.rotation.set(-0.38, 0.28, 0.5);
      btn.group.add(haloOuterGroup);
      btn.group.add(haloInnerGroup);

      // 2. Refractive chromatic caustic aura behind the button
      let caustic = null;
      if (!locked) {
        caustic = createCausticDisc(THREE, 0.52, 0.34);
        caustic.mesh.position.z = (btn.base?.zFront ?? 0) - 0.06;
        btn.group.add(caustic.mesh);
      }

      // 3. Three inclined 3D orbital tracks with multi-part prism shards & luminous trails
      const shardMat = locked ? metalAccent : iri;
      const orbits = [];
      const orbitConfigs = [
        { radius: 0.42, tiltX: 0.48, tiltY: 0.18, speed: 0.52, hue: 0.05 },
        { radius: 0.445, tiltX: -0.44, tiltY: 0.42, speed: 0.44, hue: 0.38 },
        { radius: 0.41, tiltX: 0.22, tiltY: -0.52, speed: 0.6, hue: 0.72 },
      ];

      orbitConfigs.forEach((cfg, i) => {
        // Inclined orbital plane
        const plane = new THREE.Group();
        plane.rotation.set(cfg.tiltX, cfg.tiltY, (i / 3) * api.TAU);

        // Spinner rotating around plane's local Z axis
        const spinner = new THREE.Group();
        spinner.rotation.z = (i / 3) * api.TAU;
        plane.add(spinner);

        const assembly = createPrismAssembly(THREE, shardMat, metalAccent, locked, cfg.hue);
        assembly.root.position.set(cfg.radius, 0, 0);
        spinner.add(assembly.root);

        let trail = null;
        if (!locked) {
          trail = createOrbitalTrail(THREE, cfg.radius, 1.15, 0.014, cfg.hue, 0.68);
          spinner.add(trail.mesh);
        }

        btn.group.add(plane);
        orbits.push({ plane, spinner, assembly, trail, cfg });
      });

      // 4. Dual-layer particle fields + harmonic pulse waves + dynamic chromatic lights
      let sparkles = null;
      const chromaLights = [];

      if (!locked) {
        const dust = api.fx.particles(ctx, {
          count: 26,
          color: p2,
          size: 0.014,
          spread: 0.68,
          mode: 'orbit',
          speed: 0.5,
          seed: 43,
          opacity: 0.55,
        });
        btn.group.add(dust.object);
        ctx.auto.push(dust.update);

        sparkles = createSpectralSparkles(THREE, 44, 0.3, 0.68);
        btn.group.add(sparkles.points);

        // Dual staggered chromatic pulse rings
        const wave1 = api.fx.pulseRing(ctx, {
          color: p0,
          radius: 0.33,
          tube: 0.0045,
          speed: 0.34,
          opacity: 0.26,
        });
        wave1.object.position.z = btn.base.zFront + 0.025;
        btn.group.add(wave1.object);
        ctx.auto.push(wave1.update);

        const wave2 = api.fx.pulseRing(ctx, {
          color: p1,
          radius: 0.39,
          tube: 0.003,
          speed: 0.22,
          opacity: 0.18,
        });
        wave2.object.position.z = btn.base.zFront + 0.01;
        btn.group.add(wave2.object);
        ctx.auto.push(wave2.update);

        // Two orbiting spectral point lights for real-time iridescent reflections
        for (let i = 0; i < 2; i++) {
          const light = new THREE.PointLight(0xffffff, 1.35, 1.8, 1.6);
          btn.group.add(light);
          chromaLights.push(light);
        }
      }

      const tempColor = new THREE.Color();

      return {
        update: api.motion.compose(
          api.motion.float(btn.group, {
            base: btn.group.position.y,
            amplitude: locked ? 0.005 : 0.014,
            speed: locked ? 0.6 : 1.05,
          }),
          api.motion.sway(btn.group, {
            amplitude: locked ? 0.015 : 0.036,
            speed: 0.45,
          }),
          (t, dt) => {
            const step = Math.min(dt, 0.05);
            const speedMult = locked ? 0.28 : 1.0;

            // Gyroscopic halo counter-rotation
            haloOuterGroup.rotation.z += step * 0.22 * speedMult;
            haloOuterGroup.rotation.x = 0.32 + Math.sin(t * 0.5) * 0.14;
            haloInnerGroup.rotation.z -= step * 0.34 * speedMult;
            haloInnerGroup.rotation.y = 0.28 + Math.cos(t * 0.65) * 0.16;

            // Caustic shader & spectral sparkles
            if (caustic) {
              caustic.material.uniforms.uTime.value = t;
            }
            if (sparkles) {
              sparkles.material.uniforms.uTime.value = t;
              sparkles.points.rotation.y += step * 0.12;
              sparkles.points.rotation.z = Math.sin(t * 0.25) * 0.08;
            }

            // Orbiting prism assemblies, breathing radius, self-spin & hue shift
            orbits.forEach((o, i) => {
              o.spinner.rotation.z += step * o.cfg.speed * speedMult;
              o.plane.rotation.x = o.cfg.tiltX + Math.sin(t * 0.45 + i * 2.1) * 0.12;

              // Gentle radial breathing along orbit
              const breath = locked ? 0 : Math.sin(t * 1.4 + i * 2.09) * 0.018;
              o.assembly.root.position.x = o.cfg.radius + breath;

              // Local crystal tumble + satellite orbit
              o.assembly.crystal.rotation.y += step * (1.4 + i * 0.25) * speedMult;
              o.assembly.crystal.rotation.x = Math.sin(t * 1.1 + i) * 0.35;
              o.assembly.cage.rotation.copy(o.assembly.crystal.rotation);
              o.assembly.satPivot.rotation.z += step * (2.6 + i * 0.4) * speedMult;
              o.assembly.satPivot.rotation.x = Math.cos(t * 1.3 + i) * 0.6;

              if (o.trail) {
                o.trail.material.uniforms.uTime.value = t;
              }
              if (!locked && o.assembly.heartMat) {
                const hue = (o.cfg.hue + t * 0.08) % 1;
                tempColor.setHSL(hue, 1.0, 0.72);
                o.assembly.heartMat.color.copy(tempColor);
                o.assembly.wireMat.color.setHSL(hue, 0.9, 0.8);
                const pulse = 0.85 + 0.25 * Math.sin(t * 3.2 + i * 2.0);
                o.assembly.heart.scale.set(0.65 * pulse, 1.35 * pulse, 0.65 * pulse);
              }
            });

            // Orbiting chromatic lights for living specular sweep across the iridescent ring
            chromaLights.forEach((light, i) => {
              const a = t * (0.75 + i * 0.2) + i * Math.PI;
              light.position.set(
                Math.cos(a) * 0.52,
                Math.sin(a * 0.8) * 0.38,
                0.32 + Math.sin(a) * 0.14
              );
              light.color.setHSL((t * 0.11 + i * 0.5) % 1, 0.95, 0.62);
            });
          }
        ),
      };
    },
  });
})();
