import { formatVisualProfilePrompt, normalizeProjectVisualProfile, semanticPalette } from '../../../packages/api/src/semantic-palettes.mjs'
import { getPublicationPalette, publicationOptions, figureStyleForRequest, resolveFigureStyle } from '../../../packages/figure-taxonomy/src/index.js'

type Input = Record<string, any>
export function materialOptions(body: Input) {
  const original = body.figureData?.options
  const options = publicationOptions(
    original,
    body.requestedPlotType || body.figureTypeId,
    (message) => {
      throw Object.assign(Error(message), { businessCode: 'FIGURE_INPUT_INVALID', requestState: 'not_sent' })
    }
  )
  const style = figureStyleForRequest(body)
  if (style.widthMm !== undefined || style.palette || style.stylePreset === 'grayscale') {
    const selected = publicationOptions({
      ...(style.widthMm !== undefined ? {widthMm:style.widthMm} : {}),
      ...(style.palette ? {palette:style.palette} : {})
    }, body.figureTypeId)
    Object.assign(options, selected)
    if (style.stylePreset === 'grayscale') options.colors = resolveFigureStyle(style).colors
  }
  if (body.projectVisualProfile !== undefined) {
    options.colors = resolveFigureStyle(style, body.projectVisualProfile).colors
  }
  return options
}

export function plotPublicationInstructions(body: Input) {
  const options = materialOptions(body)
  const lines = [
    'Target output: ' +
      (body.outputFormat === 'svg'
        ? 'editable vector SVG; keep text editable and avoid raster images.'
        : 'PNG.'),
    'A server-controlled Matplotlib theme sets 9 pt text, 1.2 pt lines, 0.8 pt axes and hides top/right spines. Preserve it. Do not reset the style, save files or call show().',
    'Original publication options (override examples and generated plans): ' + JSON.stringify(options)
  ]
  if (body.projectVisualProfile !== undefined) {
    lines.push('Project visual lock: ' + JSON.stringify(formatVisualProfilePrompt(body.projectVisualProfile, body.projectFontFamily)),
      'Use exact labels and _tuyan_entity_color(label) for bound series. Use _tuyan_cmap(role) for sequential, diverging or periodic data, with _tuyan_zero_norm() for signed data. Soft fills use TUYAN_SEMANTIC_PALETTE["soft_fill"].')
  }
  if (options.colors)
    lines.push(
      'Use the supplied palette in order. Leave default series colors intact or select from TUYAN_COLORS. Never invent a new color mapping.'
    )
  if (options.orientation)
    lines.push(
      options.orientation === 'horizontal'
        ? 'Use ax.barh(categories, values) for horizontal bars.'
        : 'Use ax.bar(categories, values) for vertical bars.'
    )
  if (options.showGrid !== undefined)
    lines.push(options.showGrid ? 'Keep grid lines behind the data.' : 'Do not draw grid lines.')
  if (options.showValues !== undefined)
    lines.push(
      options.showValues
        ? 'The server adds numeric labels to bar containers. Label other quantitative marks with actual source values, preserving units. Do not duplicate bar labels.'
        : 'Omit numeric labels on individual marks; retain axis ticks and units.'
    )
  return '\n' + lines.join('\n')
}

// Only strings/arrays of strings are embedded. JSON string escaping also
// quotes Python literals, including quotes and backslashes in entity labels.
function semanticPreamble(input: unknown) {
  const {palettes, entityBindings = []} = normalizeProjectVisualProfile(input)
  const series = Object.fromEntries(Object.entries(palettes).map(([role, id]) =>
    [role === 'softFill' ? 'soft_fill' : role, semanticPalette(id)!.colors]))
  const diverging_midpoint = palettes.diverging && semanticPalette(palettes.diverging)!.midpointHex
  const entities = Object.fromEntries(entityBindings.map(({label, color, lineStyle = 'solid', marker = 'none'}) =>
    [label, {color, lineStyle, marker}]))
  return [
    'from matplotlib.colors import LinearSegmentedColormap as _TuyanCmap, TwoSlopeNorm as _TuyanNorm',
    'from matplotlib.lines import Line2D as _TuyanLine',
    'from matplotlib.collections import PathCollection as _TuyanPoints',
    'TUYAN_SEMANTIC_PALETTE = ' + JSON.stringify({...series, diverging_midpoint}),
    'TUYAN_ENTITY_COLORS = ' + JSON.stringify(entities),
    'def _tuyan_cmap(role):',
    '    return _TuyanCmap.from_list(role, TUYAN_SEMANTIC_PALETTE[role], N=257)',
    'def _tuyan_zero_norm():',
    '    return _TuyanNorm(vcenter=0)',
    'def _tuyan_entity_color(label):',
    '    return TUYAN_ENTITY_COLORS.get(label, {}).get("color")',
    'def _tuyan_bind(artist, label):',
    '    row = TUYAN_ENTITY_COLORS.get(label)',
    '    if not row: return',
    '    if isinstance(artist, _TuyanLine):',
    '        artist.set_color(row["color"])',
    '        artist.set_linestyle(row["lineStyle"])',
    '        artist.set_marker({"circle":"o","square":"s","triangle":"^","diamond":"D","none":"None"}[row["marker"]])',
    '    elif isinstance(artist, _TuyanPatch):',
    '        if artist.get_facecolor()[3]: artist.set_facecolor(row["color"])',
    '    elif isinstance(artist, _TuyanPoints) and artist.get_array() is None:',
    '        artist.set_color(row["color"])'
  ]
}

