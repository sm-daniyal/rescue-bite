import React from 'react'

interface BrandMarkProps {
  className?: string
  tileClassName?: string
}

/**
 * Custom Geometric Diamond-Bite SVG mark for RescueBite, styled for the
 * Oddit-inspired pale-mint (#F4FAF8), cobalt (#1E3A8A), and food-orange (#FC8019) system.
 */
export const BrandMark: React.FC<BrandMarkProps> = ({
  className = 'h-6 w-6',
  tileClassName = 'h-10 w-10 rounded-xl border border-[#1E3A8A] bg-[#FC8019] shadow-[2px_2px_0px_#1E3A8A]',
}) => {
  return (
    <div className={`inline-flex shrink-0 items-center justify-center ${tileClassName}`}>
      <svg
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <path d="M16 3L20 7L16 11L12 7L16 3Z" fill="#FFFFFF" />
        <path d="M10 9L14 13L10 17L6 13L10 9Z" fill="#DBEAFE" />
        {/* Bite notch diamond */}
        <path
          d="M22 9L25.5 12.5C24.1 12.7 23.2 13.7 23 15.1L22 17L18 13L22 9Z"
          fill="#1E3A8A"
        />
        <path d="M16 15L20 19L16 23L12 19L16 15Z" fill="#FFFFFF" />
        <path d="M10 21L14 25L10 29L6 25L10 21Z" fill="#FFFFFF" />
        <path d="M22 21L26 25L22 29L18 25L22 21Z" fill="#DBEAFE" />
      </svg>
    </div>
  )
}

interface BrandLogoProps {
  subtitle?: string
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ subtitle }) => {
  return (
    <div className="flex items-center gap-3">
      <BrandMark />
      <div>
        <div className="title-2 font-bold tracking-tight text-[#1E3A8A]">
          Rescue<span className="text-[#FC8019]">Bite</span>
        </div>
        {subtitle && <div className="caption-4 text-slate-600">{subtitle}</div>}
      </div>
    </div>
  )
}
