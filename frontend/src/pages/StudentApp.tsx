/**
 * StudentApp — the consumer-facing page at route "/".
 *
 * Design: Oddit-inspired pale-mint canvas (#F4FAF8) with crisp #1E3A8A borders,
 * hard offset shadows, floating pill navigation, Manrope typography, and
 * food-first DealCard components.
 *
 * Zero emojis. Zero external brand mentions. Zero merchant controls.
 */
import React, { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Leaf,
  CheckCircle2,
  Clock,
  ShieldCheck,
  UtensilsCrossed,
  XCircle,
  Search,
  LayoutGrid,
  CalendarClock,
  Receipt,
  BarChart3,
  RefreshCw,
  Bell,
  TrendingDown,
  X,
  ArrowDown,
  ArrowUpDown,
  Star,
} from 'lucide-react'
import { useDeals } from '../hooks/useDeals'
import { useSSE } from '../hooks/useSSE'
import { api, type Reservation } from '../lib/api'
import { API_BASE } from '../lib/constants'
import { DealCard } from '../components/DealCard'
import { BreakBellToast } from '../components/BreakBellToast'
import { TaglineReveal } from '../components/TaglineReveal'
import { BrandLogo } from '../components/BrandLogo'

// ─── Types ───────────────────────────────────────────────────────────────────
type TabId = 'deals' | 'schedule' | 'holds' | 'impact'

const TABS: { id: TabId; label: string; Icon: React.ElementType }[] = [
  { id: 'deals',    label: 'Deals',    Icon: LayoutGrid    },
  { id: 'schedule', label: 'Schedule', Icon: CalendarClock },
  { id: 'holds',    label: 'My Holds', Icon: Receipt       },
  { id: 'impact',   label: 'Impact',   Icon: BarChart3     },
]

const CATEGORIES = ['All', 'Meals', 'Biryani', 'Snacks', 'Breakfast', 'Combos']

const PARTNER_LOGOS = [
  'Biryani Paradise',
  'Hotel Samrat Ashok',
  'Meenakshi Bhavan',
  'Malnad Kitchen',
  'Hotel Jewel Rock',
  'Sri Venkateshwara',
]

const BREAK_SLOTS = [
  {
    id:        0,
    label:     'Morning Tiffin',
    time:      '10:30 to 10:45',
    status:    'Completed',
    avg:       '42% avg',
  },
  {
    id:        1,
    label:     'Lunch Break',
    time:      '13:00 to 14:00',
    status:    'Active Now',
    isCurrent: true,
    avg:       '51% avg',
  },
  {
    id:        2,
    label:     'Evening Snacks',
    time:      '16:30 to 16:45',
    status:    'Scheduled',
    avg:       '38% avg',
  },
]

// ─── Skeleton Loader ──────────────────────────────────────────────────────────
function DealCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-2xl border border-[#1E3A8A]/20 bg-white p-2">
      <div className="skeleton aspect-[16/10] w-full rounded-lg" />
      <div className="space-y-3 px-2 pb-3 pt-4">
        <div className="skeleton h-5 w-3/4" />
        <div className="skeleton h-4 w-1/2" />
        <div className="flex items-center justify-between pt-2">
          <div className="skeleton h-7 w-24" />
          <div className="skeleton h-11 w-32 rounded-xl" />
        </div>
      </div>
    </div>
  )
}

