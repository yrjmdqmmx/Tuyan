# Editable slides and caption review

## PowerPoint

Use an available local PowerPoint writer such as pptxgenjs or python-pptx. The Skill provides authoring guidance. The caption helper does not generate slides.

1. Set the slide size from the final figure dimensions. Resolve SVG viewBox, group transforms and inherited styles in drawing order.
2. Map rectangles, ellipses, arrows and lines to native shapes. Convert curves to editable custom paths and labels to editable text runs. Preserve Greek letters, subscripts, superscripts, CJK fonts and stroke widths.
3. Keep original raster evidence at its source resolution. For an unsupported filter or mask, rasterize just the affected subtree at 300 DPI at output size, retaining its position and stacking order. Keep surrounding text and geometry editable. Report any other unsupported feature.
4. Reopen the PPTX. Select a label and a shape, compare the rendered slide with the source and check clipping, legends, panel order, numbers and units. Record any raster exceptions and unverified fonts.

## Figure, caption and manuscript

From the paper workspace, use Node.js 24+ and substitute the installed Skill directory for `<skill-root>`.

```bash
node <skill-root>/scripts/check-caption-consistency.mjs --svg figure.svg --journal nature --draft
node <skill-root>/scripts/check-caption-consistency.mjs --svg figure.svg --caption-zh zh.txt --caption-en en.txt --manuscript excerpt.txt --journal nature --strict --out review/caption-check.json
```

Pass caption text directly or use UTF-8 files. Limit the manuscript excerpt to the same figure. With no supplied captions, `--draft` checks the generated drafts. If you supply a caption, the check uses the submitted text and keeps any draft separate. Complete missing information with the authors. Sample size, p-values, error bars, statistical tests and units require evidence.

The helper reads SVG text and nested text spans locally. It does not render CSS, perform OCR, follow links or infer labels from outlined paths. Inspect the rendered figure for hidden, clipped or converted text. The JSON includes input SHA-256 hashes, extracted evidence, findings and optional drafts. Choose a new output path for each revision. With `--strict`, a failed check exits nonzero after writing the report. Warnings still require review. A pass covers only the checks performed.

Keep all inputs, drafts and reports local. Never send them to MCP or use them as a substitute for a scientific or journal review.
