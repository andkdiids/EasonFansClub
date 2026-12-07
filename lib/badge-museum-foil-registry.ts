// Only individually reviewed stencils enter this registry. Match exact immutable image URLs,
// not titles, permission flags, badge codes, or URLs belonging to replacement artwork.
const masks = new Map<string, string>([
  ['https://media.ecfc.fans/media/badges/cmrdg98zx0000tqzczojza8iy/21b8b448-35ab-4b7e-a354-d19e6916be67.png', '/badge-foil/shun-mask.png'],
  ['https://media.ecfc.fans/media/badges/cmrdg98zx0000tqzczojza8iy/ff13f520-7649-4e9b-9b21-98eab160bd9f.png', '/badge-foil/best-friend-mask.png'],
  ['https://media.ecfc.fans/media/badges/cmrfb2f7n0000l404e3b26zkp/e26b7753-30fd-48ab-b8b3-ddaa3a6a43d3.png', '/badge-foil/aspirin-mask.png'],
  ['https://media.ecfc.fans/media/badges/cmrdg98zx0000tqzczojza8iy/726357e5-9758-4ba2-856e-507076123e6b.png', '/badge-foil/credit-card-mask.png'],
])

export function getMuseumFoilMask(source: string): string | undefined {
  try {
    const artwork = new URL(source, 'https://ecfc.fans')
    artwork.hash = ''
    return masks.get(artwork.href)
  } catch { return undefined }
}