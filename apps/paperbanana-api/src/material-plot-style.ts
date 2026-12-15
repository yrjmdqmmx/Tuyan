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

// Only validated booleans, fixed instructions and trusted palette values enter
// Python. Never interpolate user titles, file contents or arbitrary CSS.
export function materialPlotProgram(body: Input, source: string) {
  const options = materialOptions(body)
  if (!source.trim()) return source
  const colors = options.colors || getPublicationPalette('tuyan')!.colors
  const grid = options.showGrid ? 'True' : 'False'
  const before = [
    '# Tuyan publication theme',
    'import matplotlib.pyplot as _tuyan_plt',
    'from matplotlib.container import BarContainer as _TuyanBars',
    'TUYAN_COLORS = ' + JSON.stringify(colors),
    "_tuyan_plt.rcParams.update({'axes.prop_cycle':_tuyan_plt.cycler(color=TUYAN_COLORS),",
    "    'axes.spines.right':False,'axes.spines.top':False,'axes.linewidth':0.8,",
    "    'font.size':9,'lines.linewidth':1.2,'axes.axisbelow':True,'axes.grid':" + grid + ',',
    "    'grid.linewidth':0.5,'grid.alpha':0.35,'svg.fonttype':'none'})",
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
  return [...before, source, ...after].join('\n')
}
