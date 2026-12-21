/* VERDANT — green glass squircle with orbiting facets. */
(() => {
  const api = window.RRPedestal3D;
  if (!api) return;

  api.register('verdant', {
    name: 'Verdant Glass',
    post: () => [api.post.colorGrade({ saturation: 1.08, contrast: 1.03 })],
    build(ctx) {
      const { palette, accent, locked } = ctx;
      const stage = api.stage(ctx, { lights: { rim: 8, fill: 0.5 } });
      const btn = api.standardButton(ctx, {
        stage,
        variant: 'faceted',
        material: api.materials.glass(palette[1], { opacity: 0.88 }),
        ring: {
          type: 'rim',
          thickness: 0.032,
          material: api.materials.metal(accent, { roughness: 0.22 }),
        },
        glow: locked ? 0.04 : 0.26,
        glowPulse: locked ? null : [0.18, 0.3, 1.0],
      });

      let motes = null;
      if (!locked) {
        motes = api.fx.orbit(ctx, {
          count: 5,
          radius: 0.4,
          size: 0.027,
          speed: 0.22,
          tilt: 0.55,
          material: api.materials.glass(palette[0], { opacity: 0.9 }),
        });
        btn.group.add(motes.object);
        ctx.auto.push(motes.update);
      }

      return {
        update: api.motion.compose(
          api.motion.float(btn.group, { base: btn.group.position.y, amplitude: 0.01, speed: 0.95 }),
          api.motion.sway(btn.group, { amplitude: 0.03, speed: 0.4 })
        ),
      };
    },
  });
})();