# excalidraw/excalidraw: Arrowhead size for Excalidraw

_In the author's words:_ Excalidraw issue #6712 "Arrowheads are too big and cant be changed of size": let me choose a smaller (or larger) arrowhead size per arrow, e.g. "when arrow is selected the option xsmall, small, normal, large, xlarge"; the default size stays exactly as it is today, and the choice is kept in the saved drawing.

## What it does

**Benefit:** arrowheads in Excalidraw have one fixed size (25 px for the standard arrow, smaller only when the last segment is short), which is often too big for small or dense diagrams. This mod adds an **Arrowhead size** choice (**S / M / L**) to the properties panel of a selected arrow, next to the arrowhead pickers. S is half the standard size, L is one and a half times it, M is today's size. The choice is per arrow and is saved with the drawing.

Answers [excalidraw/excalidraw#6712 "Arrowheads are too big and cant be changed of size"](https://github.com/excalidraw/excalidraw/issues/6712).

![After: S, M (stock) and L arrowheads](images/after-small-medium-large.png)

![After: the Arrowhead size choice in the properties panel](images/after-panel.png)

- **Verified on:** Excalidraw **v0.18.1** (commit `a2ec2889babf`), the release that fixes GHSA-39h7-pwv7-rc3x.
- **Default unchanged:** an arrow whose size you never touch is drawn and exported byte-for-byte as in stock v0.18.1, and nothing is added to it in the file.
- **Saved in the drawing:** the size lives in the arrow's `customData.arrowheadSize` (`"S"` or `"L"`; M stores nothing). `customData` is a standard Excalidraw element field, so stock Excalidraw keeps the value and simply draws those arrows at the standard size (expected from the file format; not covered by a check).

**Checks** (headless Chrome against the built app; the SVG comes from the app's own *Export image > SVG*):

- `size-small-large` (proof, fails without the mod): draws three arrows, picks **Small** for one and **Large** for another from the properties panel, then exports SVG. The small arrowhead must spread less than 65% of the standard one, the large one more than 130% (measured as the arrowhead's spread across the line). The third arrow must be byte-identical, the arrows' length must not change, the choice must be in the saved drawing, it must survive a page reload, and picking **Medium** must give back exactly the stock arrowhead.
- `default-unchanged` (guard): twelve arrows that together use every arrowhead type (arrow, triangle, triangle outline, bar, dot, circle, circle outline, diamond, diamond outline, all three crowfoot types) and include a short capped arrow, a multi-point arrow, a curved sloppy arrow and a thick rough arrow. Their exported SVG paths must match a SHA-256 fingerprint recorded from stock v0.18.1, and no size is stored for untouched arrows.
- The app's own tests (`modjolt test`: 11 vitest files, 268 tests of which 1 is skipped upstream, covering bounds, restore, export, history, linear editor, elbow arrows, regression and context menu) pass with the mod, with no new failures against untouched v0.18.1.

**Limits**

- Three sizes, not a free slider; S = 0.5x, L = 1.5x the standard size.
- Per arrow only: new arrows always start at M (there is no "current size" for the arrow tool), the size is part of the arrow's data, so duplicating or copying an arrow should carry it (not covered by a check).
- Very short segments still cap the arrowhead at half the segment length, as stock does, so L can look the same as M on short arrows.
- The label "Arrowhead size" is in English only; other languages fall back to English.
- Collaboration (shared rooms) and Excalidraw+ were not tested. Other people viewing the drawing without the mod see standard-size arrowheads.
- Upstream changes arrowhead code often (for example #12439, merged after v0.18.1, reworked sizing in `packages/element/src/bounds.ts`). This mod may need porting on the next release.

## Get this feature

_No link to this mod has been added yet, so there is no request to paste. Its author adds one when they publish it (`modjolt export arrowhead-size --url <its GitHub address, pinned to a commit>`)._

## What changes

- `packages/excalidraw/actions/actionProperties.tsx`
- `packages/excalidraw/actions/types.ts`
- `packages/excalidraw/components/Actions.tsx`
- `packages/excalidraw/element/bounds.ts`
- `packages/excalidraw/locales/en.json`

## Compatibility and verification

| Field | Value |
|---|---|
| Upstream source | https://github.com/excalidraw/excalidraw.git |
| Base / mod version | v0.18.1 (`a2ec2889babf`) / mod `3f674b9d2c11` |
| Last tested | VERIFIED on v0.18.1 · darwin-arm64 · Node 22.22.1 · 2026-12-12 |
| Behavioral checks | `size-small-large` (fail without the mod, pass with it); guards: `default-unchanged` (must not change) |
| Application regression coverage | `modjolt test` run by the author on 2026-12-12: 11 relevant test files (268 tests) pass, no failures added against untouched v0.18.1 |
| Runtime | `modjolt use --link` gives you a command that runs the last verified copy |
| Permissions and trust | Someone else's code. Nothing of it runs before your own approval. Its checks, dependency install and build then run in the macOS sandbox: your home folder, other projects and drives closed, writes only inside the app copy, no network (the dependency download alone reaches package registries, with no install scripts). The app then runs with your own rights |
| Dependencies | none |

Author-reported evidence; your agent runs every check again on your copy before the mod is used. A passing check proves the behaviour it tests, not that the code is safe or bug-free. This is not a security certification.

## Make it yours

```text
Extend this mod with my idea: <your idea>. Keep arrowhead-size as a pinned parent, verify my new behavior independently and prepare my extension for sharing without publishing it yet.
```

## Update or remove

Ask your agent to update excalidraw/excalidraw or remove this mod. An update carries the mod to the new release and checks it again; if it cannot be made green, your copy stays as it was. `modjolt undo` goes back one step. This covers the app's code only; data the app stored while the mod ran stays.

## Credits and license

- Excalidraw is made by the Excalidraw authors and contributors.
- Upstream: [excalidraw/excalidraw](https://github.com/excalidraw/excalidraw.git), MIT; its notice: [UPSTREAM-LICENSE](UPSTREAM-LICENSE). The code change is a modification of excalidraw/excalidraw and is shared under its licence.
- This mod: ModJolt
- Independent mod, not endorsed by the excalidraw/excalidraw project. Made with ModJolt (this line may be removed; licence notices stay).
