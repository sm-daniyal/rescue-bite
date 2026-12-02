/**
 * PartnerTerminal — the restaurant merchant POS page at route "/partner".
 *
 * Unified Oddit-inspired pale-mint canvas (#F4FAF8) + cobalt #1E3A8A borders,
 * hard offset shadows, floating pill controls, BrandLogo, and #FC8019 / #DBEAFE CTAs.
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
} from 'lucide-react'
import { api, type DashboardData, type Reservation } from '../lib/api'
import { API_BASE } from '../lib/constants'
import { useSSE } from '../hooks/useSSE'
import { BrandLogo } from '../components/BrandLogo'

const RESTAURANTS = [
  { id: 1, name: 'Hotel Samrat Ashok',       cuisine: 'South Indian' },
  { id: 2, name: 'Sri Venkateshwara Grand',   cuisine: 'South Indian' },
  { id: 3, name: 'Meenakshi Bhavan Darshini', cuisine: 'Darshini'     },
  { id: 4, name: 'Hotel Jewel Rock',          cuisine: 'North Indian' },
  { id: 5, name: 'Biryani Paradise',          cuisine: 'North Indian' },
  { id: 6, name: 'Udupi Sri Krishna Sagar',   cuisine: 'South Indian' },
  { id: 7, name: 'Sri Guru Darshini',         cuisine: 'Darshini'     },
  { id: 8, name: 'Malnad Kitchen',            cuisine: 'South Indian' },
]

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
  const [restaurantId, setRestaurantId] = useState(5)
  const [data, setData]                 = useState<DashboardData | null>(null)
  const [loading, setLoading]           = useState(true)
  const [fetchError, setFetchError]     = useState<string | null>(null)
  const [actionId, setActionId]         = useState<number | null>(null)
  const [rejectId, setRejectId]         = useState<number | null>(null)
  const [rejectReason, setRejectReason] = useState('item_unavailable')
  const [flash, setFlash]               = useState<{ text: string; ok: boolean } | null>(null)

  const notify = (text: string, ok = true) => {
    setFlash({ text, ok })
    setTimeout(() => setFlash(null), 4000)
  }

  const load = useCallback(async (id: number) => {
    try {
      setLoading(true)
      setFetchError(null)
      setData(await api.getRestaurantDashboard(id))
    } catch (e: unknown) {
      setFetchError(e instanceof Error ? e.message : 'Unable to connect to merchant API')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load(restaurantId)
  }, [restaurantId, load])

  const { status: sseStatus } = useSSE(`${API_BASE}/sse/restaurant/${restaurantId}`, {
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
        notify(`New hold #RB ${r.id} arrived`)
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
    try {
      setActionId(id)
      await api.completeReservation(id)
      setData(prev =>
        prev ? { ...prev, confirmed_reservations: prev.confirmed_reservations.filter(r => r.id !== id) } : prev,
      )
      notify(`Hold #RB ${id} marked complete`)
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Complete failed', false)
    } finally {
      setActionId(null)
    }
  }

  const restaurant = RESTAURANTS.find(r => r.id === restaurantId)

  return (
    <div className="min-h-screen bg-[#F4FAF8] text-slate-900 font-sans">
      {/* Oddit-style Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-[#1E3A8A]/20 bg-[#F4FAF8]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 sm:px-6 py-4">
          <BrandLogo subtitle="Partner Terminal" />

          {/* Floating White Pill Control Bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-full border border-[#1E3A8A] bg-white px-3 py-1.5 shadow-[2px_2px_0px_#1E3A8A]">
            <StatusBadge status={sseStatus} />

            <select
              value={restaurantId}
              onChange={e => setRestaurantId(Number(e.target.value))}
              aria-label="Select partner restaurant"
              className="min-h-[36px] rounded-full border border-[#1E3A8A]/25 bg-[#F4FAF8] px-3 py-1 body-5 text-[#1E3A8A] focus:border-[#1E3A8A] focus:outline-none"
            >
              {RESTAURANTS.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name} · {r.cuisine}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => load(restaurantId)}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[#1E3A8A] bg-white text-[#1E3A8A] transition-colors hover:bg-[#DBEAFE]"
              title="Refresh dashboard"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              to="/"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#1E3A8A] bg-[#DBEAFE] px-4 py-2 button-sm text-[#1E3A8A] shadow-[2px_2px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Student App
            </Link>
            <Link
              to="/demo"
              className="inline-flex min-h-[42px] items-center rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-4 py-2 button-sm text-white shadow-[2px_2px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5"
            >
              Demo Console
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
                  {restaurant?.cuisine}
                </span>
              </div>
              <p className="body-6 mt-1 text-slate-600">
                Confirm incoming student holds within 10 minutes. Counter pay via Cash or UPI.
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
                        <div className="mb-1.5 flex items-center gap-2.5">
                          <span className="title-3 text-slate-900">Hold #RB {res.id}</span>
                          <span className="rounded-full border border-[#1E3A8A] bg-[#DBEAFE] px-2.5 py-0.5 caption-3 text-[#1E3A8A]">
                            Qty {res.quantity}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 caption-1 text-slate-600">
                          <Clock className="h-3.5 w-3.5 text-[#FC8019]" />
                          Pickup by {new Date(res.pickup_deadline).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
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

                    {/* Inline rejection reason */}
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
                    <div key={r.id} className="flex items-center justify-between gap-3 rounded-xl border border-[#1E3A8A]/25 bg-[#F4FAF8] px-4 py-3.5">
                      <div>
                        <div className="flex items-center gap-2.5">
                          <span className="title-4 text-slate-900">Hold #RB {r.id}</span>
                          <span className="rounded-full bg-emerald-700 px-2.5 py-0.5 caption-3 text-white">
                            Confirmed
                          </span>
                        </div>
                        <span className="caption-2 text-slate-600">Counter pay · Cash or UPI</span>
                      </div>
                      <button
                        type="button"
                        disabled={actionId === r.id}
                        onClick={() => handleComplete(r.id)}
                        className="min-h-[44px] rounded-xl border border-[#1E3A8A] bg-[#DBEAFE] px-4 py-2 button-sm text-[#1E3A8A] shadow-[2px_2px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5 active:translate-y-px disabled:opacity-50"
                      >
                        Mark Picked Up
                      </button>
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
                  No active deals. Deals publish automatically from the surplus engine.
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
