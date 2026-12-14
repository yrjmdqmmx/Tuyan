// A small static subset of the editor's original 24 x 24 geometric symbols.
// No runtime DOM, network fetch, user-supplied geometry or embedded fonts.
const F = 'fill="currentColor" stroke="none"'
export const SCIENTIFIC_ICON_PATHS = Object.freeze({
  cell:
    '<ellipse cx="12" cy="12" rx="9.5" ry="8"/><circle cx="13" cy="11" r="3.2"/><circle cx="13" cy="11" r="1" ' +
    F +
    '/><circle cx="7" cy="14.5" r=".9" ' +
    F +
    '/><circle cx="17.5" cy="15.5" r=".7" ' +
    F +
    '/><path d="M6 9.5c1-.8 2-.8 3 0"/>',
  membrane:
    '<path d="M2 8.5h20M2 15.5h20"/>' +
    [3, 7, 11, 15, 19]
      .map(
        (x) =>
          `<circle cx="${x + 1}" cy="7" r="1.4" ${F}/><circle cx="${x + 1}" cy="17" r="1.4" ${F}/><path d="M${x + 0.6} 8.5v3M${x + 1.4} 8.5v3M${x + 0.6} 12.5v3M${x + 1.4} 12.5v3"/>`
      )
      .join(''),
  dna: '<path d="M7 2c0 5 10 5 10 10S7 17 7 22"/><path d="M17 2c0 5-10 5-10 10s10 5 10 10"/><path d="M8.5 5h7M10 8h4M10 16h4M8.5 19h7"/>',
  mitochondria:
    '<ellipse cx="12" cy="12" rx="10" ry="6.5"/><path d="M4.5 12c1.2-3 2.2-3 3 0s1.8 3 3 0 1.8-3 3 0 1.8 3 3 0 1.8-3 3 0"/>',
  antibody:
    '<path d="M12 22v-9M12 13 6 7M12 13l6-6M9 16l-6-6M15 16l6-6"/><path d="M6 7 4.5 5.5M18 7l1.5-1.5M3 10 1.8 8.8M21 10l1.2-1.2"/>',
  protein:
    '<path d="M3 18c2 0 2-4 4-4s2 4 4 4 2-8 4-8 2 3 1 5-4 1-3-2 3-6 6-6"/><circle cx="3" cy="18" r="1.3" ' +
    F +
    '/><circle cx="20" cy="5" r="1.3" ' +
    F +
    '/>',
  benzene: '<path d="M12 2.5 20.2 7.25v9.5L12 21.5l-8.2-4.75v-9.5z"/><circle cx="12" cy="12" r="5"/>',
  flask: '<path d="M10 2h4M10.5 2v6.2a7 7 0 1 0 3 0V2"/><path d="M6 15h12"/>',
  beaker: '<path d="M4 3h16M5 3v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V3"/><path d="M5 12h14M15 7h4M15 16h4"/>',
  'neural-network':
    '<circle cx="4" cy="7" r="1.8"/><circle cx="4" cy="17" r="1.8"/><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/><circle cx="20" cy="12" r="1.8"/><path d="M5.7 7.4 10.3 5M5.7 7.8 10.3 11.3M5.6 8.2 10.5 18M5.6 15.8 10.5 6M5.7 16.2 10.3 12.7M5.7 16.6 10.3 19M13.7 5.6 18.4 11M13.8 12h4.4M13.7 18.4 18.4 13"/>',
  transformer:
    '<rect x="5" y="2" width="14" height="20" rx="2"/><rect x="8" y="5" width="8" height="4" rx="1"/><rect x="8" y="14" width="8" height="4" rx="1"/><path d="M12 9v5M12 18v4M12 0v5"/><path d="M5 11.5h-2v6h5"/>',
  database:
    '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  tensor:
    '<path d="M3 7l9-4 9 4-9 4zM3 7v10l9 4V11M21 7v10l-9 4"/><path d="M7.5 5v10l9 4M16.5 5v10l-9 4M3 12l9 4 9-4"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="1.5"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M12 2v4M15 2v4M9 18v4M12 18v4M15 18v4M2 9h4M2 12h4M2 15h4M18 9h4M18 12h4M18 15h4"/>',
  server:
    '<rect x="3" y="3" width="18" height="7" rx="1.5"/><rect x="3" y="14" width="18" height="7" rx="1.5"/><circle cx="7" cy="6.5" r="1" ' +
    F +
    '/><circle cx="7" cy="17.5" r="1" ' +
    F +
    '/><path d="M11 6.5h6M11 17.5h6"/>',
  microscope:
    '<path d="M8.5 2.5l3 1.6-3.6 6.8-3-1.6z"/><path d="M6.4 10.4 5.2 12.6"/><path d="M3.5 15h8"/><path d="M11.2 6.2a7.5 7.5 0 0 1 2.3 13.3H8"/><path d="M5 21.5h14"/><path d="M8 19.5v2"/>'
})
export const SCIENTIFIC_ICON_IDS = Object.freeze(Object.keys(SCIENTIFIC_ICON_PATHS))
