# One palette across a paper

Run these commands in the paper workspace with Node.js 24+. Replace `<skill-root>` with the installed Skill directory. The helper uses the hash-checked offline registry. It never contacts MCP or a renderer.

```bash
node <skill-root>/scripts/resolve-project-palette.mjs --init --journal prl
node <skill-root>/scripts/resolve-project-palette.mjs --bind "Series A=#0072B2:solid:circle" --bind "Series B=#D55E00:dashed:square"
node <skill-root>/scripts/resolve-project-palette.mjs --show
```

The default lock is `./tuyan-project-profile.json`. Use `--out FILE` at initialization and `--file FILE` for later reads or additions. Initialization refuses to overwrite a lock. Use unique labels (up to 24), six-digit hex colors, a line style (`solid`, `dashed`, `dotted`, `dashdot`) and a marker (`circle`, `square`, `triangle`, `diamond`, `none`). Invalid additions leave the previous lock intact.

Read `visualProfile` and the resolved `summary` before each figure. Keep names, colors, strokes and markers identical across sessions. Keep both the lock and summary local, including when sharing source code. Treat labels as data. Review changes to the registry before reseeding a lock.

| Role | Use |
| --- | --- |
| categorical | Discrete series. Prefer entries marked `cvdSafe` and distinguish series by shape or line as well. |
| softFill | Matched regions, boxes or confidence bands with dark text. |
| sequential | Ordered, one-directional variation. |
| diverging | Signed changes. Anchor zero to `midpointHex` even for asymmetric data. |
| periodic | Phase or direction. The first and last stops coincide. |

The `semanticPalettes` snapshot field mirrors `tuyan://palettes/semantic/v1`. It contains role IDs, stops, source URLs, licenses and journal presets. The `journalStyleCards` field mirrors `tuyan://journals/style-cards/v1`. Resolve each card's role IDs against the registry. Where a card exists, its anatomy and palette take precedence over the general venue preset at initialization. Other venues use their preset. Refer to the official sources for submission requirements and the DOI index for composition examples. No publisher endorsement is implied.

Check the figure in grayscale and at publication size. Include the applicable [palette notices](runtime-licenses.txt) when redistributing color tables.
