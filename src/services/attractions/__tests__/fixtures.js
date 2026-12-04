// Elementos Overpass de exemplo (fixture de teste; nunca usados em produção). Coordenadas próximas a Paraty/RJ.
export const CENTER = { lat: -23.2178, lon: -44.7131 };
const tags = (extra) => ({ ...extra });
export const el = (type, id, t, pos = { lat: -23.2178, lon: -44.7131 }) => ({ type, id, ...(type === 'node' ? pos : { center: pos }), timestamp: '2026-10-01T10:00:00Z', tags: tags(t) });
export const MUSEUM = el('node', 1, { tourism: 'museum', name: 'Casa da Cultura', 'addr:city': 'Paraty', 'addr:state': 'RJ', website: 'https://casadaculturaparaty.org.br/', opening_hours: 'Mo-Su 09:00-18:00', wikidata: 'Q10284179', fee: 'yes' });
export const VIEWPOINT = el('node', 2, { tourism: 'viewpoint', name: 'Mirante do Morro' }, { lat: -23.2100, lon: -44.7000 });
export const ATTRACTION = el('way', 3, { tourism: 'attraction', name: 'Centro Histórico', fee: 'no' }, { lat: -23.2190, lon: -44.7140 });
export const PARK = el('relation', 4, { leisure: 'park', name: 'Parque da Cidade' }, { lat: -23.2300, lon: -44.7200 });
export const BEACH = el('way', 5, { natural: 'beach', name: 'Praia do Jabaquara' }, { lat: -23.2400, lon: -44.7500 });
export const ALL = [MUSEUM, VIEWPOINT, ATTRACTION, PARK, BEACH];
