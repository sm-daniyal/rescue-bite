/**
 * PartnerTerminal — the restaurant merchant POS page at route "/partner".
 *
 * Unified Oddit-inspired pale-mint canvas (#F4FAF8) + cobalt #1E3A8A borders,
 * hard offset shadows, live Surplus Publishing form (powered by Gemini Flash),
 * and enriched reservation tickets showing dish name, student, payment status, and Pickup PIN.
 *
 * Zero emojis. Zero external brand mentions. Zero student browsing UI.
 */
import React, { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Store,
  Check,
  X,
  Clock,
  Shield,
  AlertCircle,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  ExternalLink,
  CheckCircle2,
  TrendingUp,
  Plus,
  KeyRound,
  LogOut,
  Lock,
} from 'lucide-react'
import {
  api,
  type DashboardData,
  type MenuItem,
  type PartnerSessionOut,
  type Reservation,
  type Restaurant,
} from '../lib/api'
import { API_BASE } from '../lib/constants'
import { useSSE } from '../hooks/useSSE'
import { BrandLogo } from '../components/BrandLogo'

const REJECT_REASONS: { value: string; label: string }[] = [
  { value: 'item_unavailable',  label: 'Item sold out at counter'  },
  { value: 'quantity_reduced',  label: 'Portion shortage'          },
  { value: 'kitchen_closed',    label: 'Kitchen shift ended'       },
  { value: 'other',             label: 'Other operational reason'  },
]

function StatusBadge({ status }: { status: string }) {
  const cls =
    status === 'live'
      ? 'border-emerald-700 bg-emerald-50 text-emerald-800'
      : status === 'reconnecting'
      ? 'border-amber-700 bg-amber-50 text-amber-800'
      : 'border-slate-300 bg-slate-100 text-slate-600'
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 caption-3 uppercase ${cls}`}>
      <span
        className={`h-2 w-2 rounded-full ${
          status === 'live' ? 'bg-emerald-600 animate-pulse' : 'bg-amber-600'
        }`}
      />
      {status}
    </span>
  )
}

function MetricCard({
  label,
  value,
  sub,
  icon: Icon,
  badgeCls,
}: {
  label: string
  value: string | number
  sub?: string
  icon: React.ElementType
  badgeCls: string
}) {
  return (
    <div className="rounded-2xl border border-[#1E3A8A] bg-white p-5 shadow-[3px_3px_0px_#1E3A8A]">
      <div className="mb-3 flex items-center justify-between">
        <span className="caption-3 uppercase tracking-wider text-slate-500">{label}</span>
        <span className={`flex h-9 w-9 items-center justify-center rounded-xl border border-[#1E3A8A]/20 ${badgeCls}`}>
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <div className="heading-3 text-[#1E3A8A]">{value}</div>
      {sub && <div className="caption-2 mt-1 text-slate-600">{sub}</div>}
    </div>
  )
}

