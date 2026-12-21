/* EMBER — molten core, double ring, warm sparks. */
(() => {
  const api = window.RRPedestal3D;
  if (!api) return;

  api.register('ember', {
    name: 'Molten Ember',
    post: () => [api.post.bloom({ strength: 0.26, threshold: 0.6, radius: 0.008 })],
    build(ctx) {
      const { THREE, palette, accent, locked } = ctx;
      const stage = api.stage(ctx, {
        pedestal: { color: api.color.scale(palette[1], 0.62), edgeOpacity: 0.24 },
        lights: { rim: 12, fill: 0.7 },
      });
      const btn = api.standardButton(ctx, {
        stage,
        variant: 'molten',
        ring: { type: 'double', radius: 0.25, tube: 0.014, outer: 0.325, outerTube: 0.008 },
        glow: locked ? 0.04 : 0.34,
        glowScale: 1.1,
        glowPulse: locked ? null : [0.24, 0.4, 1.5],
      });

      btn.base.material.emissive = new THREE.Color(accent);
      btn.base.material.emissiveIntensity = locked ? 0.02 : 0.08;

      let embers = null;
      if (!locked) {
        embers = api.fx.particles(ctx, {
          count: 24, color: palette[2], size: 0.02, spread: 0.55,
          mode: 'rise', speed: 1.1, seed: 7, opacity: 0.78,
        });
        btn.group.add(embers.object);
        ctx.auto.push(embers.update);
      }

      return {
        update: api.motion.compose(
          api.motion.float(btn.group, { base: btn.group.position.y, amplitude: 0.01, speed: 1.1 }),
          api.motion.sway(btn.group, { amplitude: 0.03, speed: 0.45 }),
          (t) => { if (!locked) btn.base.material.emissiveIntensity = 0.07 + 0.04 * Math.sin(t * 2.0); }
        ),
      };
    },
  });
})();