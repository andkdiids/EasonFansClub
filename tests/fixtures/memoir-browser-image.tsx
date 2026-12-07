import type { ComponentPropsWithoutRef } from 'react'

// Browser fixtures use the existing original asset without Next's server optimizer.
export default function FixtureImage({ unoptimized, ...props }: ComponentPropsWithoutRef<'img'> & { unoptimized?: boolean }) {
  void unoptimized
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  return <img {...props} />
}
