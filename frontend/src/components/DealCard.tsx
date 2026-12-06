import React, { useEffect, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Flame,
  MapPin,
  Sparkles,
  Star,
} from 'lucide-react'
import type { FlashDeal } from '../lib/api'
import { getFoodImage } from '../lib/foodImages'
import { calcCampusDistanceKm, calcFuelCostInr } from '../lib/geo'

export interface DealCardProps {
  deal: FlashDeal
  onReserve?: (dealId: number) => void
  isReserved?: boolean
  isReserving?: boolean
  index?: number
}

function computeDealTimeLeft(dealWindowStart: string, dealWindowEnd: string) {
  const now = Date.now()
  const start = new Date(dealWindowStart).getTime()
  const end = new Date(dealWindowEnd).getTime()
  const total = Math.max(end - start, 60_000)
  const diff = end - now

  if (diff <= 0) {
    return { minutes: 0, seconds: 0, pctRemaining: 0, isExpired: true }
  }

  const totalSeconds = Math.floor(diff / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  const pctRemaining = Math.max(6, Math.min(100, Math.round((diff / total) * 100)))
  return { minutes, seconds, pctRemaining, isExpired: false }
}

export const DealCard: React.FC<DealCardProps> = ({
  deal,
  onReserve,
  isReserved = false,
  isReserving = false,
  index = 0,
}) => {
  const [showAiReasoning, setShowAiReasoning] = useState(false)
  const [timeLeft, setTimeLeft] = useState<{
    minutes: number
    seconds: number
    pctRemaining: number
    isExpired: boolean
  }>(() => computeDealTimeLeft(deal.deal_window_start, deal.deal_window_end))

  useEffect(() => {
    const interval = setInterval(() => {
      const updated = computeDealTimeLeft(deal.deal_window_start, deal.deal_window_end)
      setTimeLeft(updated)
      if (updated.isExpired) {
        clearInterval(interval)
      }
    }, 1000)

    return () => clearInterval(interval)
  }, [deal.deal_window_start, deal.deal_window_end])

  const basePrice = deal.item?.base_price ?? 100
  const discountPct = deal.discount_pct
  const discountedPrice = Math.round(basePrice * (1 - discountPct / 100))
  const grossSavings = basePrice - discountedPrice
  const distanceKm = calcCampusDistanceKm(deal.restaurant?.lat, deal.restaurant?.lng)
  const estimatedFuelCost = calcFuelCostInr(distanceKm)
  const netSavings = Math.max(0, grossSavings - estimatedFuelCost)
  const isUrgent = !timeLeft.isExpired && timeLeft.minutes < 10
  const isVeg = deal.item?.is_vegetarian ?? false
  const portionsLeft = deal.portions_remaining ?? deal.portions_total ?? 6
  const isSoldOut = portionsLeft <= 0

  const imageUrl = getFoodImage(deal.item?.name ?? '', deal.item?.category ?? '')
  const staggerMs = Math.min(index * 60, 360)

  return (
    <article
      style={{ animationDelay: `${staggerMs}ms` }}
      className="animate-card-enter group flex flex-col justify-between overflow-hidden rounded-2xl border border-[#1E3A8A] bg-white p-2 shadow-[3px_3px_0px_#1E3A8A] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-1"
    >
      <div>
        {/* Hero food photo — nested radius: 16px outer - 8px padding = 8px (rounded-lg) */}
        <div className="relative aspect-[16/10] w-full overflow-hidden rounded-lg bg-[#E2EDE9]">
          <img
            src={imageUrl}
            alt={deal.item?.name ?? 'Surplus meal'}
            className="h-full w-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-105"
            loading="lazy"
          />

          {/* Discount badge — top-left */}
          <div className="absolute left-3 top-3 flex items-center gap-1 rounded-lg border border-[#1E3A8A] bg-[#E23744] px-3 py-1">
            <Flame className="h-3.5 w-3.5 text-white" />
            <span className="caption-3 text-white">{discountPct}% OFF</span>
          </div>

          {/* Countdown badge — top-right */}
          <div
            className={`absolute right-3 top-3 flex items-center gap-1.5 rounded-lg border border-white/20 px-3 py-1 ${
              timeLeft.isExpired
                ? 'bg-slate-900 text-slate-300'
                : isUrgent
                ? 'bg-red-600 text-white'
                : 'bg-slate-950/90 text-white'
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            <span className="caption-3 tabular-nums">
              {timeLeft.isExpired
                ? 'Expired'
                : `${String(timeLeft.minutes).padStart(2, '0')}:${String(timeLeft.seconds).padStart(2, '0')}`}
            </span>
          </div>

          {/* Veg / Non Veg indicator — bottom-left */}
          <div className="absolute bottom-3 left-3 flex items-center gap-1.5 rounded-md border border-[#1E3A8A] bg-white px-2 py-1">
            <span
              className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-sm border ${
                isVeg ? 'border-emerald-600' : 'border-red-600'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isVeg ? 'bg-emerald-600' : 'bg-red-600'
                }`}
              />
            </span>
            <span className="caption-4 text-slate-800">{isVeg ? 'Veg' : 'Non Veg'}</span>
          </div>

          {/* Distance badge — bottom-right */}
          <div className="absolute bottom-3 right-3 flex items-center gap-1 rounded-md bg-slate-950/90 px-2 py-1 text-white">
            <MapPin className="h-3.5 w-3.5" />
            <span className="caption-4">{distanceKm} km</span>
          </div>
        </div>

        {/* Content */}
        <div className="px-2 pt-3 pb-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <h3 className="title-2 truncate text-slate-900">
                {deal.item?.name ?? 'Surplus Package'}
              </h3>
              <p className="caption-1 mt-1 truncate text-slate-600">
                {deal.restaurant?.name ?? 'Partner Outlet'} · {deal.item?.category ?? 'Meal'}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1 rounded-lg border border-emerald-700 bg-emerald-50 px-2 py-1 text-emerald-800">
              <Star className="h-3.5 w-3.5 fill-emerald-700 text-emerald-700" />
              <span className="caption-3">4.2</span>
            </div>
          </div>

          {/* Pickup window meter */}
          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between caption-5 text-slate-500">
              <span>{isUrgent ? 'Closing soon' : `${portionsLeft} portions left`}</span>
              <span className="tabular-nums">{timeLeft.pctRemaining}% left</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2EDE9]">
              <div
                style={{ transform: `scaleX(${timeLeft.pctRemaining / 100})` }}
                className={`h-full w-full origin-left rounded-full transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isUrgent ? 'bg-[#E23744]' : 'bg-[#FC8019]'
                }`}
              />
            </div>
          </div>

          <hr className="my-3 border-slate-200" />

          {/* Price + CTA */}
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="flex items-baseline gap-2">
                <span className="heading-5 text-[#1E3A8A]">₹{discountedPrice}</span>
                <span className="body-6 text-slate-400 line-through">₹{basePrice}</span>
              </div>
              <p className="caption-4 mt-0.5 text-emerald-700">
                Net save ₹{netSavings} after ₹{estimatedFuelCost} fuel
              </p>
            </div>

            {isReserved ? (
              <span className="animate-pop-in inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-700 bg-emerald-50 px-3 py-2 text-emerald-800 button-sm">
                <CheckCircle2 className="h-4 w-4" />
                Reserved
              </span>
            ) : timeLeft.isExpired || isSoldOut ? (
              <span className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-300 bg-slate-100 px-3 py-2 text-slate-500 button-sm">
                {isSoldOut ? 'Sold Out' : 'Ended'}
              </span>
            ) : (
              <button
                type="button"
                disabled={isReserving}
                onClick={() => onReserve?.(deal.id)}
                className="min-h-[44px] rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-4 py-2 text-white button-sm shadow-[2px_2px_0px_#1E3A8A] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[#E67312] active:translate-y-0.5 active:shadow-[1px_1px_0px_#1E3A8A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isReserving ? 'Reserving...' : 'Reserve Hold'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Expandable AI Pricing Insight */}
      {deal.gemini_reasoning_snippet && (
        <div className="px-2 pb-2 pt-1">
          <hr className="mb-2 border-slate-100" />
          <button
            type="button"
            onClick={() => setShowAiReasoning(!showAiReasoning)}
            className="flex w-full items-center justify-between py-1 caption-4 text-slate-500 transition-colors duration-300 hover:text-[#1E3A8A] focus-visible:outline-2 focus-visible:outline-[#1E3A8A]"
          >
            <span className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-[#FC8019]" />
              AI Pricing Rationale
            </span>
            {showAiReasoning ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>

          {showAiReasoning && (
            <div className="animate-reveal-down mt-2 rounded-lg border border-[#1E3A8A]/20 bg-[#F4FAF8] p-3">
              <p className="body-6 text-slate-700">
                &ldquo;{deal.gemini_reasoning_snippet}&rdquo;
              </p>
              <div className="mt-2 flex items-center justify-between caption-4 text-slate-500">
                <span>Gemini Flash 1.5</span>
                <span>Clearance confidence 88%</span>
              </div>
            </div>
          )}
        </div>
      )}
    </article>
  )
}