export function PartnerTerminal() {
  const [partnerSession, setPartnerSession] = useState<PartnerSessionOut | null>(null)
  const [authChecked, setAuthChecked] = useState(false)
  const [restaurants, setRestaurants]   = useState<Restaurant[]>([])
  const [loginRestId, setLoginRestId]   = useState<number>(5)
  const [passcode, setPasscode]         = useState('')
  const [loginError, setLoginError]     = useState<string | null>(null)
  const [loggingIn, setLoggingIn]       = useState(false)

  const [data, setData]                 = useState<DashboardData | null>(null)
  const [menu, setMenu]                 = useState<MenuItem[]>([])
  const [loading, setLoading]           = useState(false)
  const [fetchError, setFetchError]     = useState<string | null>(null)
  const [actionId, setActionId]         = useState<number | null>(null)
  const [rejectId, setRejectId]         = useState<number | null>(null)
  const [rejectReason, setRejectReason] = useState('item_unavailable')
  const [pinInputs, setPinInputs]       = useState<Record<number, string>>({})
  const [flash, setFlash]               = useState<{ text: string; ok: boolean } | null>(null)

  // Live Surplus Publisher state
  const [showPublish, setShowPublish]   = useState(false)
  const [selectedItemId, setSelectedItemId] = useState<number>(0)
  const [pubQty, setPubQty]             = useState(6)
  const [pubWindow, setPubWindow]       = useState(45)
  const [useAiPrice, setUseAiPrice]     = useState(true)
  const [customDiscount, setCustomDiscount] = useState(45)
  const [publishing, setPublishing]     = useState(false)

  const notify = (text: string, ok = true) => {
    setFlash({ text, ok })
    setTimeout(() => setFlash(null), 4500)
  }

  useEffect(() => {
    let active = true
    const timer = setTimeout(() => {
      void api.getRestaurants()
        .then(list => {
          if (!active) return
          setRestaurants(list)
          if (list.length > 0) {
            setLoginRestId(prev => (list.some(r => r.id === prev) ? prev : list[0].id))
          }
        })
        .catch(() => {})

      void api.getPartnerMe()
        .then(session => {
          if (active) setPartnerSession(session)
        })
        .catch(() => {
          if (active) setPartnerSession(null)
        })
        .finally(() => {
          if (active) setAuthChecked(true)
        })
    }, 0)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [])

  const restaurantId = partnerSession?.restaurant_id ?? null

  const load = useCallback(async (id: number) => {
    try {
      setLoading(true)
      setFetchError(null)
      const [dash, items] = await Promise.all([
        api.getRestaurantDashboard(id),
        api.getRestaurantMenu(id),
      ])
      setData(dash)
      setMenu(items)
      if (items.length > 0) {
        setSelectedItemId(items[0].id)
      }
    } catch (e: unknown) {
      setFetchError(e instanceof Error ? e.message : 'Unable to connect to merchant API')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!restaurantId) return
    const timer = setTimeout(() => {
      void load(restaurantId)
    }, 0)
    return () => clearTimeout(timer)
  }, [restaurantId, load])

  const { status: sseStatus } = useSSE(`${API_BASE}/sse/restaurant`, {
    enabled: Boolean(restaurantId),
    onOpen: () => {
      if (restaurantId) {
        void load(restaurantId)
      }
    },
    onMessage: event => {
      if (event.type === 'new_reservation' && 'reservation' in event) {
        const r = event.reservation as Reservation
        setData(prev =>
          prev
            ? {
                ...prev,
                pending_reservations: [r, ...prev.pending_reservations.filter(x => x.id !== r.id)],
              }
            : prev,
        )
        notify(`New paid order #RB ${r.id}${r.item_name ? ` (${r.item_name})` : ''} arrived`)
      } else if (event.type === 'reservation_update' && 'reservation' in event) {
        const r = event.reservation as Reservation
        setData(prev => {
          if (!prev) return prev
          return {
            ...prev,
            pending_reservations: prev.pending_reservations.filter(x => x.id !== r.id),
            confirmed_reservations:
              r.status === 'confirmed'
                ? [r, ...prev.confirmed_reservations.filter(x => x.id !== r.id)]
                : prev.confirmed_reservations.filter(x => x.id !== r.id),
          }
        })
      }
    },
  })

  const handlePartnerLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      setLoggingIn(true)
      setLoginError(null)
      const session = await api.partnerLogin(loginRestId, passcode.trim())
      setPartnerSession(session)
      setPasscode('')
    } catch (err: unknown) {
      setLoginError(err instanceof Error ? err.message : 'Invalid outlet passcode')
    } finally {
      setLoggingIn(false)
    }
  }

  const handlePartnerLogout = async () => {
    try {
      await api.logout()
    } catch {
      // Ignore network errors during logout cleanup
    }
    setPartnerSession(null)
    setData(null)
  }

  const handlePublishSurplus = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedItemId || !restaurantId) return
    try {
      setPublishing(true)
      const created = await api.publishSurplus(restaurantId, {
        item_id: selectedItemId,
        quantity: pubQty,
        window_minutes: pubWindow,
        discount_pct: useAiPrice ? null : customDiscount,
      })
      setData(prev =>
        prev
          ? {
              ...prev,
              active_deals: [created, ...prev.active_deals],
            }
          : prev,
      )
      setShowPublish(false)
      notify(`Published ${created.item?.name ?? 'deal'} at ${created.discount_pct}% OFF live to student feed`)
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : 'Publish failed', false)
    } finally {
      setPublishing(false)
    }
  }

  const handleConfirm = async (id: number) => {
    try {
      setActionId(id)
      const confirmed = await api.confirmReservation(id)
      setData(prev =>
        prev
          ? {
              ...prev,
              pending_reservations: prev.pending_reservations.filter(r => r.id !== id),
              confirmed_reservations: [confirmed, ...prev.confirmed_reservations],
            }
          : prev,
      )
      notify(`Hold #RB ${id} confirmed`)
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Confirm failed', false)
    } finally {
      setActionId(null)
    }
  }

  const handleReject = async (id: number) => {
    try {
      setActionId(id)
      await api.rejectReservation(id, rejectReason)
      setData(prev =>
        prev ? { ...prev, pending_reservations: prev.pending_reservations.filter(r => r.id !== id) } : prev,
      )
      setRejectId(null)
      notify(`Hold #RB ${id} rejected (${rejectReason})`)
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Reject failed', false)
    } finally {
      setActionId(null)
    }
  }

  const handleComplete = async (id: number) => {
    const submittedPin = (pinInputs[id] ?? '').trim()
    if (submittedPin.length !== 4) {
      notify('Enter the student’s 4-digit pickup PIN to complete handoff.', false)
      return
    }
    try {
      setActionId(id)
      await api.completeReservation(id, submittedPin)
      setData(prev =>
        prev ? { ...prev, confirmed_reservations: prev.confirmed_reservations.filter(r => r.id !== id) } : prev,
      )
      setPinInputs(prev => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      notify(`Order #RB ${id} PIN verified and completed`)
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'PIN verification failed', false)
    } finally {
      setActionId(null)
    }
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#F4FAF8] flex items-center justify-center p-6 font-sans">
        <div className="rounded-2xl border border-[#1E3A8A] bg-white px-6 py-4 shadow-[3px_3px_0px_#1E3A8A] body-4 text-[#1E3A8A]">
          Verifying partner session...
        </div>
      </div>
    )
  }

  if (!partnerSession || !restaurantId) {
    return (
      <div className="min-h-screen bg-[#F4FAF8] px-4 py-10 flex items-center justify-center font-sans">
        <div className="animate-pop-in w-full max-w-md rounded-2xl border border-[#1E3A8A] bg-white p-6 sm:p-8 shadow-[4px_4px_0px_#1E3A8A]">
          <BrandLogo subtitle="Partner POS Sign In" />
          <h1 className="heading-4 mt-6 text-[#1E3A8A]">Kitchen Outlet Terminal</h1>
          <p className="body-6 mt-2 text-slate-600">
            Select your partner outlet and enter your 6-digit kitchen passcode to publish surplus and verify student pickup PINs.
          </p>

          {loginError && (
            <div className="mt-4 rounded-xl border border-rose-700 bg-rose-50 px-3.5 py-2.5 caption-1 text-rose-900">
              {loginError}
            </div>
          )}

          <form onSubmit={e => void handlePartnerLogin(e)} className="mt-5 space-y-4">
            <div>
              <label htmlFor="partner-outlet" className="caption-3 block text-[#1E3A8A] mb-1">
                Kitchen Outlet
              </label>
              <select
                id="partner-outlet"
                value={loginRestId}
                onChange={e => setLoginRestId(Number(e.target.value))}
                className="w-full rounded-xl border border-[#1E3A8A]/40 bg-[#F4FAF8] px-3.5 py-2.5 body-5 text-slate-900 focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
              >
                {restaurants.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.cuisine_type}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="partner-passcode" className="caption-3 block text-[#1E3A8A] mb-1">
                Outlet Passcode
              </label>
              <input
                id="partner-passcode"
                type="password"
                inputMode="numeric"
                required
                value={passcode}
                onChange={e => setPasscode(e.target.value)}
                placeholder={import.meta.env.DEV ? 'Dev passcode: 123456' : 'Enter 6-digit passcode'}
                className="w-full rounded-xl border border-[#1E3A8A]/40 bg-[#F4FAF8] px-3.5 py-2.5 body-5 text-slate-900 focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loggingIn || restaurants.length === 0}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-5 py-3 button-md text-white shadow-[3px_3px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5 active:translate-y-px disabled:opacity-60"
            >
              <Lock className="h-4 w-4" />
              <span>{loggingIn ? 'Signing In...' : 'Open Kitchen Dashboard'}</span>
            </button>
          </form>
        </div>
      </div>
    )
  }

  const restaurant = restaurants.find(r => r.id === restaurantId) ?? data?.restaurant

  return (
    <div className="min-h-screen bg-[#F4FAF8] text-slate-900 font-sans">
      {/* Oddit-style Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-[#1E3A8A]/20 bg-[#F4FAF8]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 sm:px-6 py-4">
          <BrandLogo subtitle="Partner Terminal" />

          <div className="flex flex-wrap items-center gap-2 rounded-full border border-[#1E3A8A] bg-white px-3 py-1.5 shadow-[2px_2px_0px_#1E3A8A]">
            <StatusBadge status={sseStatus} />

            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1E3A8A]/25 bg-[#F4FAF8] px-3 py-1 body-5 text-[#1E3A8A]">
              <Store className="h-3.5 w-3.5 text-[#FC8019]" />
              {partnerSession.restaurant_name}
            </span>

            <button
              type="button"
              onClick={() => void load(restaurantId)}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[#1E3A8A] bg-white text-[#1E3A8A] transition-colors hover:bg-[#DBEAFE]"
              title="Refresh dashboard"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowPublish(v => !v)}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-4 py-2 button-sm text-white shadow-[2px_2px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5"
            >
              <Plus className="h-4 w-4" />
              Post Surplus
            </button>
            <button
              type="button"
              onClick={() => void handlePartnerLogout()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#1E3A8A] bg-white px-3.5 py-2 button-sm text-[#1E3A8A] hover:bg-slate-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
            <Link
              to="/"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#1E3A8A] bg-[#DBEAFE] px-4 py-2 button-sm text-[#1E3A8A] shadow-[2px_2px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Student App
            </Link>
          </div>
        </div>
      </header>

      {/* Flash message */}
      {flash && (
        <div className="mx-auto max-w-6xl px-4 sm:px-6 pt-4">
          <div
            className={`animate-pop-in flex items-center justify-between rounded-2xl border px-4 py-3 body-5 shadow-[3px_3px_0px_#1E3A8A] ${
              flash.ok
                ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                : 'border-rose-700 bg-rose-50 text-rose-900'
            }`}
          >
            <span>{flash.text}</span>
            <button type="button" onClick={() => setFlash(null)} className="button-sm hover:underline">
              Dismiss
            </button>
          </div>
        </div>
      )}

      {fetchError && (
        <div className="mx-auto max-w-6xl px-4 sm:px-6 pt-4">
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-700 bg-rose-50 px-4 py-3 body-5 text-rose-900 shadow-[3px_3px_0px_#BE123C]">
            <span>Connection error: {fetchError}</span>
            <button
              type="button"
              onClick={() => load(restaurantId)}
              className="shrink-0 rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-4 py-1.5 button-sm text-white shadow-[2px_2px_0px_#1E3A8A]"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-6xl px-4 sm:px-6 py-8">
        {/* Live Surplus Publisher Drawer */}
        {showPublish && (
          <section className="animate-reveal-down mb-8 rounded-2xl border border-[#1E3A8A] bg-white p-6 shadow-[4px_4px_0px_#1E3A8A]">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#1E3A8A] bg-[#FC8019] text-white">
                  <Sparkles className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="title-1 text-[#1E3A8A]">Publish Live Kitchen Surplus</h2>
                  <p className="caption-2 text-slate-600">
                    Broadcasts immediately to all connected student phones via SSE.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPublish(false)}
                className="rounded-lg px-3 py-1.5 button-sm text-slate-600 hover:bg-[#F4FAF8]"
              >
                Close
              </button>
            </div>

            {menu.length === 0 ? (
              <p className="body-6 text-slate-600">No menu items found for this kitchen.</p>
            ) : (
              <form onSubmit={e => void handlePublishSurplus(e)} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 items-end">
                <div className="sm:col-span-2 lg:col-span-1">
                  <label htmlFor="pub-item" className="caption-3 block text-[#1E3A8A] mb-1">
                    Menu Dish
                  </label>
                  <select
                    id="pub-item"
                    value={selectedItemId}
                    onChange={e => setSelectedItemId(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#1E3A8A]/40 bg-[#F4FAF8] px-3 py-2.5 body-5 text-slate-900 focus:border-[#1E3A8A] focus:outline-none"
                  >
                    {menu.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.name} (₹{item.base_price})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="pub-qty" className="caption-3 block text-[#1E3A8A] mb-1">
                    Surplus Portions
                  </label>
                  <input
                    id="pub-qty"
                    type="number"
                    min={1}
                    max={50}
                    value={pubQty}
                    onChange={e => setPubQty(Math.max(1, Number(e.target.value)))}
                    className="w-full rounded-xl border border-[#1E3A8A]/40 bg-[#F4FAF8] px-3 py-2.5 body-5 text-slate-900 focus:border-[#1E3A8A] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="pub-window" className="caption-3 block text-[#1E3A8A] mb-1">
                    Break Window (Mins)
                  </label>
                  <select
                    id="pub-window"
                    value={pubWindow}
                    onChange={e => setPubWindow(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#1E3A8A]/40 bg-[#F4FAF8] px-3 py-2.5 body-5 text-slate-900 focus:border-[#1E3A8A] focus:outline-none"
                  >
                    <option value={30}>30 minutes</option>
                    <option value={45}>45 minutes</option>
                    <option value={60}>60 minutes</option>
                  </select>
                </div>

                <div className="flex flex-col gap-2">
                  <label className="flex items-center gap-2 caption-3 text-[#1E3A8A] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useAiPrice}
                      onChange={e => setUseAiPrice(e.target.checked)}
                      className="h-4 w-4 accent-[#1E3A8A]"
                    />
                    <span>Use Gemini AI Discount</span>
                  </label>
                  {!useAiPrice && (
                    <input
                      type="number"
                      min={25}
                      max={65}
                      value={customDiscount}
                      onChange={e => setCustomDiscount(Number(e.target.value))}
                      className="w-full rounded-xl border border-[#1E3A8A]/40 bg-[#F4FAF8] px-3 py-2 body-6 text-slate-900"
                      placeholder="25 to 65 %"
                    />
                  )}
                </div>

                <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
                  <button
                    type="submit"
                    disabled={publishing}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-5 py-2.5 button-sm text-white shadow-[2px_2px_0px_#1E3A8A] hover:-translate-y-0.5 disabled:opacity-60"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>{publishing ? 'Publishing Live...' : 'Publish Deal to Student Feed'}</span>
                  </button>
                </div>
              </form>
            )}
          </section>
        )}

        {/* Restaurant Header */}
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#1E3A8A] bg-white text-[#FC8019] shadow-[3px_3px_0px_#1E3A8A]">
              <Store className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="heading-4 text-[#1E3A8A]">{restaurant?.name ?? 'Partner Outlet'}</h1>
                <span className="rounded-full border border-[#1E3A8A] bg-[#DBEAFE] px-3 py-0.5 caption-3 text-[#1E3A8A]">
                  {restaurant?.cuisine_type}
                </span>
              </div>
              <p className="body-6 mt-1 text-slate-600">
                Confirm incoming holds within 10 minutes and verify student Pickup PINs at counter.
              </p>
            </div>
          </div>
        </div>

        {/* Metrics */}
        <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <MetricCard
            label="Active Deals"
            value={data?.active_deals.length ?? 0}
            sub="Live in student feed"
            icon={Sparkles}
            badgeCls="bg-[#DBEAFE] text-[#1E3A8A]"
          />
          <MetricCard
            label="Pending Holds"
            value={data?.pending_reservations.length ?? 0}
            sub="Awaiting counter confirmation"
            icon={ShoppingBag}
            badgeCls="bg-orange-50 text-[#FC8019]"
          />
          <MetricCard
            label="Reliability Score"
            value={`${Math.round((data?.restaurant.reliability_score ?? 0.95) * 100)}%`}
            sub="Deal completion rate"
            icon={TrendingUp}
            badgeCls="bg-emerald-50 text-emerald-700"
          />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* ── Pending Queue (Action Required) ─────────────────────────── */}
          <section className="rounded-2xl border border-[#1E3A8A] bg-white p-6 shadow-[3px_3px_0px_#1E3A8A]">
            <div className="mb-5 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2.5 title-2 text-[#1E3A8A]">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E3A8A] bg-[#FC8019] text-white">
                  <ShoppingBag className="h-4 w-4" />
                </span>
                Incoming Student Holds
                <span className="rounded-full border border-[#1E3A8A] bg-[#DBEAFE] px-2.5 py-0.5 caption-3 text-[#1E3A8A]">
                  {data?.pending_reservations.length ?? 0}
                </span>
              </h2>
              <span className="caption-4 text-slate-500">10 min SLA</span>
            </div>

            {!data || data.pending_reservations.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#1E3A8A]/30 bg-[#F4FAF8] p-10 text-center body-6 text-slate-600">
                No pending holds. New student reservations appear here live via SSE.
              </div>
            ) : (
              <div className="space-y-3">
                {data.pending_reservations.map(res => (
                  <div key={res.id} className="animate-pop-in rounded-xl border border-[#1E3A8A]/25 bg-[#F4FAF8] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="mb-1 flex flex-wrap items-center gap-2">
                          <span className="title-3 text-slate-900">
                            {res.item_name ?? `Hold #RB ${res.id}`}
                          </span>
                          <span className="rounded-full border border-[#1E3A8A] bg-[#DBEAFE] px-2.5 py-0.5 caption-3 text-[#1E3A8A]">
                            Qty {res.quantity}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 caption-3 ${
                              res.payment_status === 'paid'
                                ? 'bg-emerald-700 text-white'
                                : 'border border-amber-700 bg-amber-50 text-amber-900'
                            }`}
                          >
                            {res.payment_status === 'paid' ? 'Paid UPI' : 'Collect Cash/UPI'}
                          </span>
                        </div>
                        <div className="caption-1 text-slate-700">
                          Hold #RB {res.id} · {res.student_name ?? `Student #${res.student_id}`}
                          {res.total_price ? ` · ₹${res.total_price}` : ''}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-3 caption-4 text-slate-600">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5 text-[#FC8019]" />
                            Pickup by {new Date(res.pickup_deadline).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          <span className="inline-flex items-center gap-1 font-semibold text-[#1E3A8A]">
                            <KeyRound className="h-3.5 w-3.5" />
                            Customer holds 4-digit PIN
                          </span>
                        </div>
                      </div>

                      {rejectId === res.id ? null : (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={actionId === res.id}
                            onClick={() => handleConfirm(res.id)}
                            className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-4 py-2 button-sm text-white shadow-[2px_2px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5 active:translate-y-px disabled:opacity-50"
                          >
                            <Check className="h-4 w-4" />
                            Confirm
                          </button>
                          <button
                            type="button"
                            disabled={actionId === res.id}
                            onClick={() => setRejectId(res.id)}
                            className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-700 bg-white px-4 py-2 button-sm text-rose-700 transition-colors duration-300 hover:bg-rose-50 disabled:opacity-50"
                          >
                            <X className="h-4 w-4" />
                            Reject
                          </button>
                        </div>
                      )}
                    </div>

                    {rejectId === res.id && (
                      <div className="animate-reveal-down mt-3 rounded-xl border border-rose-700/40 bg-white p-3.5">
                        <div className="mb-2.5 flex items-center gap-1.5 body-4 text-rose-700">
                          <AlertCircle className="h-4 w-4" />
                          Select rejection reason
                        </div>
                        <div className="flex flex-wrap items-center gap-2.5">
                          <select
                            value={rejectReason}
                            onChange={e => setRejectReason(e.target.value)}
                            className="rounded-xl border border-[#1E3A8A]/30 bg-[#F4FAF8] px-3 py-2 body-6 text-slate-900 focus:outline-none"
                          >
                            {REJECT_REASONS.map(r => (
                              <option key={r.value} value={r.value}>
                                {r.label}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={actionId === res.id}
                            onClick={() => handleReject(res.id)}
                            className="rounded-xl border border-rose-900 bg-rose-600 px-4 py-2 button-sm text-white hover:bg-rose-700 disabled:opacity-50"
                          >
                            Confirm Rejection
                          </button>
                          <button
                            type="button"
                            onClick={() => setRejectId(null)}
                            className="rounded-xl px-3 py-2 button-sm text-slate-600 hover:bg-slate-100"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* ── Right Column ─────────────────────────────────────────────── */}
          <div className="space-y-6">
            {/* Confirmed — awaiting pickup */}
            <section className="rounded-2xl border border-[#1E3A8A] bg-white p-6 shadow-[3px_3px_0px_#1E3A8A]">
              <h2 className="mb-5 flex items-center gap-2.5 title-2 text-[#1E3A8A]">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-700 bg-emerald-50 text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" />
                </span>
                Confirmed Holds · Awaiting Pickup
                <span className="rounded-full border border-emerald-700 bg-emerald-50 px-2.5 py-0.5 caption-3 text-emerald-800">
                  {data?.confirmed_reservations.length ?? 0}
                </span>
              </h2>

              {!data || data.confirmed_reservations.length === 0 ? (
                <p className="body-6 text-slate-600">No holds confirmed yet.</p>
              ) : (
                <div className="space-y-3">
                  {data.confirmed_reservations.map(r => (
                    <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E3A8A]/25 bg-[#F4FAF8] px-4 py-3.5">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="title-4 text-slate-900">
                            {r.item_name ?? `Hold #RB ${r.id}`} (×{r.quantity})
                          </span>
                          <span className="rounded-md border border-[#1E3A8A]/40 bg-white px-2 py-0.5 caption-4 text-[#1E3A8A]">
                            Ask student for 4-digit PIN
                          </span>
                        </div>
                        <span className="caption-2 text-slate-600">
                          {r.student_name ?? `Student #${r.student_id}`} · {r.payment_status === 'paid' ? 'Paid UPI' : r.payment_status}
                          {r.total_price ? ` · ₹${r.total_price}` : ''}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={4}
                          value={pinInputs[r.id] ?? ''}
                          onChange={e =>
                            setPinInputs(prev => ({
                              ...prev,
                              [r.id]: e.target.value.replace(/\D/g, '').slice(0, 4),
                            }))
                          }
                          placeholder="4-digit PIN"
                          aria-label={`Pickup PIN for order ${r.id}`}
                          className="w-28 min-h-[44px] rounded-xl border border-[#1E3A8A] bg-white px-3 py-2 text-center body-5 font-semibold text-[#1E3A8A] tabular-nums placeholder-slate-400 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={actionId === r.id}
                          onClick={() => void handleComplete(r.id)}
                          className="min-h-[44px] rounded-xl border border-[#1E3A8A] bg-[#DBEAFE] px-4 py-2 button-sm text-[#1E3A8A] shadow-[2px_2px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5 active:translate-y-px disabled:opacity-50"
                        >
                          Verify PIN &amp; Complete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Active deals */}
            <section className="rounded-2xl border border-[#1E3A8A] bg-white p-6 shadow-[3px_3px_0px_#1E3A8A]">
              <h2 className="mb-5 flex items-center gap-2.5 title-2 text-[#1E3A8A]">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E3A8A] bg-[#DBEAFE] text-[#1E3A8A]">
                  <Sparkles className="h-4 w-4" />
                </span>
                Live Deals in Student Feed
                <span className="rounded-full bg-[#F4FAF8] px-2.5 py-0.5 caption-3 text-[#1E3A8A]">
                  {data?.active_deals.length ?? 0}
                </span>
              </h2>

              {!data || data.active_deals.length === 0 ? (
                <p className="body-6 text-slate-600">
                  No active deals. Click Post Surplus above to publish unsold portions immediately.
                </p>
              ) : (
                <div className="space-y-3">
                  {data.active_deals.map(deal => {
                    const basePrice = deal.item?.base_price
                    const discounted =
                      basePrice !== undefined ? Math.round(basePrice * (1 - deal.discount_pct / 100)) : null
                    return (
                      <div key={deal.id} className="flex items-center justify-between gap-3 rounded-xl border border-[#1E3A8A]/20 bg-[#F4FAF8] px-4 py-3.5">
                        <div>
                          <span className="title-4 text-slate-900">{deal.item?.name ?? 'Surplus Package'}</span>
                          <div className="mt-1 flex items-center gap-2 caption-2 text-slate-600">
                            {discounted !== null && (
                              <>
                                <span className="font-semibold text-[#1E3A8A]">₹{discounted}</span>
                                <span>·</span>
                              </>
                            )}
                            <span>{deal.discount_pct}% off</span>
                            <span>·</span>
                            <span className="flex items-center gap-1 text-[#FC8019]">
                              <Sparkles className="h-3 w-3" />
                              AI pricing
                            </span>
                          </div>
                        </div>
                        <span className="rounded-full border border-emerald-700 bg-emerald-50 px-3 py-1 caption-3 uppercase text-emerald-800">
                          Active
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>

            {/* Reliability */}
            <section className="rounded-2xl border border-[#1E3A8A] bg-white p-6 shadow-[3px_3px_0px_#1E3A8A]">
              <h2 className="mb-3 flex items-center gap-2.5 title-2 text-[#1E3A8A]">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-700 bg-emerald-50 text-emerald-700">
                  <Shield className="h-4 w-4" />
                </span>
                Partner Reliability Score
              </h2>
              <div className="heading-2 text-[#1E3A8A]">
                {Math.round((data?.restaurant.reliability_score ?? 0.95) * 100)}%
              </div>
              <p className="body-6 mt-2 text-slate-600">
                Kitchens below 80% are deprioritised in student feed ranking. Reject with valid reason codes to maintain your score.
              </p>
            </section>
          </div>
        </div>
      </main>
    </div>
  )
}
