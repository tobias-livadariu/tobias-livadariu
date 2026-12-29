# Profile terminal renderer

The GitHub profile README is a single generated SVG. `profile-readme.yml` renders
it every day, and on pushes that touch the inputs listed in that workflow.

## The two paths

Rendering is split so that the part needing a browser runs rarely and locally,
while the part running daily in CI needs nothing but Node.

| | command | needs | when |
|---|---|---|---|
| **Render** | `npm run render` | Node only | every day, in CI |
| **Rebuild frames** | `npm run build:frames` | dev deps + Chrome | only when the island art or its tuning changes |
| **Rebuild font** | `npm run build:font` | `pyftsubset` | only when the typeface changes |

Turning the island spritesheet into coloured ASCII means rasterizing and sampling
pixels, which needs a real browser. The atlas, projection, grid and tuning
profile determine the frames. They are built once and committed to
`assets/generated/island-ascii-frames.json`. Every later render replays that
cache. This is why `playwright-core` is a **devDependency** and why the workflow
has no install step.

## Rebuild the frames after changing any of these

- `assets/source/islands-1.png` or `assets/source/islands-1.json`
- the projection in `scripts/ascii-globe.mjs`
- `STATIC_ASCII_PROFILES` in `ascii-image-profiles.mjs`
- the island grid size or `ISLAND_FLIP_X` in `render-profile-readme.mjs`

```sh
npm install          # once, to get playwright-core
npm run build:frames # rewrites the cache, then renders
```

The cache stores a fingerprint of exactly those inputs. If they change without a
rebuild, `npm run render` fails with a message naming the fix rather than
silently drawing the previous artwork. CI runs the plain render, so a forgotten
rebuild fails the workflow instead of shipping stale art.

The rebuild launches Chrome through `playwright-core`, which ships no browsers of
its own. It uses your installed Chrome by default; override with
`PROFILE_ASCII_BROWSER_EXECUTABLE` or `PROFILE_ASCII_BROWSER_CHANNEL`.

## Tilted globe

The sprite already includes lighting. Take the central eight columns of
each 100 px frame and use the palette to label sea, land and clouds.
Joining those strips gives an approximate 400 × 100 map. The source hides
the terrain under clouds, so revealed gaps use the sea colour.

The globe turns under a fixed light. Each character samples a 5 × 5 grid
on a sphere tilted 14° and viewed from 21° above the equator. A second
sphere at 1.033 times the radius carries the clouds. For each surface
sample, trace toward the light to find the cloud casting a shadow there.
Only longitude changes between frames. The portfolio About header uses
the same palette and projection with 3 × 3 samples on a smaller grid.

The two repositories build independently. When changing the geometry or
island colours, compare with `portfolio-v3/src/modals/components/ascii-globe.ts`.
Check the final frame against the first and look at both mirrored coastlines.

## Animation

The default is the complete profile with a still planet and sky. When the
browser reports `prefers-reduced-motion: no-preference`, the planet starts
rotating immediately at 140 ms per frame. A single sweep reveals the profile
over the first fifth of a turn (10 of 50 frames, 1.4 s).

The sweep moves continuously between planet frames. Each frame sets
`--rows` to show or hide the individual glyph rows and their backing.
Keep the frame groups in ascending order. Hiding a whole SVG group can
still incur text layout costs in Chrome, and hiding the sketch group can
restart its animation when the planet comes back around.

The sweep travels down from the top left. Its leading edge reaches a point
when it has travelled `y + x * tan(14°)`. The text supplies the mask for
a brief tint, keeping the space between characters dark. The globe and
stars share a curved mask that clears the cyan sketch as the wave passes.
The renderer emits sketch rows only for frames where the sweep can reach
them. The rotation continues underneath the reveal.

GitHub can clone the page several times during a tab switch and reuse
the image on return. The SVG can't see the click or count navigations.
Chrome rewinds CSS keyframes on a clone while a running transition keeps
its progress. Two countdowns use that difference to choose the animation.

- On first display, `--wave-left` counts down from 560 to 1 over four
  planet frames. `--exit-left` starts at zero. CSS clamps their difference
  to an opacity between zero and one.
- At 560 ms, when Orion would have faded, `arm` sets `--exit-left` to 620.
  The inner group's stepped opacity transition holds the current choice
  for the remaining 840 ms of the sweep. Keep the clocks on the parent and
  the opacity on the child so the browser can transition between the two states.
