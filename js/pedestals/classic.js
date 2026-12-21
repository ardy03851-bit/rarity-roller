/* CLASSIC — brushed silver, a fine minute track, quiet light. */
(() => {
  const api = window.RRPedestal3D;
  if (!api) return;

  api.register('classic', {
    name: 'Brushed Silver',
    post: () => [api.post.vignette({ strength: 0.16, softness: 0.68 })],
    build(ctx) {
      const { palette, accent, locked } = ctx;
      const stage = api.stage(ctx, { pedestal: { edgeOpacity: 0.12 } });
      const btn = api.standardButton(ctx, {
        stage,
        variant: 'brushed',
        ring: { type: 'torus', radius: 0.258, tube: 0.011 },
        glow: locked ? 0.04 : 0.2,
        glowPulse: locked ? null : [0.15, 0.24, 1.1],
      });

      const ticks = api.geometry.segmentedRing(
        36, 0.293,
        api.materials.metal(accent, { roughness: 0.32 }),
        { dash: [0.003, 0.008, 0.006] }
      );
      ticks.position.z = btn.base.zFront + 0.014;
      btn.group.add(ticks);

      return {
        update: api.motion.compose(
          api.motion.float(btn.group, { base: btn.group.position.y, amplitude: 0.008, speed: 0.9 }),
          api.motion.sway(btn.group, { amplitude: 0.025, speed: 0.4 }),
          (t) => { ticks.rotation.z = t * 0.015; }
        ),
      };
    },
  });
})();