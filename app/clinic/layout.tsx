import type { Metadata } from 'next'
import './clinic-studio.css'

export const metadata: Metadata = {
  title: '阿士匹灵门诊部 | 私家E院',
  robots: { index: false, follow: false },
}

export default function ClinicLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <div className="clinic-studio">{children}</div>
}