- A rewind cancels that hold and starts the exit countdown. Its 60 ms
  lead hides the wave during the peel. On a quick return, the wave
  restarts while the exit countdown has already advanced.

On return, Chrome can paint the SVG at time zero while CSS still shows
the peel. A 1 ms SVG `<set>` covers that sample with the terminal background
if the exit countdown has advanced. It has no effect if the browser skips
that sample or the countdown is still full, as it is on departure.
The opening starts at zero radius to keep the belt hidden even if Chrome
suspended the image before the countdown moved. In that case the intact
planet can briefly reappear.

When Chrome rewinds the planet, a discrete `display` transition keeps
the outgoing frame visible for 210 ms as the opening expands from Orion's
belt. Each frame has an opaque backing so the restarted glyphs stay hidden
between its characters. Frame zero needs no hold because it is the first
frame after the rewind. The one-shot `release` sets the hold to zero before
frame one ends at 280 ms. It stays zero across ordinary seven-second turns.
Browsers without discrete display transitions can show the restarted frame
during the peel.

The [Orion chart](https://www.astro4edu.org/media/diagrams/pdf/orion-constellation-map_en.pdf)
is simplified to the hourglass, head and sword on the Iosevka grid.
Each main star samples its colour from the planet cell above it, averaged
over all 50 frames. The brightest stars have longer rays. Staggered glyph
changes make the stars shimmer while visible and stop after the exit.
Dimmer, stationary dots and crosses fill the sky behind the globe. A third
of them take their tint from the planet. The rest use the outer sky's blue.
On a slow tab switch the rotating planet returns by 700 ms. The gutter
and profile text stay visible.
This is a timing heuristic. Leaving in the first 560 ms can replay the wave.
If the browser suspends the image or keeps playing without a rewind, it
can skip the peel. A fresh SVG gets its own reveal.

To check this in Chrome, load the README image in an `<img>` and run
`document.body.cloneNode(true)` in DevTools. Try it about 600 ms into
the reveal and again after the sweep has finished.
Chrome can suspend the copied image until the next paint. Resize the window
if it pauses. The profile text should stay legible throughout the peel.
To check the return, remove the image during the peel and insert a new
`<img>` with the same URL. Check both a quick return and one after a few
seconds. Inspect the first frames of a screen recording for a glimpse
of Orion before the sweep starts at the prompt.

Stars use the portfolio's seed so their positions stay fixed between renders.
The renderer samples more points near the planet and checks the distance from
each candidate to the silhouette across all frames. Some stars hold still.
The others keep their colour and step through `.`, `+` and `*` at different
phases on three- to seven-second cycles. The renderer uses the sweep
speed and each star's position to keep it lit as the cyan sketch clears.
Vertical offsets keep the ink centred as each glyph changes.

Preview the SVG inside an `<img>` as well as on its own. An embedded image
has its own animation clock and can miss the start of the reveal if the browser
paints it late.

## Reserving space in the README

GitHub's Markdown renderer adds `max-width: 100%` and `height: auto` when
the image has numeric dimensions. That lets the browser reserve the image's
aspect ratio while it downloads. The renderer uses a width of 1000 to fill
the profile column and recomputes the height whenever the row count changes.
The page background shows through until the browser paints the SVG.

To check this locally, use GitHub's rendered image tag (including its inline
style), delay the image response, and compare the height before and after
decoding. A bare HTML preview without GitHub's styles will keep a fixed height.

## Keeping the SVG small

The SVG run-length encodes each row into `<tspan>` elements, so its size is
driven by how often the colour changes between neighbouring cells, not by the
frame count. Sampling noise used to leave adjacent cells differing by a unit or
two, which broke every run and tripled the file.

Two knobs in `ascii-image-profiles.mjs` control this, and they do different jobs:

- **`color.levels`** snaps each channel onto evenly spaced steps. This shrinks
  the *vocabulary* of colours, which is what gzip rewards, since a small set of
  repeated strings compresses far better than a large one.
- **`color.mergeThreshold`** bounds the difference between each cell and its
  run's final colour. With a threshold of 8, red values of 32, 40 and 48 can
  share a single run at 40. The renderer keeps the first value until it has to
  move it, and starts a new run when any channel runs out of acceptable values.
  Spaces need no colour and still occupy their full width.

On the tilted globe the largest channel difference per visible cell averages
5.02 and peaks at 8 out of 255. Merging preserves all 108,750 character positions.

