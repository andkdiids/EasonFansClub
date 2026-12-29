import type { SiteAppearanceConfig, SiteHeroSlide } from '@/lib/site-config'
import { sortHeroSlides } from '@/lib/hero-order'

function usableImage(value?: string | null): string | null {
  if (!value) return null
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' || url.username || url.password) return null
    // A video URL is never a valid still image, even if an older slide was misconfigured.
    if (/\.(mp4|mov|m4v|webm|avi|mkv|m3u8)$/i.test(url.pathname)) return null
    return url.toString()
  } catch {
    return null
  }
}

function imageFromAsset(asset: SiteHeroSlide['mobileHeroMedia']) {
  if (!asset) return null
  return asset.mediaType === 'VIDEO'
    ? usableImage(asset.posterUrl) || usableImage(asset.imageUrl)
    : usableImage(asset.mediaUrl) || usableImage(asset.imageUrl)
}

/** Public image-only projection of the existing Web order. No source/raw media or hidden slide metadata. */
export function currentMobileHomeHeroSlides(config: Pick<SiteAppearanceConfig, 'heroSlides'>): { imageUrl: string }[] {
  const seen = new Set<string>()
  return sortHeroSlides(config.heroSlides).flatMap(slide => {
    if (!slide.isVisible) return []
    const imageUrl = imageFromAsset(slide.mobileHeroMedia)
      || imageFromAsset(slide.desktopHeroMedia)
      || (slide.mediaType === 'VIDEO'
        ? usableImage(slide.posterUrl)
        : usableImage(slide.mediaUrl) || usableImage(slide.imageUrl))
    if (!imageUrl || seen.has(imageUrl)) return []
    seen.add(imageUrl)
    return [{ imageUrl }]
  })
}

/** Old mobile clients still read the first usable image. */
export function currentMobileHomeHeroImage(config: Pick<SiteAppearanceConfig, 'heroSlides'>): string | null {
  return currentMobileHomeHeroSlides(config)[0]?.imageUrl ?? null
}