export function materialPlotProgram(body: Input, source: string) {
  const options = materialOptions(body)
  if (!source.trim()) return source
  const colors = options.colors || getPublicationPalette('tuyan')!.colors
  const grid = options.showGrid ? 'True' : 'False'
  const locked = body.projectVisualProfile !== undefined
  const before = [
    '# Tuyan publication theme',
    'import matplotlib.pyplot as _tuyan_plt',
    'from matplotlib.container import BarContainer as _TuyanBars',
    'TUYAN_COLORS = ' + JSON.stringify(colors),
    "_tuyan_plt.rcParams.update({'axes.prop_cycle':_tuyan_plt.cycler(color=TUYAN_COLORS),",
    "    'axes.spines.right':False,'axes.spines.top':False,'axes.linewidth':0.8,",
    "    'font.size':9,'lines.linewidth':1.2,'axes.axisbelow':True,'axes.grid':" + grid + ',',
    "    'grid.linewidth':0.5,'grid.alpha':0.35,'svg.fonttype':'none'})",
    ...(locked ? semanticPreamble(body.projectVisualProfile) : []),
    '# Plot source'
  ]
  const after = [
    '# Apply selected publication options to the generated scene',
    ...(options.colors
      ? [
          'from matplotlib.patches import Patch as _TuyanPatch',
          'from matplotlib.colors import to_rgb as _tuyan_rgb',
          '_tuyan_color_map = {}'
        ]
      : []),
    'if _tuyan_plt.get_fignums():',
    '    for _ax in _tuyan_plt.gcf().axes:',
    "        for _side in ('top','right'):",
    '            if _side in _ax.spines: _ax.spines[_side].set_visible(False)',
    '        _ax.set_axisbelow(True)'
  ]
  if (locked) after.push(
    '        for _artist in list(_ax.lines) + list(_ax.collections):',
    '            _tuyan_bind(_artist, _artist.get_label())'
  )
  if (options.showGrid !== undefined) after.push('        _ax.grid(' + grid + ')')
  if (options.orientation || options.showValues || options.colors) {
    after.push('        for _bars in (c for c in _ax.containers if isinstance(c, _TuyanBars)):')
    if (options.orientation) {
      const direction = options.orientation === 'horizontal' ? 'horizontal' : 'vertical'
      after.push(
        "            if _bars.orientation != '" +
          direction +
          "': raise ValueError('Publication orientation requires " +
          (direction === 'horizontal' ? 'ax.barh' : 'ax.bar') +
          "')"
      )
    }
    // A single BarContainer can have one color per category. Preserve these
    // distinctions and update legend copies, including figure-wide legends.
    if (options.colors)
      after.push(
        '            for _bar in _bars:',
        '                _rgb, _alpha = _bar.get_facecolor()[:3], _bar.get_facecolor()[3]',
        '                if _alpha == 0: continue',
        ...(locked ? [
          '                _bound = _tuyan_entity_color(_bars.get_label()) or _tuyan_entity_color(_bar.get_label())',
          '                if _bound:',
          '                    _bar.set_facecolor((*_tuyan_rgb(_bound), _alpha))',
          '                    continue',
          '                if any(_rgb == _tuyan_rgb(row["color"]) for row in TUYAN_ENTITY_COLORS.values()): continue'
        ] : []),
        '                if _rgb not in _tuyan_color_map: _tuyan_color_map[_rgb] = _tuyan_rgb(TUYAN_COLORS[len(_tuyan_color_map) % len(TUYAN_COLORS)])',
        '                _bar.set_facecolor((*_tuyan_color_map[_rgb], _alpha))'
      )
    if (options.showValues) after.push("            _ax.bar_label(_bars, fmt='%.4g', padding=2)")
  }
  if (options.colors)
    after.push(
      '    _fig = _tuyan_plt.gcf()',
      '    for _legend in _fig.legends + [_ax.get_legend() for _ax in _fig.axes if _ax.get_legend()]:',
      '        for _handle in _legend.legend_handles:',
      '            if isinstance(_handle, _TuyanPatch) and _handle.get_facecolor()[:3] in _tuyan_color_map:',
      '                _handle.set_facecolor((*_tuyan_color_map[_handle.get_facecolor()[:3]], _handle.get_facecolor()[3]))'
    )
  if (locked) after.push(
    '        for _handle, _text in zip(_legend.legend_handles, _legend.get_texts()):',
    '            _tuyan_bind(_handle, _text.get_text())'
  )
  return [...before, source, ...after].join('\n')
}
