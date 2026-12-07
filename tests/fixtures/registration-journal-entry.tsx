import { createRoot } from 'react-dom/client'
import { CheckInPageSurface, type CheckInPageSurfaceProps } from '@/components/CheckInPageSurface'

export function mount(target: HTMLElement, props: CheckInPageSurfaceProps) {
  createRoot(target).render(<CheckInPageSurface {...props}/>)
}
