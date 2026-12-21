/* AZURE — icy rings, a cool pulse and drifting glints. */
(() => {
  const api = window.RRPedestal3D;
  if (!api) return;

  api.register('azure', {
    name: 'Glacial Azure',
    post: () => [api.post.bloom({ strength: 0.2, threshold: 0.62, radius: 0.007 })],
    build(ctx) {
      const { palette, accent, locked } = ctx;
      const stage = api.stage(ctx, { lights: { rim: 12, fill: 0.65 } });
      const btn = api.standardButton(ctx, {
        stage,
        variant: 'ice',
        ring: { type: 'torus', radius: 0.26, tube: 0.013 },
        glow: locked ? 0.04 : 0.28,
        glowPulse: locked ? null : [0.2, 0.32, 0.9],
      });

      const inner = api.geometry.torus(
        0.19, 0.006,
        api.materials.metal(palette[2], { roughness: 0.15 })
      );
      inner.position.z = btn.base.zFront + 0.018;
      btn.group.add(inner);

      let glints = null;
      if (!locked) {
        glints = api.fx.particles(ctx, {
          count: 14, color: palette[2], size: 0.015, spread: 0.58,
          mode: 'orbit', speed: 0.7, seed: 11, opacity: 0.55,
        });
        btn.group.add(glints.object);
        ctx.auto.push(glints.update);

        const wave = api.fx.pulseRing(ctx, {
          color: accent, radius: 0.32, tube: 0.004, speed: 0.25, opacity: 0.22,
        });
        wave.object.position.z = btn.base.zFront + 0.03;
        btn.group.add(wave.object);
        ctx.auto.push(wave.update);
      }

      return {
        update: api.motion.compose(
          api.motion.float(btn.group, { base: btn.group.position.y, amplitude: 0.009, speed: 0.85 }),
          api.motion.sway(btn.group, { amplitude: 0.028, speed: 0.38 })
        ),
      };
    },
  });
})();