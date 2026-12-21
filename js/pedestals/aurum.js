/* AURUM — heavy gold, a sunburst core and slow golden satellites. */
(() => {
  const api = window.RRPedestal3D;
  if (!api) return;

  api.register('aurum', {
    name: 'Aurum Sunburst',
    post: () => [api.post.bloom({ strength: 0.22, threshold: 0.6, radius: 0.007 })],
    build(ctx) {
      const { palette, accent, locked } = ctx;
      const stage = api.stage(ctx, {
        pedestal: { color: api.color.scale(palette[1], 0.8), edgeOpacity: 0.3 },
        lights: { rim: 12, fill: 0.75 },
      });
      const btn = api.standardButton(ctx, {
        stage,
        variant: 'sunburst',
        material: api.materials.metal(palette[1], { roughness: 0.24 }),
        ring: {
          type: 'thick',
          radius: 0.25,
          tube: 0.028,
          material: api.materials.metal(accent, { roughness: 0.16 }),
        },
        glow: locked ? 0.04 : 0.3,
        glowPulse: locked ? null : [0.2, 0.34, 1.0],
      });

      let satellites = null;
      if (!locked) {
        satellites = api.fx.orbit(ctx, {
          count: 4,
          radius: 0.4,
          size: 0.03,
          speed: 0.2,
          tilt: 0.4,
          material: api.materials.metal(palette[2], { roughness: 0.18 }),
        });
        btn.group.add(satellites.object);
        ctx.auto.push(satellites.update);
      }

      return {
        update: api.motion.compose(
          api.motion.float(btn.group, { base: btn.group.position.y, amplitude: 0.008, speed: 0.8 }),
          api.motion.sway(btn.group, { amplitude: 0.025, speed: 0.35 })
        ),
      };
    },
  });
})();