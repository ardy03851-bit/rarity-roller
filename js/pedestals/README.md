# Pedestal child scripts

Each file in this folder owns **one** shop pedestal. The shared WebGL
machinery lives one level up in `js/pedestal-engine.js`; these scripts only
describe the look and motion of their style.

```
js/pedestal-engine.js      the rich engine (renderer, geometry, materials, FX, motion)
js/pedestals/classic.js    one style's pedestal
js/pedestals/ember.js      ...
```

## Editing a pedestal

Open the style's file and change its `build(ctx)` function. Everything is
plain Three.js plus the engine helpers — no build step, no imports.

```js
(() => {
  const api = window.RRPedestal3D;
  if (!api) return;

  api.register('classic', {
    name: 'Brushed Silver',          // optional label for tools/debug
    build(ctx) {
      const { THREE, palette, accent, locked } = ctx;

      // 1. A stage: rounded pedestal + floor shadow + studio lights.
      const stage = api.stage(ctx, { angle: -0.38 });

      // 2. The shared button assembly: beveled base, pixel core,
      //    ring, ROLL/lock label and glow.
      const btn = api.standardButton(ctx, {
        stage,
        variant: 'brushed',          // procedural core shader
        ring: { type: 'torus', radius: 0.26, tube: 0.012 },
        glow: 0.22,
        glowPulse: [0.16, 0.26, 1.1],
      });

      // 3. Add anything else with the engine helpers.
      const ticks = api.geometry.segmentedRing(
        36, 0.293, api.materials.metal(accent), { dash: [0.003, 0.008, 0.006] }
      );
      ticks.position.z = btn.base.zFront + 0.014;
      btn.group.add(ticks);

      // 4. Return an optional per-frame update. Keep motion small.
      return {
        update: api.motion.compose(
          api.motion.float(btn.group, { amplitude: 0.008, speed: 0.9 }),
          api.motion.sway(btn.group, { amplitude: 0.025, speed: 0.4 })
        ),
      };
    },
  });
})();
```

Save and reload — the shop picks it up. If a child script is missing or
throws, the engine falls back to a generated pedestal for that style.

## The `ctx` object

| field | meaning |
| --- | --- |
| `THREE` | the Three.js namespace |
| `style` | the style config from `RR_STYLES` |
| `locked` | whether this style is locked |
| `index` | style index (0–7) |
| `palette` | three `THREE.Color`s, grayscale when locked |
| `paletteHexes` | the same palette as hex strings |
| `accent`, `accentHex` | style accent color |
| `world` | root `THREE.Group` for the scene (drag rotates this) |
| `scene`, `camera`, `renderer` | raw Three.js objects |
| `rng()` | seeded random, stable per style + lock state |
| `auto` | array of `(t, dt, ctx)` functions the engine runs every frame |
| `pointer` | normalized pointer `{ x, y, down }` over the canvas |
| `baseAngle` | the stage's resting 3/4 angle |

## Engine helper map

| namespace | useful pieces |
| --- | --- |
| `api.stage(ctx, opts)` | pedestal, floor shadow, studio lights, button anchor |
| `api.standardButton(ctx, opts)` | beveled base + pixel core + ring + label + glow |
| `api.buttonBase(ctx, opts)` | just the beveled base; returns `zFront` for attachments |
| `api.addRing(ctx, button, base, opts)` | torus, double, thick, dashed, rim, iridescent |
| `api.geometry` | `roundedRectShape`, `beveledDisc`, `roundedBox`, `extrude`, `torus`, `rim`, `segmentedRing`, `gem`, `starShape`, ... |
| `api.materials` | `physical`, `metal`, `glass`, `basic`, `iridescent`, `core`, `shader` |
| `api.texture` | `canvas`, `glow`, `shadow`, `label`, `noise` |
| `api.lights(scene, accent, opts)` | animated studio rig |
| `api.fx` | `glow`, `particles`, `orbit`, `pulseRing`, `label` |
| `api.motion` | `float`, `sway`, `spin`, `breathe`, `orbit`, `tween`, `compose` |
| `api.color` | `make`, `mix`, `ramp`, `scale`, `gray`, `rgba` |
| `api.math` / `api.random` | easing, lerp/damp, seeded RNG |

### Core shader variants

`standardButton({ variant })` accepts:

`brushed`, `molten`, `faceted`, `ice`, `prism`, `void`, `sunburst`,
`chroma`, `rings`, `grid`, `waves`, `hologram`.

### Motion tips

- Keep the pedestal planted. Animate the button, its light and its FX.
- Small amplitudes (0.008–0.012) and slow speeds (0.3–1.0) read as
  premium; large wobbles read as a toy.
- `ctx.auto.push(fn)` is for FX updates; the returned `update` is for the
  button's own motion.

## Adding a brand-new style

1. Add a block to `RR_STYLES` in `js/styles.js`.
2. Copy a child script to `js/pedestals/<id>.js`, change the `register`
   id and edit the design.
3. Add one `<script>` tag for it in `index.html`.
4. Reload. The shop, unlock toast and 2D fallback pick it up automatically.

## Pipeline / performance

- One shared WebGL context renders every pedestal at 105×105, then the
  engine nearest-neighbour upscales to the canvas for the pixel look.
- All textures are generated at runtime and cached; no image assets.
- The animation loop only runs while the Styles tab is visible.
- If WebGL is unavailable, `app.js` uses the original 2D renderer in
  `styles.js`.
- Drag any pedestal to spin it; the engine handles inertia and cleanup.