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

    // Optional post FX. A function creates fresh materials per mount.
    post: () => [api.post.vignette({ strength: 0.16, softness: 0.68 })],

    // Optional render options; these are the defaults unless overridden.
    render: {
      resolution: 'auto',            // native canvas size; a number forces a size
      scale: 1,                      // supersampling multiplier in auto mode
      exposure: 1.15,
      toneMapping: 'aces',
      environment: true,
    },

    build(ctx) {
      const { palette, accent, locked } = ctx;

      // 1. A stage: rounded pedestal + floor shadow + studio lights.
      const stage = api.stage(ctx, {
        angle: -0.38,
        pedestal: { edgeOpacity: 0.12 },
        lights: { preset: 'studio', rim: 10 },
      });

      // 2. The shared button assembly: beveled base, smooth procedural
      //    core, ring, ROLL/lock label and glow.
      const btn = api.standardButton(ctx, {
        stage,
        variant: 'brushed',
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
throws, the engine logs the problem and uses a generated pedestal for that
style. If WebGL or Three.js is unavailable, `app.js` uses the original 2D
renderer instead.

## Smooth by default, pixels by choice

The engine renders at the canvas's native device-pixel resolution, with
antialiasing, linear-filtered/mipmapped textures, studio reflections and
ACES tone mapping. It does **not** force a pixel look.

Opt into retro effects only when a design wants them:

```js
// Whole-frame pixelation, optionally with colour quantisation/dither.
render: { pixelate: { size: 105, levels: 24, dither: true } },

// Or as a post effect, alongside other optional effects.
post: () => [
  api.post.pixelate({ size: 105, levels: 24 }),
  api.post.scanlines({ intensity: 0.08 }),
  api.post.grain({ amount: 0.03 }),
],

// Optional nearest-neighbour canvas upscaling on top of pixelation.
render: { pixelate: true, pixelatedUpscale: true },

// Procedural-core colour quantisation only (not a screen-space effect).
standardButton(ctx, { stage, variant: 'void', pixelate: true });
```

`api.texture.pixel(...)` is also available for a deliberately nearest-
filtered texture; normal generated textures are smooth.

## The `ctx` object

| field | meaning |
| --- | --- |
| `THREE` | the Three.js namespace |
| `api`, `engine` | the engine API (`engine` is an alias of `api`) |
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
| `post` | per-mount post effects pushed by the child |
| `render` | render options for this mount |
| `resolution` | resolved render-target size in device pixels |
| `pointer` | normalized pointer `{ x, y, down, inside }` |
| `baseAngle` | the stage's resting 3/4 angle |
| `environment` | `{ studio(), apply(scene, options) }` reflection helpers |

`build(ctx, api)` may return `{ update(t, dt, ctx), group, dispose() }`.
`update` is optional, and `dispose` runs when the shop rebuilds.

## Render options

| option | purpose |
| --- | --- |
| `resolution: 'auto' \\| number` | native canvas resolution, or a fixed square size |
| `scale` | multiplier for auto resolution (e.g. `1.5` for supersampling) |
| `exposure`, `toneMapping` | `aces`, `agx`, `neutral`, `reinhard`, `cineon`, `linear`, `none` |
| `environment` | `true`, `false`, a texture, or generated-environment options |
| `envIntensity` | multiplier for physical materials' environment reflections |
| `background`, `fog` | scene background colour / fog config |
| `camera` | `{ fov, position, target, orthographic, size, near, far }` |
| `pixelate` | `true` or `{ size, levels, dither }` — optional |
| `post` | extra effects or a factory returning them |
| `motionScale`, `fps`, `paused` | playback controls |
| `interaction` | `'spin'`, `'tilt'`, `'both'`, `'none'`, or an options object |
| `autoRotate` | idle spin speed in radians/second |

## Engine helper map

| namespace | useful pieces |
| --- | --- |
| `api.stage(ctx, opts)` | pedestal, floor shadow, studio lights, button anchor; `lights.preset`, `shadows` |
| `api.standardButton(ctx, opts)` | beveled base + procedural core + ring + label + glow; `core: false`, `label: false`, `glow: false` |
| `api.buttonBase(ctx, opts)` | just the beveled base; returns `zFront` for attachments |
| `api.addRing(ctx, button, base, opts)` | torus, double, thick, dashed, rim, iridescent |
| `api.geometry` | shapes, extrude, rounded box/disc, torus, rings, gems, sphere, box, cylinder, cone, capsule, polyhedra, torus knot, lathe, tube, star, gear, helix, crystal, terrain, scatter, instanced, outline |
| `api.materials` | physical, standard, metal, chrome, glass, frosted, ceramic, velvet, basic, emissive, matcap, iridescent, gradient, fresnel, lava, core, toon, wireframe, hologram, dissolve, shader |
| `api.texture` | smooth `canvas`, `glow`, `shadow`, `label`, `noise`, `matcap`, `gradient`, and opt-in `pixel` |
| `api.lights(scene, accent, opts)` | animated studio rig with `studio`, `soft`, `dramatic`, `neon`, `flat` presets |
| `api.environment` | `studio(options)` generated PMREM reflections, `apply(scene, value)` |
| `api.fx` | glow, particles, sparkles, fireflies, vortex, energyOrb, smoke, lightning, orbit, pulseRing, beam, shockwave, dust, trail, label |
| `api.post` | optional pixelate, bloom, vignette, chromatic, grain, scanlines, colorGrade, blur, fxaa, sharpen, halftone, custom |
| `api.motion` | float, sway, spin, breathe, orbit, tween, spring, keyframes, lookAt, shake, damp, pointer, path, pulse, wobble, noise, sequence, stagger, delay, compose |
| `api.color` | make, mix, ramp, scale, gray, rgba |
| `api.math` / `api.random` | easing, lerp/damp, seeded RNG |

### Core shader variants

`standardButton({ variant })` accepts:

`brushed`, `molten`, `faceted`, `ice`, `prism`, `void`, `sunburst`,
`chroma`, `rings`, `grid`, `waves`, `hologram`.

The core shader is smooth by default. Its optional `levels`/`dither`
settings are only applied when a design asks for them.

### Motion tips

- Keep the pedestal planted. Animate the button, its light and its FX.
- Small amplitudes (0.008–0.012) and slow speeds (0.3–1.0) read as
  premium; large wobbles read as a toy.
- `ctx.auto.push(fn)` is for FX updates; the returned `update` is for the
  button's own motion.
- A throwing animation is disabled with a console warning rather than
  breaking the rest of the shop.

## Adding a brand-new style

1. Add a block to `RR_STYLES` in `js/styles.js`.
2. Copy a child script to `js/pedestals/<id>.js`, change the `register`
   id and edit the design.
3. Add one `<script>` tag for it in `index.html`.
4. Reload. The shop, unlock toast and 2D fallback pick it up automatically.

## Pipeline / performance

- One shared WebGL context renders every pedestal at its native backing
  resolution (up to 1024), then smooth-scales to the canvas.
- Optional post FX run through a multisampled render-target chain; no post
  chain is allocated when a design uses no effects.
- All textures and studio reflections are generated at runtime and cached;
  no image assets.
- The animation loop only runs while the Styles tab is visible.
- If WebGL or Three.js is unavailable, `app.js` uses the original 2D
  renderer in `styles.js`.
- Drag any pedestal to spin it; the engine handles inertia and cleanup.