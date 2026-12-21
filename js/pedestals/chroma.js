/* CHROMA — a living spectrum with three orbiting shards. */
(() => {
  const api = window.RRPedestal3D;
  if (!api) return;

  api.register('chroma', {
    name: 'Chromatic Spectrum',
    post: () => [
      api.post.bloom({ strength: 0.2, threshold: 0.6, radius: 0.007 }),
      api.post.chromatic({ amount: 0.001 }),
    ],
    build(ctx) {
      const { THREE, palette, accent, locked } = ctx;
      const stage = api.stage(ctx, { lights: { rim: 12, fill: 0.8 } });
      const iri = api.materials.iridescent({ speed: 0.08 });
      const btn = api.standardButton(ctx, {
        stage,
        variant: 'chroma',
        ring: { type: 'iridescent', radius: 0.26, tube: 0.016, material: iri },
        glow: locked ? 0.04 : 0.34,
        glowScale: 1.1,
        glowPulse: locked ? null : [0.22, 0.4, 1.2],
      });

      const shards = [];
      const shardMat = locked ? api.materials.metal(accent) : iri;
      for (let i = 0; i < 3; i++) {
        const pivot = new THREE.Group();
        pivot.rotation.z = (i / 3) * api.TAU;
        const shard = api.geometry.gem(0.04, shardMat);
        shard.position.x = 0.42;
        pivot.add(shard);
        btn.group.add(pivot);
        shards.push(pivot);
      }

      let dust = null;
      if (!locked) {
        dust = api.fx.particles(ctx, {
          count: 18, color: palette[2], size: 0.017, spread: 0.62,
          mode: 'orbit', speed: 0.6, seed: 43, opacity: 0.6,
        });
        btn.group.add(dust.object);
        ctx.auto.push(dust.update);

        const wave = api.fx.pulseRing(ctx, {
          color: palette[0], radius: 0.32, tube: 0.004, speed: 0.3, opacity: 0.2,
        });
        wave.object.position.z = btn.base.zFront + 0.03;
        btn.group.add(wave.object);
        ctx.auto.push(wave.update);
      }

      return {
        update: api.motion.compose(
          api.motion.float(btn.group, { base: btn.group.position.y, amplitude: 0.01, speed: 1.0 }),
          api.motion.sway(btn.group, { amplitude: 0.03, speed: 0.45 }),
          (t, dt) => {
            shards.forEach((p, i) => {
              p.rotation.y += dt * (0.35 + i * 0.08);
              p.rotation.x = Math.sin(t * 0.6 + i) * 0.2;
            });
          }
        ),
      };
    },
  });
})();