### Things that were measured and rejected

The palette and CSS measurements below used the original raster conversion.

- **A better colour palette (median cut).** Going from 2,595 colours to 257 cut
  run count by only 3% while pushing peak error to 46/255. Runs break because of
  *spatial* variation from the dithering, not because the palette is large.
- **`<use>` to share repeated rows.** The tilted globe still has 1,424 distinct
  rows out of 1,450 after merging neighbouring colours.
- **Swapping `fill="#rrggbb"` for CSS classes.** Cuts 100 KB of raw size and
  makes the gzipped file *bigger* (125.1 KB to 126.0 KB). gzip already replaces
  each repeated fill with a back-reference; the stylesheet adds thousands of
  unique rules that compress badly. Raw size is not the target.

### The embedded font

The SVG embeds its font so it renders the same everywhere.
The vendored `IosevkaTerm-Regular.ascii.woff2`
is misleading: its cmap is trimmed to 95 codepoints but it still carries all 2809
of Iosevka's glyph outlines, so 64 KB of every download was glyphs that can never
be drawn.

`assets/generated/iosevka-term-regular.ascii.subset.woff2` is the real subset at
5 KB, built by `npm run build:font`. It keeps the same 95 printable ASCII
codepoints, the same advance widths, and the `zero` feature the stylesheet
enables. Screenshots of the SVG before and after the swap are pixel-identical.

It subsets `U+0020-007E` rather than only the glyphs currently used, because the
stats text changes daily and a glyph missing from the subset would render as a
fallback box.

### Tuning notes

Two things to keep in mind when tuning:

- **Glyphs must not change.** `levels` only affects colour. If a change alters
  the characters, it changed the render, not just the encoding.
- **Measure the gzipped size.** GitHub serves the SVG with `content-encoding:
  gzip`, so transfer size is roughly an eighth of the size on disk.

## Commit stats are a rolling window

`COMMIT_WINDOW_DAYS` in `render-profile-readme.mjs` is how far back the
commit section looks, counted from the moment of the render. It is deliberately
not the calendar month: a calendar window shows almost nothing on the 1st and
fills up over the following weeks, which reads as inactivity right next to a
contribution graph that says otherwise.

Repositories come from the owner's repo list, filtered to those pushed inside
the window, not from the public events feed. Events are capped at roughly 300
entries and the head SHA an event records stops resolving after a force push,
so an actively worked repository could vanish from these numbers. Switching to
the repo list took the reported total from 2 commits to 87 on the same day.

Only the default branch counts, and only commits whose author is the user. That
is what GitHub's contribution graph counts, and matching it is the point, since
the two sit next to each other on the profile.

Three sources feed the section:

- **Owned public repositories**, counted over the default branch via REST.
- **Repositories the user does not own**, from the contributions graph, shown as
  `owner/repo`. There is no REST endpoint for "repositories I contributed to",
  and the graph already counts only default branch commits in non-forks, which
  is the wanted rule: work landed on someone's main branch counts, a commit
  pushed to an arbitrary branch of a large project does not.
- **Private repositories**, summed into one `{PRIVATE}` row. The count is
  shareable, the repository names are not, so they are never emitted. The braces
  render in the comment colour and the word in the row colour, so it reads as a
  category rather than a repo called PRIVATE.

### PROFILE_TOKEN

The workflow's own `GITHUB_TOKEN` is scoped to this repository, so it cannot
list private repositories. Without more, `{PRIVATE}` is 0 and the row is simply
left out; nothing else is affected.

To count private work, add a personal access token with the `repo` scope as a
repository secret named `PROFILE_TOKEN`. The workflow already passes it through.
`authHeaders` prefers it over `GITHUB_TOKEN` when it is non-empty, using `||`
rather than `??` so that an unset secret, which arrives as an empty string,
falls through instead of blanking the authorization header.

## Environment variables

| variable | effect |
|---|---|
| `PROFILE_README_OFFLINE=1` | skip the GitHub API and use the fallback stats; useful for local runs |
| `PROFILE_USERNAME` | render a different account's stats |
| `PROFILE_REBUILD_FRAMES=1` | same as passing `--rebuild-frames` |
| `PROFILE_ASCII_BROWSER_EXECUTABLE` | explicit browser binary for the rebuild |
| `PROFILE_ASCII_BROWSER_CHANNEL` | playwright channel for the rebuild (default `chrome`) |
