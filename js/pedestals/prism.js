/* PRISM — an iridescent square with four little corner gems. */
(() => {
  const api = window.RRPedestal3D;
  if (!api) return;

  api.register('prism', {
    name: 'Prismatic Cut',
    post: () => [
      api.post.bloom({ strength: 0.18, threshold: 0.62, radius: 0.007 }),
      api.post.chromatic({ amount: 0.0012 }),
    ],
    build(ctx) {
      const { THREE, palette, accent, locked } = ctx;
      const stage = api.stage(ctx, { angle: -0.42, lights: { rim: 10, fill: 0.7 } });
      const iri = api.materials.iridescent({ speed: 0.05 });
      const btn = api.standardButton(ctx, {
        stage,
        shape: 'square',
        variant: 'prism',
        material: api.materials.physical(palette[1], { metalness: 0.35, roughness: 0.18, clearcoat: 1 }),
        ring: { type: 'rim', thickness: 0.03, material: iri },
        glow: locked ? 0.04 : 0.3,
        glowScale: 1.05,
        glowPulse: locked ? null : [0.2, 0.34, 1.1],
      });

      const gems = [];
      const gemMat = locked ? api.materials.metal(accent) : iri;
      for (let i = 0; i < 4; i++) {
        const g = api.geometry.gem(0.032, gemMat);
        g.position.set(i % 2 ? 0.23 : -0.23, i < 2 ? 0.23 : -0.23, btn.base.zFront + 0.04);
        btn.group.add(g);
        gems.push(g);
      }

      let sparkles = null;
      if (!locked) {
        sparkles = api.fx.particles(ctx, {
          count: 16, color: palette[2], size: 0.018, spread: 0.6,
          mode: 'orbit', speed: 0.5, seed: 23, opacity: 0.65,
        });
        btn.group.add(sparkles.object);
        ctx.auto.push(sparkles.update);
      }

      return {
        update: api.motion.compose(
          api.motion.float(btn.group, { base: btn.group.position.y, amplitude: 0.009, speed: 0.9 }),
          api.motion.sway(btn.group, { amplitude: 0.03, speed: 0.42 }),
          (t) => {
            gems.forEach((g, i) => {
              g.rotation.x = t * 0.6 + i;
              g.rotation.y = t * 0.8 + i * 0.7;
            });
          }
        ),
      };
    },
  });
})();