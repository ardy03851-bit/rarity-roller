/* VOID — a segmented violet ring around a dark starfield. */
(() => {
  const api = window.RRPedestal3D;
  if (!api) return;

  api.register('void', {
    name: 'Void Starfield',
    post: () => [
      api.post.vignette({ strength: 0.42, softness: 0.6 }),
      api.post.grain({ amount: 0.03 }),
    ],
    build(ctx) {
      const { palette, accent, locked } = ctx;
      const stage = api.stage(ctx, {
        pedestal: { color: api.color.scale(palette[1], 0.45), edgeOpacity: 0.3 },
        lights: { hemi: 0.65, key: 1.7, rim: 14, fill: 0.4 },
      });
      const btn = api.standardButton(ctx, {
        stage,
        variant: 'void',
        material: api.materials.physical(palette[1], { metalness: 0.85, roughness: 0.2, clearcoat: 1 }),
        ring: { type: 'dashed', count: 14, radius: 0.27, dash: [0.05, 0.016, 0.02] },
        glow: locked ? 0.03 : 0.3,
        glowScale: 1.12,
        glowPulse: locked ? null : [0.2, 0.38, 0.8],
      });

      let motes = null;
      if (!locked) {
        motes = api.fx.particles(ctx, {
          count: 20, color: palette[0], size: 0.018, spread: 0.6,
          mode: 'orbit', speed: 0.55, seed: 31, opacity: 0.62,
        });
        btn.group.add(motes.object);
        ctx.auto.push(motes.update);

        const wave = api.fx.pulseRing(ctx, {
          color: accent, radius: 0.3, tube: 0.005, speed: 0.18, opacity: 0.25,
        });
        wave.object.position.z = btn.base.zFront + 0.03;
        btn.group.add(wave.object);
        ctx.auto.push(wave.update);
      }

      return {
        update: api.motion.compose(
          api.motion.float(btn.group, { base: btn.group.position.y, amplitude: 0.012, speed: 0.75 }),
          api.motion.sway(btn.group, { amplitude: 0.022, speed: 0.3 })
        ),
      };
    },
  });
})();