// ─── Desktop Floating Pill Navigation ─────────────────────────────────────────
function DesktopNav({
  activeTab,
  onSelectTab,
  holdsCount,
  connectionStatus,
  search,
  onSearch,
}: {
  activeTab: TabId
  onSelectTab: (t: TabId) => void
  holdsCount: number
  connectionStatus: 'live' | 'reconnecting' | 'disconnected'
  search: string
  onSearch: (q: string) => void
}) {
  const [searchOpen, setSearchOpen] = useState(false)

  return (
    <header className="hidden md:block sticky top-0 z-30 border-b border-[#1E3A8A]/20 bg-[#F4FAF8]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-4">
        <BrandLogo subtitle="JNNCE, Shivamogga" />

        {/* Oddit-style Center Pill Nav */}
        <nav
          aria-label="Primary navigation"
          className="flex items-center gap-1 rounded-full border border-[#1E3A8A] bg-white px-2 py-1 shadow-[2px_2px_0px_#1E3A8A]"
        >
          {TABS.map(({ id, label, Icon }) => {
            const active = activeTab === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectTab(id)}
                className={`flex items-center gap-2 rounded-full px-4 py-2 button-sm transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-2 focus-visible:outline-[#1E3A8A] ${
                  active
                    ? 'bg-[#1E3A8A] text-white'
                    : 'text-[#1E3A8A] hover:bg-[#F4FAF8]'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{label}</span>
                {id === 'holds' && holdsCount > 0 && (
                  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#FC8019] px-1.5 caption-3 text-white">
                    {holdsCount}
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        {/* Right Controls */}
        <div className="flex items-center gap-3">
          {searchOpen ? (
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                autoFocus
                value={search}
                onChange={e => onSearch(e.target.value)}
                placeholder="Search meals or kitchens..."
                className="w-56 rounded-xl border border-[#1E3A8A] bg-white py-2 pl-9 pr-8 body-6 text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/20"
              />
              <button
                type="button"
                onClick={() => {
                  onSearch('')
                  setSearchOpen(false)
                }}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search meals"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#1E3A8A] bg-white text-[#1E3A8A] transition-colors duration-300 hover:bg-[#DBEAFE]/50"
            >
              <Search className="h-4 w-4" />
            </button>
          )}

          <div className="flex items-center gap-2 rounded-xl border border-[#1E3A8A] bg-white px-3 py-2">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                connectionStatus === 'live' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
              }`}
            />
            <span className="caption-3 uppercase text-[#1E3A8A]">{connectionStatus}</span>
          </div>

          <Link
            to="/partner"
            className="rounded-xl border border-[#1E3A8A] bg-[#DBEAFE] px-4 py-2 button-sm text-[#1E3A8A] shadow-[2px_2px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5 active:translate-y-px"
          >
            Partner POS
          </Link>
        </div>
      </div>
    </header>
  )
}

// ─── Mobile Header ────────────────────────────────────────────────────────────
function MobileHeader({
  connectionStatus,
  dealCount,
  search,
  onSearch,
  showSearch,
  onToggleSearch,
}: {
  connectionStatus: string
  dealCount: number
  search: string
  onSearch: (q: string) => void
  showSearch: boolean
  onToggleSearch: () => void
}) {
  return (
    <header className="md:hidden sticky top-0 z-30 border-b border-[#1E3A8A]/20 bg-[#F4FAF8]/95 backdrop-blur-md">
      <div className="flex items-center justify-between px-4 py-3">
        <BrandLogo subtitle="JNNCE, Shivamogga" />
        <div className="flex items-center gap-2">
          <div
            className={`flex items-center gap-1.5 rounded-full border border-[#1E3A8A] px-2.5 py-1 caption-3 ${
              connectionStatus === 'live' ? 'bg-white text-[#1E3A8A]' : 'bg-amber-50 text-amber-800'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                connectionStatus === 'live' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
              }`}
            />
            {connectionStatus === 'live' ? `${dealCount} Live` : 'Syncing'}
          </div>
          <button
            type="button"
            onClick={onToggleSearch}
            aria-label="Toggle deal search"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#1E3A8A] bg-white text-[#1E3A8A] active:scale-[0.98]"
          >
            {showSearch ? <X className="h-5 w-5" /> : <Search className="h-5 w-5" />}
          </button>
        </div>
      </div>
      {showSearch && (
        <div className="px-4 pb-3">
          <input
            type="text"
            autoFocus
            value={search}
            onChange={e => onSearch(e.target.value)}
            placeholder="Search meals, biryani, dosa..."
            className="w-full rounded-xl border border-[#1E3A8A] bg-white py-2.5 px-4 body-6 text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/20"
          />
        </div>
      )}
    </header>
  )
}

// ─── Break Bell Mobile Banner ─────────────────────────────────────────────────
function BreakBellBanner({
  dealCount,
  onView,
}: {
  dealCount: number
  onView: () => void
}) {
  return (
    <div className="md:hidden mx-4 mt-4 flex items-center justify-between rounded-2xl border border-[#1E3A8A] bg-[#FC8019] px-4 py-3 text-white shadow-[3px_3px_0px_#1E3A8A]">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#1E3A8A] bg-white text-[#FC8019]">
          <Bell className="h-5 w-5" />
        </div>
        <div>
          <div className="title-4 font-bold">Lunch Break is Live</div>
          <div className="caption-4 text-white/90">{dealCount} flash deals near JNNCE</div>
        </div>
      </div>
      <button
        type="button"
        onClick={onView}
        className="min-h-[44px] rounded-lg border border-[#1E3A8A] bg-white px-3 py-2 button-sm text-[#1E3A8A] active:scale-[0.98]"
      >
        View
      </button>
    </div>
  )
}

// ─── Hero Section (Oddit Split Layout + Live Featured Food Card) ───────────────
function HeroSection({
  featuredDeal,
  onReserve,
  reservingId,
  reservedDealId,
  dealCount,
  onBrowseClick,
}: {
  featuredDeal: ReturnType<typeof useDeals>['deals'][number] | undefined
  onReserve: (id: number) => void
  reservingId: number | null
  reservedDealId: number | undefined
  dealCount: number
  onBrowseClick: () => void
}) {
  return (
    <section className="mb-10 pt-4 md:pt-8">
      <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-12">
        {/* Left Editorial Copy */}
        <div className="lg:col-span-7">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#1E3A8A] bg-white px-4 py-1.5 shadow-[2px_2px_0px_#1E3A8A]">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="caption-3 text-[#1E3A8A]">
              Lunch Break Active · {dealCount} Flash Deals Open
            </span>
          </div>

          <h1 className="heading-1 max-w-[680px] bg-gradient-to-r from-[#000000] to-[#666666] bg-clip-text text-transparent">
            Fresh campus meals,
            <br />
            rescued before the bell
          </h1>

          <p className="body-2 mt-4 max-w-[680px] text-slate-700">
            AI priced surplus dishes from Shivamogga kitchens within 5 km of JNNCE.
            Reserve your portion in one tap and pick up at the counter between classes.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={onBrowseClick}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-5 py-3 button-md text-white shadow-[3px_3px_0px_#1E3A8A] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A]"
            >
              <span>Browse Live Deals</span>
              <ArrowDown className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-2 rounded-xl border border-[#1E3A8A] bg-[#DBEAFE] px-4 py-3 button-sm text-[#1E3A8A] shadow-[3px_3px_0px_#1E3A8A]">
              <Clock className="h-4 w-4" />
              <span>Zero Delivery Fee · Self Pickup</span>
            </div>
          </div>
        </div>

        {/* Right Live Food Showcase Card */}
        <div className="lg:col-span-5">
          {featuredDeal ? (
            <div>
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="caption-3 uppercase tracking-wider text-[#1E3A8A]">
                  Featured Flash Drop
                </span>
                <span className="caption-4 text-slate-600">Updated live via SSE</span>
              </div>
              <DealCard
                deal={featuredDeal}
                onReserve={onReserve}
                isReserving={reservingId === featuredDeal.id}
                isReserved={reservedDealId === featuredDeal.id}
              />
            </div>
          ) : (
            <DealCardSkeleton />
          )}
        </div>
      </div>

      {/* Oddit-style Horizontal Partner Proof Strip */}
      <div className="mt-10 md:mt-12">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1.5 text-[#1E3A8A] shrink-0">
            <Star className="h-4 w-4 fill-[#FC8019] text-[#FC8019]" />
            <Star className="h-4 w-4 fill-[#FC8019] text-[#FC8019]" />
            <Star className="h-4 w-4 fill-[#FC8019] text-[#FC8019]" />
            <Star className="h-4 w-4 fill-[#FC8019] text-[#FC8019]" />
            <Star className="h-4 w-4 fill-[#FC8019] text-[#FC8019]" />
            <span className="caption-1 ml-1 text-slate-800">
              8 Verified Shivamogga Kitchens Near JNNCE
            </span>
          </div>
          <hr className="flex-1 border-[#1E3A8A]/25" />
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {PARTNER_LOGOS.map(name => (
            <div
              key={name}
              className="flex items-center justify-center rounded-xl border border-[#1E3A8A]/20 bg-white px-3 py-3 text-center title-5 font-semibold text-[#1E3A8A]"
            >
              {name}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

// ─── Break Timeline (Desktop) ─────────────────────────────────────────────────
function BreakTimeline({ activeSlot, onSelect }: { activeSlot: number; onSelect: (i: number) => void }) {
  return (
    <div className="mb-6 grid grid-cols-3 gap-4">
      {BREAK_SLOTS.map(slot => {
        const isActive = activeSlot === slot.id
        return (
          <button
            key={slot.id}
            type="button"
            onClick={() => onSelect(slot.id)}
            className={`rounded-2xl border p-4 text-left transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              slot.isCurrent
                ? 'border-[#1E3A8A] bg-white shadow-[3px_3px_0px_#FC8019]'
                : isActive
                ? 'border-[#1E3A8A] bg-white shadow-[2px_2px_0px_#1E3A8A]'
                : 'border-[#1E3A8A]/30 bg-white hover:border-[#1E3A8A]'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="caption-4 uppercase tracking-wider text-slate-500">{slot.time}</span>
                <h3 className="title-2 mt-1 text-slate-900">{slot.label}</h3>
              </div>
              <span
                className={`rounded-full border px-3 py-1 caption-3 ${
                  slot.isCurrent
                    ? 'border-[#1E3A8A] bg-[#FC8019] text-white'
                    : slot.status === 'Completed'
                    ? 'border-slate-300 bg-slate-100 text-slate-600'
                    : 'border-emerald-700 bg-emerald-50 text-emerald-800'
                }`}
              >
                {slot.status}
              </span>
            </div>
            <div className="mt-3 flex items-center justify-between pt-2">
              <span
                className={`rounded-lg px-2.5 py-1 caption-3 ${
                  slot.isCurrent ? 'bg-[#1E3A8A] text-white' : 'bg-[#F4FAF8] text-[#1E3A8A]'
                }`}
              >
                {slot.avg}
              </span>
              <span className="caption-4 text-slate-500">Surplus Discount</span>
            </div>
          </button>
        )
      })}
    </div>
  )
}

// ─── Reservation Status Banner ────────────────────────────────────────────────
function ReservationBanner({
  res,
  onDismiss,
}: {
  res: Reservation
  onDismiss: () => void
}) {
  const statusColor =
    res.status === 'confirmed'
      ? 'border-emerald-700 bg-emerald-50'
      : res.status === 'rejected'
      ? 'border-rose-700 bg-rose-50'
      : res.status === 'completed'
      ? 'border-[#1E3A8A] bg-[#DBEAFE]'
      : 'border-amber-700 bg-amber-50'

  const statusBadge =
    res.status === 'confirmed'
      ? 'bg-emerald-700 text-white'
      : res.status === 'rejected'
      ? 'bg-rose-700 text-white'
      : res.status === 'completed'
      ? 'bg-[#1E3A8A] text-white'
      : 'bg-amber-600 text-white'

  return (
    <div className={`animate-pop-in mb-6 rounded-2xl border p-4 shadow-[3px_3px_0px_#1E3A8A] ${statusColor}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          {res.status === 'confirmed' ? (
            <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-700" />
          ) : res.status === 'rejected' ? (
            <XCircle className="h-6 w-6 shrink-0 text-rose-700" />
          ) : (
            <Clock className="h-6 w-6 shrink-0 text-amber-700 animate-spin" />
          )}
          <div>
            <div className="flex items-center gap-2">
              <span className="title-3 font-semibold text-slate-900">Hold #RB {res.id}</span>
              <span className={`rounded-full px-3 py-0.5 caption-3 uppercase ${statusBadge}`}>
                {res.status}
              </span>
            </div>
            <p className="body-5 mt-1 text-slate-800">
              {res.status === 'pending' && 'Waiting for restaurant confirmation (10 min SLA).'}
              {res.status === 'confirmed' && `Show Hold #RB ${res.id} at counter. Pay via Cash or UPI on pickup.`}
              {res.status === 'rejected' && `Unavailable: ${res.rejection_reason ?? 'sold out at counter'}.`}
              {res.status === 'completed' && 'Meal rescued. Order complete.'}
            </p>
            <p className="caption-1 mt-1 text-slate-700">
              Pickup by {new Date(res.pickup_deadline).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </p>
          </div>
        </div>
        {(res.status === 'completed' || res.status === 'rejected') && (
          <button
            type="button"
            onClick={onDismiss}
            className="button-sm text-slate-700 hover:underline shrink-0"
          >
            Dismiss
          </button>
        )}
      </div>
    </div>
  )
}

// ─── Deals Tab ────────────────────────────────────────────────────────────────
function DealsTab({
  deals,
  loading,
  error,
  refreshDeals,
  activeSlot,
  onSelectSlot,
  onReserve,
  reservingId,
  reservedDealId,
  search,
  vegOnly,
  onToggleVeg,
  category,
  onCategory,
}: {
  deals: ReturnType<typeof useDeals>['deals']
  loading: boolean
  error: string | null
  refreshDeals: () => void
  activeSlot: number
  onSelectSlot: (i: number) => void
  onReserve: (id: number) => void
  reservingId: number | null
  reservedDealId: number | undefined
  search: string
  vegOnly: boolean
  onToggleVeg: () => void
  category: string
  onCategory: (c: string) => void
}) {
  const [sortBy, setSortBy] = useState<'ending' | 'discount'>('ending')

  const filtered = useMemo(() => {
    const base = deals.filter(d => {
      if (vegOnly && !d.item?.is_vegetarian) return false
      if (category !== 'All' && d.item?.category !== category) return false
      if (search.trim()) {
        const q = search.toLowerCase()
        if (
          !d.item?.name.toLowerCase().includes(q) &&
          !d.restaurant?.name.toLowerCase().includes(q) &&
          !(d.item?.category ?? '').toLowerCase().includes(q)
        ) return false
      }
      return true
    })
    return [...base].sort((a, b) => {
      if (sortBy === 'discount') {
        return b.discount_pct - a.discount_pct
      }
      return new Date(a.deal_window_end).getTime() - new Date(b.deal_window_end).getTime()
    })
  }, [deals, vegOnly, category, search, sortBy])

  const cols = useMemo(() => {
    const breakfastKeywords = ['dosa', 'idli', 'tiffin', 'breakfast', 'vada', 'bath']
    const lunchKeywords = ['meal', 'biryani', 'thali', 'rice', 'parcel']

    const col0 = filtered.filter(d =>
      d.item?.category === 'Breakfast' ||
      breakfastKeywords.some(k => d.item?.name.toLowerCase().includes(k)),
    )
    const col1 = filtered.filter(
      d =>
        !col0.includes(d) &&
        (d.item?.category === 'Meals' ||
          d.item?.category === 'Biryani' ||
          lunchKeywords.some(k => d.item?.name.toLowerCase().includes(k))),
    )
    const col2 = filtered.filter(d => !col0.includes(d) && !col1.includes(d))

    if (col0.length === 0 && col1.length === 0) {
      const half = Math.ceil(filtered.length / 2)
      return { col0: [], col1: filtered.slice(0, half), col2: filtered.slice(half) }
    }
    return { col0, col1, col2 }
  }, [filtered])

  if (loading && deals.length === 0) {
    return (
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <DealCardSkeleton key={i} />
        ))}
      </div>
    )
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-700 bg-white p-10 text-center shadow-[3px_3px_0px_#BE123C]">
        <div className="mb-3 flex justify-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full border border-rose-200 bg-rose-50">
            <XCircle className="h-7 w-7 text-rose-600" />
          </div>
        </div>
        <p className="title-2 text-slate-900">{error}</p>
        <p className="body-6 mt-1 text-slate-600">Check your backend connection and try again.</p>
        <button
          type="button"
          onClick={refreshDeals}
          className="mt-4 rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-5 py-2.5 button-md text-white shadow-[2px_2px_0px_#1E3A8A]"
        >
          Retry
        </button>
      </div>
    )
  }

  return (
    <div id="live-deals-feed">
      {/* Filter Bar */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none snap-x-mandatory">
          {CATEGORIES.map(cat => (
            <button
              key={cat}
              type="button"
              onClick={() => onCategory(cat)}
              className={`shrink-0 snap-start min-h-[44px] rounded-full border px-4 py-2 button-sm transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                category === cat
                  ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white shadow-[2px_2px_0px_#FC8019]'
                  : 'border-[#1E3A8A] bg-white text-[#1E3A8A] hover:bg-[#DBEAFE]/40'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onToggleVeg}
            className={`flex min-h-[44px] shrink-0 items-center gap-2 rounded-full border px-4 py-2 button-sm transition-colors duration-300 ${
              vegOnly
                ? 'border-emerald-700 bg-emerald-50 text-emerald-800 shadow-[2px_2px_0px_#047857]'
                : 'border-[#1E3A8A] bg-white text-[#1E3A8A] hover:bg-slate-50'
            }`}
          >
            <span
              className={`flex h-4 w-4 items-center justify-center rounded border-2 ${
                vegOnly ? 'border-emerald-700 bg-emerald-700' : 'border-emerald-700'
              }`}
            >
              {vegOnly && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
            </span>
            Veg Only
          </button>

          <button
            type="button"
            onClick={() => setSortBy(s => (s === 'ending' ? 'discount' : 'ending'))}
            className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-full border border-[#1E3A8A] bg-white px-4 py-2 button-sm text-[#1E3A8A] transition-colors duration-300 hover:bg-slate-50"
          >
            <ArrowUpDown className="h-4 w-4 text-[#FC8019]" />
            <span>{sortBy === 'ending' ? 'Ending Soon' : 'Top Discount'}</span>
          </button>

          <button
            type="button"
            onClick={refreshDeals}
            className="hidden md:inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[#1E3A8A] bg-white px-4 py-2 button-sm text-[#1E3A8A] hover:bg-slate-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Break Timeline (Desktop) */}
      <div className="hidden md:block">
        <BreakTimeline activeSlot={activeSlot} onSelect={onSelectSlot} />
      </div>

      {/* Mobile Active Break Strip */}
      <div className="md:hidden mb-4 flex items-center justify-between rounded-2xl border border-[#1E3A8A] bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FC8019] animate-pulse" />
          <span className="title-4 text-slate-900">Lunch Break 13:00 to 14:00</span>
        </div>
        <span className="rounded-full bg-[#FC8019] px-2.5 py-0.5 caption-3 text-white">LIVE</span>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-[#1E3A8A] bg-white p-12 text-center shadow-[3px_3px_0px_#1E3A8A]">
          <div className="mb-4 flex justify-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full border border-[#1E3A8A]/20 bg-[#F4FAF8]">
              <UtensilsCrossed className="h-8 w-8 text-[#1E3A8A]" />
            </div>
          </div>
          <h3 className="heading-6 text-slate-900">No deals match your filter</h3>
          <p className="body-6 mx-auto mt-2 max-w-sm text-slate-600">
            Deals publish 15 minutes before each campus break window. Try clearing your filter or check back at 13:00.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop 3-column break slot layout */}
          <div className="hidden md:grid grid-cols-3 gap-6">
            {/* Morning */}
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-[#1E3A8A]/20 bg-white px-4 py-2.5">
                <span className="title-4 uppercase tracking-wide text-[#1E3A8A]">Morning Tiffin</span>
                <span className="rounded-full bg-[#F4FAF8] px-2.5 py-0.5 caption-3 text-[#1E3A8A]">{cols.col0.length}</span>
              </div>
              {cols.col0.map((d, idx) => (
                <DealCard key={d.id} index={idx} deal={d} onReserve={onReserve} isReserving={reservingId === d.id} isReserved={reservedDealId === d.id} />
              ))}
              {cols.col0.length === 0 && (
                <div className="rounded-2xl border border-dashed border-[#1E3A8A]/30 bg-white/60 p-6 text-center body-6 text-slate-500">
                  Window cleared.
                </div>
              )}
            </div>

            {/* Lunch */}
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-4 py-2.5 text-white shadow-[2px_2px_0px_#1E3A8A]">
                <span className="title-4 uppercase tracking-wide">Lunch Break</span>
                <span className="rounded-full bg-white px-2.5 py-0.5 caption-3 text-[#1E3A8A]">Active</span>
              </div>
              {cols.col1.map((d, idx) => (
                <DealCard key={d.id} index={idx} deal={d} onReserve={onReserve} isReserving={reservingId === d.id} isReserved={reservedDealId === d.id} />
              ))}
              {cols.col1.length === 0 && (
                <div className="rounded-2xl border border-dashed border-[#1E3A8A]/30 bg-white/60 p-6 text-center body-6 text-slate-500">
                  No lunch deals active.
                </div>
              )}
            </div>

            {/* Evening */}
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-[#1E3A8A]/20 bg-white px-4 py-2.5">
                <span className="title-4 uppercase tracking-wide text-[#1E3A8A]">Evening Snacks</span>
                <span className="rounded-full bg-[#F4FAF8] px-2.5 py-0.5 caption-3 text-[#1E3A8A]">{cols.col2.length}</span>
              </div>
              {cols.col2.map((d, idx) => (
                <DealCard key={d.id} index={idx} deal={d} onReserve={onReserve} isReserving={reservingId === d.id} isReserved={reservedDealId === d.id} />
              ))}
              {cols.col2.length === 0 && (
                <div className="rounded-2xl border border-dashed border-[#1E3A8A]/30 bg-white/60 p-6 text-center body-6 text-slate-500">
                  Scheduled 16:30.
                </div>
              )}
            </div>
          </div>

          {/* Mobile single column */}
          <div className="md:hidden space-y-4">
            {filtered.map((d, idx) => (
              <DealCard key={d.id} index={idx} deal={d} onReserve={onReserve} isReserving={reservingId === d.id} isReserved={reservedDealId === d.id} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

// ─── Schedule Tab ─────────────────────────────────────────────────────────────
function ScheduleTab() {
  const slots = [
    { label: 'Morning Break', time: '10:30 to 10:45', desc: 'Idli, Dosa, Tiffin and Filter Coffee', partners: 'Hotel Samrat Ashok, Sri Venkateshwara Grand, Udupi Sri Krishna', badge: 'Completed', cls: 'border-slate-300 bg-slate-100 text-slate-600' },
    { label: 'Lunch Break', time: '13:00 to 14:00', desc: 'Meals, Biryani, Thali and Parottas', partners: 'Biryani Paradise, Hotel Jewel Rock, Malnad Kitchen, Samrat Ashok', badge: 'Active Now', cls: 'border-[#1E3A8A] bg-[#FC8019] text-white' },
    { label: 'Evening Break', time: '16:30 to 16:45', desc: 'Vada Sambar, Bhajji, Tea and Juices', partners: 'Meenakshi Bhavan Darshini, Sri Guru Darshini', badge: 'Scheduled', cls: 'border-emerald-700 bg-emerald-50 text-emerald-800' },
  ]
  return (
    <div className="animate-tab-enter space-y-5">
      <div>
        <h2 className="heading-4 text-[#1E3A8A]">JNNCE Break Schedule</h2>
        <p className="body-2 mt-1 text-slate-600">
          Deals open 15 minutes before each bell. Reserve before the window closes.
        </p>
      </div>
      {slots.map(s => (
        <div key={s.label} className="rounded-2xl border border-[#1E3A8A] bg-white p-5 shadow-[3px_3px_0px_#1E3A8A]">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="title-1 text-slate-900">{s.label}</div>
              <div className="body-4 mt-1 text-[#1E3A8A]">{s.time}</div>
              <div className="body-3 mt-2 text-slate-700">{s.desc}</div>
              <div className="caption-1 mt-1 text-slate-500">{s.partners}</div>
            </div>
            <span className={`shrink-0 rounded-full border px-4 py-1.5 caption-3 uppercase ${s.cls}`}>{s.badge}</span>
          </div>
        </div>
      ))}
    </div>
  )
}

// ─── Holds Tab ────────────────────────────────────────────────────────────────
function HoldsTab({ reservation }: { reservation: Reservation | null }) {
  if (!reservation) {
    return (
      <div className="animate-tab-enter rounded-2xl border border-[#1E3A8A] bg-white px-6 py-16 text-center shadow-[3px_3px_0px_#1E3A8A]">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-[#1E3A8A]/20 bg-[#F4FAF8]">
          <Receipt className="h-8 w-8 text-[#1E3A8A]" />
        </div>
        <h2 className="heading-6 text-slate-900">No Active Holds</h2>
        <p className="body-6 mx-auto mt-2 max-w-sm text-slate-600">
          When you reserve a flash deal, your 30 minute counter hold appears here.
        </p>
      </div>
    )
  }

  const stepIdx =
    reservation.status === 'completed'
      ? 2
      : reservation.status === 'confirmed'
      ? 1
      : 0

  return (
    <div className="animate-tab-enter animate-pop-in rounded-2xl border border-[#1E3A8A] bg-white p-6 shadow-[3px_3px_0px_#1E3A8A]">
      <div className="mb-5 flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-700 bg-emerald-50">
          <CheckCircle2 className="h-6 w-6 text-emerald-700" />
        </div>
        <div>
          <span className="title-1 text-slate-900">Active Hold #RB {reservation.id}</span>
          <span className="ml-3 rounded-full bg-emerald-700 px-3 py-0.5 caption-3 uppercase text-white">
            {reservation.status}
          </span>
        </div>
      </div>

      {/* Pickup Status Stepper */}
      <div className="mb-5 grid grid-cols-3 gap-2">
        {['Hold Placed', 'Kitchen Confirmed', 'Picked Up'].map((label, i) => {
          const active = reservation.status !== 'rejected' && i <= stepIdx
          return (
            <div
              key={label}
              className={`rounded-xl border px-3 py-2.5 text-center caption-3 transition-colors duration-300 ${
                active
                  ? 'border-[#1E3A8A] bg-[#DBEAFE] text-[#1E3A8A]'
                  : 'border-slate-200 bg-slate-50 text-slate-400'
              }`}
            >
              {label}
            </div>
          )
        })}
      </div>

      <div className="rounded-xl border border-[#1E3A8A]/20 bg-[#F4FAF8] p-4 space-y-2">
        <p className="body-2 text-slate-800">
          Quantity: {reservation.quantity} portion · Counter pay via Cash or UPI on pickup.
        </p>
        <p className="body-1 text-emerald-800">
          Pickup deadline: {new Date(reservation.pickup_deadline).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </p>
      </div>
    </div>
  )
}

// ─── Impact Tab ───────────────────────────────────────────────────────────────
function ImpactTab({ dealCount }: { dealCount: number }) {
  const meals = dealCount > 0 ? 38 : 0
  const co2 = Math.round(meals * 2.5)
  const savings = meals * 55
  return (
    <div className="animate-tab-enter space-y-6">
      <div>
        <h2 className="heading-4 text-[#1E3A8A]">JNNCE Sustainability Ledger</h2>
        <p className="body-2 mt-1 text-slate-600">
          Cumulative environmental and economic savings from the JNNCE student cohort.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[
          { label: 'Meals Diverted', value: `${meals}`, sub: 'Portions saved from landfill', icon: UtensilsCrossed, accent: 'bg-emerald-50 text-emerald-700' },
          { label: 'CO2 Avoided', value: `${co2} kg`, sub: '2.5 kg CO2e per meal ratio', icon: Leaf, accent: 'bg-[#DBEAFE] text-[#1E3A8A]' },
          { label: 'Student Savings', value: `₹${savings}`, sub: 'Avg ₹55 net save per deal', icon: TrendingDown, accent: 'bg-orange-50 text-[#FC8019]' },
        ].map(c => (
          <div key={c.label} className="rounded-2xl border border-[#1E3A8A] bg-white p-6 text-center shadow-[3px_3px_0px_#1E3A8A]">
            <div className={`mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-[#1E3A8A]/20 ${c.accent}`}>
              <c.icon className="h-6 w-6" />
            </div>
            <div className="caption-3 uppercase tracking-wider text-slate-500">{c.label}</div>
            <div className="heading-3 mt-1 text-[#1E3A8A]">{c.value}</div>
            <div className="caption-2 mt-1 text-slate-600">{c.sub}</div>
          </div>
        ))}
      </div>
      <div className="rounded-2xl border border-[#1E3A8A] bg-white p-6 shadow-[3px_3px_0px_#1E3A8A]">
        <h3 className="title-1 text-slate-900 mb-2">Campus Counter Pickup Economics</h3>
        <p className="body-3 text-slate-700">
          RescueBite creates incremental kitchen revenue from closing window meals while giving students affordable lunch options between classes. Zero delivery fleet cost is incurred because students complete self pickup on campus routes.
        </p>
      </div>
    </div>
  )
}

// ─── Main StudentApp ──────────────────────────────────────────────────────────
export function StudentApp() {
  const STUDENT_ID = 1

  const { deals, loading, error, connectionStatus, refreshDeals } = useDeals({ studentId: STUDENT_ID })

  const [activeTab,    setActiveTab]    = useState<TabId>('deals')
  const [activeSlot,   setActiveSlot]   = useState(1)
  const [search,       setSearch]       = useState('')
  const [showSearch,   setShowSearch]   = useState(false)
  const [vegOnly,      setVegOnly]      = useState(false)
  const [category,     setCategory]     = useState('All')

  const [reservation,      setReservation]      = useState<Reservation | null>(null)
  const [reservingId,      setReservingId]      = useState<number | null>(null)
  const [reservationError, setReservationError] = useState<string | null>(null)

  const [breakBellOpen,  setBreakBellOpen]  = useState(false)
  const [breakBellCount, setBreakBellCount] = useState(0)

  const sseUrl = `${API_BASE}/sse/student/${STUDENT_ID}`
  useSSE(sseUrl, {
    onMessage: event => {
      if (event.type === 'break_bell' && 'deals' in event) {
        setBreakBellCount((event.deals as unknown[]).length)
        setBreakBellOpen(true)
      } else if (event.type === 'reservation_update' && 'reservation' in event) {
        setReservation(event.reservation)
      }
    },
  })

  const handleReserve = async (dealId: number) => {
    try {
      setReservingId(dealId)
      setReservationError(null)
      const res = await api.createReservation({ flash_deal_id: dealId, student_id: STUDENT_ID, quantity: 1 })
      setReservation(res)
    } catch (err: unknown) {
      setReservationError(err instanceof Error ? err.message : 'Reservation failed')
    } finally {
      setReservingId(null)
    }
  }

  const scrollToFeed = () => {
    document.getElementById('live-deals-feed')?.scrollIntoView({ behavior: 'smooth' })
  }

  return (
    <div className="flex flex-col h-dvh bg-[#F4FAF8] text-slate-900 font-sans overflow-hidden">
      {/* Toast (desktop only) */}
      <div className="hidden md:block">
        <BreakBellToast
          open={breakBellOpen}
          onOpenChange={setBreakBellOpen}
          dealCount={breakBellCount || deals.length}
          breakLabel="Lunch Break (13:00 to 14:00)"
          onViewDeals={() => setActiveTab('deals')}
        />
      </div>

      {/* Desktop Floating Pill Navbar */}
      <DesktopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        holdsCount={reservation ? 1 : 0}
        connectionStatus={connectionStatus}
        search={search}
        onSearch={setSearch}
      />

      {/* Mobile Header */}
      <MobileHeader
        connectionStatus={connectionStatus}
        dealCount={deals.length}
        search={search}
        onSearch={setSearch}
        showSearch={showSearch}
        onToggleSearch={() => setShowSearch(v => !v)}
      />

      {/* Scrollable Content */}
      <main className="flex-1 overflow-y-auto scroll-smooth-touch">
        {breakBellOpen && (
          <BreakBellBanner
            dealCount={breakBellCount || deals.length}
            onView={() => {
              setActiveTab('deals')
              setBreakBellOpen(false)
            }}
          />
        )}

        <div className="mx-auto w-full max-w-7xl px-4 py-6 md:px-6 md:py-8">
          {/* Reservation banner */}
          {reservation && (
            <ReservationBanner res={reservation} onDismiss={() => setReservation(null)} />
          )}

          {/* Error banner */}
          {reservationError && (
            <div className="mb-6 flex items-center justify-between rounded-xl border border-rose-700 bg-rose-50 px-4 py-3 body-5 text-rose-800">
              <span>{reservationError}</span>
              <button type="button" onClick={() => setReservationError(null)} className="button-sm hover:underline">
                Close
              </button>
            </div>
          )}

          {activeTab === 'deals' && (
            <>
              <HeroSection
                featuredDeal={deals[0]}
                onReserve={handleReserve}
                reservingId={reservingId}
                reservedDealId={reservation?.flash_deal_id}
                dealCount={deals.length}
                onBrowseClick={scrollToFeed}
              />

              <DealsTab
                deals={deals}
                loading={loading}
                error={error}
                refreshDeals={refreshDeals}
                activeSlot={activeSlot}
                onSelectSlot={setActiveSlot}
                onReserve={handleReserve}
                reservingId={reservingId}
                reservedDealId={reservation?.flash_deal_id}
                search={search}
                vegOnly={vegOnly}
                onToggleVeg={() => setVegOnly(v => !v)}
                category={category}
                onCategory={setCategory}
              />

              <TaglineReveal text="Hot surplus meals from Shivamogga kitchens, priced fairly by AI and ready for pickup between classes." />
            </>
          )}

          {activeTab === 'schedule' && <ScheduleTab />}
          {activeTab === 'holds'    && <HoldsTab reservation={reservation} />}
          {activeTab === 'impact'   && <ImpactTab dealCount={deals.length} />}

          {/* Footer */}
          <footer className="mt-12 pt-6 pb-4 text-center">
            <hr className="mb-6 border-[#1E3A8A]/20" />
            <div className="flex flex-wrap items-center justify-center gap-6 caption-1 text-slate-600">
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-[#FC8019]" />
                <span>Verified Local Kitchens</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Leaf className="h-4 w-4 text-emerald-600" />
                <span>Zero Food Waste</span>
              </div>
              <Link to="/partner" className="text-[#1E3A8A] font-semibold hover:underline">
                Partner POS
              </Link>
              <Link to="/demo" className="text-[#1E3A8A] font-semibold hover:underline">
                Demo Console
              </Link>
            </div>
            <p className="caption-4 mt-3 text-slate-500">
              RescueBite Campus Network · JNNCE, Shivamogga
            </p>
          </footer>
        </div>
      </main>

      {/* Mobile Bottom Tab Bar */}
      <nav className="md:hidden flex shrink-0 border-t border-[#1E3A8A]/20 bg-white pb-[env(safe-area-inset-bottom)]">
        {TABS.map(({ id, label, Icon }) => {
          const active = activeTab === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`flex flex-1 min-h-[56px] flex-col items-center justify-center gap-1 py-2 caption-4 transition-colors ${
                active ? 'text-[#FC8019] font-semibold' : 'text-slate-500'
              }`}
            >
              <div className="relative">
                <Icon className={`h-5 w-5 ${active ? 'text-[#FC8019]' : 'text-slate-500'}`} />
                {id === 'holds' && reservation && (
                  <span className="absolute -top-1 -right-1.5 h-3 w-3 rounded-full border-2 border-white bg-[#FC8019]" />
                )}
              </div>
              <span>{label}</span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}
