/**
 * DemoConsole — isolated evaluator walkthrough controller at route "/demo".
 *
 * Unified Oddit-inspired pale-mint canvas (#F4FAF8) + cobalt #1E3A8A borders,
 * hard offset shadows, floating pill controls, BrandLogo, and #FC8019 / #DBEAFE CTAs.
 *
 * Zero emojis. Zero external brand mentions. Strict TypeScript.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  AlertCircle,
  Bell,
  CheckCircle2,
  ExternalLink,
  Play,
  Radio,
  RefreshCw,
  Server,
  Utensils,
  XCircle,
} from 'lucide-react'
import { api, type FlashDeal } from '../lib/api'
import { API_BASE } from '../lib/constants'
import { useSSE, type SSEEvent } from '../hooks/useSSE'
import { BrandLogo } from '../components/BrandLogo'

type ScenarioKey = 'A' | 'B' | 'C'

interface ScenarioSpec {
  key: ScenarioKey
  badge: string
  title: string
  subtitle: string
  restaurant: string
  partnerHint: string
  item: string
  priceLine: string
  windowMin: number
  steps: string[]
  accent: 'orange' | 'blue' | 'rose'
}

interface TriggerResponse {
  status: string
  scenario: string
  name: string | null
  deal_id: number
  restaurant: string | null
  item: string | null
  discount_pct: number
  reasoning: string
  offline_cached: boolean
}

interface TelemetryEntry {
  id: number
  timestamp: string
  eventType: string
  summary: string
  latencyMs: number | null
}

const SCENARIOS: ScenarioSpec[] = [
  {
    key: 'A',
    badge: 'Scenario A · Core Loop',
    title: 'Lunch Rescue · Biryani Paradise',
    subtitle: 'Triggers post lunch surplus deal and pushes new_deal over SSE.',
    restaurant: 'Biryani Paradise (#5)',
    partnerHint: 'Select Biryani Paradise in /partner',
    item: 'Hyderabadi Chicken Biryani (8 portions)',
    priceLine: '51% off · ₹175 to ₹86',
    windowMin: 45,
    accent: 'orange',
    steps: [
      'Click Trigger Scenario A below.',
      'Observe the card appear live on / (Student App).',
      'Tap Reserve Hold on /, then Confirm & Mark Picked Up in /partner.',
    ],
  },
  {
    key: 'B',
    badge: 'Scenario B · Break Bell',
    title: 'Evening Snack Bell · Meenakshi Bhavan',
    subtitle: 'Broadcasts break_bell event to fire the student Break Bell toast and banner.',
    restaurant: 'Meenakshi Bhavan Darshini (#3)',
    partnerHint: 'Select Meenakshi Bhavan in /partner',
    item: 'Idli Vada Combo (15 portions)',
    priceLine: '38% off · ₹45 to ₹28',
    windowMin: 30,
    accent: 'blue',
    steps: [
      'Click Trigger Scenario B below.',
      'Observe Break Bell toast or banner fire instantly on /.',
      'Click View Deals to jump straight to the active feed.',
    ],
  },
  {
    key: 'C',
    badge: 'Scenario C · Stockout Exception',
    title: 'Counter Rejection · Sri Venkateshwara',
    subtitle: 'Publishes deal C so evaluator can test merchant counter rejection and reason codes.',
    restaurant: 'Sri Venkateshwara Grand (#2)',
    partnerHint: 'Select Sri Venkateshwara Grand in /partner',
    item: 'Executive Veg Meals (4 portions)',
    priceLine: '45% off · ₹110 to ₹61',
    windowMin: 35,
    accent: 'rose',
    steps: [
      'Click Trigger Scenario C and reserve Executive Veg Meals on /.',
      'Switch to /partner (Sri Venkateshwara Grand) and click Reject.',
      'Choose item_unavailable and verify instant rejection alert on /.',
    ],
  },
]

function summarizeEvent(ev: SSEEvent): string {
  switch (ev.type) {
    case 'connected':
      return `SSE handshake confirmed (student #${ev.student_id ?? 1})`
    case 'new_deal':
      return `new_deal #${ev.deal.id}: ${ev.deal.item?.name ?? 'Item'} (${ev.deal.discount_pct}% off)`
    case 'break_bell':
      return `break_bell broadcast: ${ev.deal_count} deal(s) active`
    case 'new_reservation':
      return `new_reservation #RB ${ev.reservation.id}`
    case 'reservation_update':
      return `reservation_update #RB ${ev.reservation.id} -> ${ev.reservation.status}`
    default:
      return `event received (${ev.type})`
  }
}

export function DemoConsole() {
  const [health, setHealth] = useState<{ status: string; env: string } | null>(null)
  const [healthError, setHealthError] = useState<string | null>(null)
  const [activeDeals, setActiveDeals] = useState<FlashDeal[]>([])
  const [loadingSnapshot, setLoadingSnapshot] = useState(true)

  const [triggeringKey, setTriggeringKey] = useState<ScenarioKey | null>(null)
  const [lastResult, setLastResult] = useState<TriggerResponse | null>(null)
  const [triggerError, setTriggerError] = useState<string | null>(null)
  const [logs, setLogs] = useState<TelemetryEntry[]>([])

  const triggerStartMsRef = useRef<number | null>(null)
  const logSeqRef = useRef<number>(1)

  const appendLog = useCallback((eventType: string, summary: string, latencyMs: number | null) => {
    const entry: TelemetryEntry = {
      id: logSeqRef.current++,
      timestamp: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      eventType,
      summary,
      latencyMs,
    }
    setLogs(prev => [entry, ...prev].slice(0, 12))
  }, [])

  const refreshSnapshot = useCallback(async () => {
    try {
      setLoadingSnapshot(true)
      setHealthError(null)
      const [healthRes, dealsRes] = await Promise.all([
        fetch(`${API_BASE}/`).then(async r => {
          if (!r.ok) throw new Error(`Health check HTTP ${r.status}`)
          return (await r.json()) as { status: string; env: string }
        }),
        api.getDeals(),
      ])
      setHealth(healthRes)
      setActiveDeals(dealsRes)
    } catch (err: unknown) {
      setHealth(null)
      setHealthError(err instanceof Error ? err.message : 'Unable to reach backend API')
    } finally {
      setLoadingSnapshot(false)
    }
  }, [])

  useEffect(() => {
    void refreshSnapshot()
  }, [refreshSnapshot])

  const { status: sseStatus, reconnect } = useSSE<SSEEvent>(`${API_BASE}/sse/student/1`, {
    onMessage: event => {
      const nowMs = performance.now()
      const latency =
        triggerStartMsRef.current !== null &&
        (event.type === 'new_deal' || event.type === 'break_bell')
          ? Math.round(nowMs - triggerStartMsRef.current)
          : null

      if (latency !== null) {
        triggerStartMsRef.current = null
      }

      appendLog(event.type, summarizeEvent(event), latency)

      if (event.type === 'new_deal' || event.type === 'break_bell') {
        void api.getDeals().then(setActiveDeals).catch(() => {})
      }
    },
  })

  const handleTrigger = async (key: ScenarioKey) => {
    try {
      setTriggeringKey(key)
      setTriggerError(null)
      triggerStartMsRef.current = performance.now()

      const resp = await fetch(`${API_BASE}/demo/trigger-scenario/${key}`, {
        method: 'POST',
      })

      if (!resp.ok) {
        let detail = `Scenario ${key} failed with HTTP ${resp.status}`
        try {
          const errJson = (await resp.json()) as { detail?: string }
          if (errJson.detail) detail = errJson.detail
        } catch {
          // ignore non-JSON body
        }
        throw new Error(detail)
      }

      const data = (await resp.json()) as TriggerResponse
      setLastResult(data)
      appendLog(`trigger_${key}`, `Dispatched ${data.item ?? `Scenario ${key}`} (Deal #${data.deal_id})`, null)
      const updatedDeals = await api.getDeals()
      setActiveDeals(updatedDeals)
    } catch (err: unknown) {
      triggerStartMsRef.current = null
      setTriggerError(err instanceof Error ? err.message : 'Failed to trigger scenario')
    } finally {
      setTriggeringKey(null)
    }
  }

  const sseBadgeCls =
    sseStatus === 'live'
      ? 'border-emerald-700 bg-emerald-50 text-emerald-800'
      : sseStatus === 'reconnecting'
      ? 'border-amber-700 bg-amber-50 text-amber-800'
      : 'border-rose-700 bg-rose-50 text-rose-800'

  return (
    <div className="min-h-screen bg-[#F4FAF8] text-slate-900 font-sans">
      {/* Oddit-style Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-[#1E3A8A]/20 bg-[#F4FAF8]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 sm:px-6 py-4">
          <BrandLogo subtitle="Evaluation Console" />

          {/* Floating White Pill Status & Sync Bar */}
          <div className="flex items-center gap-2 rounded-full border border-[#1E3A8A] bg-white px-3 py-1.5 shadow-[2px_2px_0px_#1E3A8A]">
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 caption-3 uppercase ${sseBadgeCls}`}>
              <span
                className={`h-2 w-2 rounded-full ${
                  sseStatus === 'live' ? 'bg-emerald-600 animate-pulse' : 'bg-amber-600'
                }`}
              />
              SSE {sseStatus}
            </span>

            <button
              type="button"
              onClick={() => {
                void refreshSnapshot()
                reconnect()
              }}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#1E3A8A]/25 bg-[#F4FAF8] px-3 py-1 button-sm text-[#1E3A8A] transition-colors hover:bg-[#DBEAFE]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingSnapshot ? 'animate-spin' : ''}`} />
              Sync Telemetry
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              to="/"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-4 py-2 button-sm text-white shadow-[2px_2px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Student App
            </Link>
            <Link
              to="/partner"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#1E3A8A] bg-[#DBEAFE] px-4 py-2 button-sm text-[#1E3A8A] shadow-[2px_2px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Partner POS
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 sm:px-6 py-8">
        {/* Editorial Heading */}
        <div>
          <h1 className="heading-3 max-w-[680px] bg-gradient-to-r from-[#000000] to-[#666666] bg-clip-text text-transparent">
            Deterministic Rescue Scenarios
          </h1>
          <p className="body-2 mt-2 max-w-[680px] text-slate-700">
            Open / (Student App) in Tab 1 and /partner (Partner POS) in Tab 2, then trigger pre cached surplus scenarios below over live SSE.
          </p>
        </div>

        {/* Backend status alerts */}
        {healthError && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-700 bg-rose-50 px-4 py-3 body-5 text-rose-900 shadow-[3px_3px_0px_#BE123C]">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-rose-700 shrink-0" />
              <span>
                Backend unreachable at <code>{API_BASE}</code> ({healthError}). Start FastAPI or verify the URL.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void refreshSnapshot()}
              className="shrink-0 rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-4 py-1.5 button-sm text-white shadow-[2px_2px_0px_#1E3A8A]"
            >
              Retry
            </button>
          </div>
        )}

        {health && health.env !== 'development' && (
          <div className="flex items-center gap-2 rounded-2xl border border-amber-700 bg-amber-50 px-4 py-3 body-5 text-amber-900 shadow-[3px_3px_0px_#B45309]">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              Backend reports <code>ENVIRONMENT={health.env}</code>. Scenario triggers require <code>ENVIRONMENT=development</code>.
            </span>
          </div>
        )}

        {triggerError && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-700 bg-rose-50 px-4 py-3 body-5 text-rose-900">
            <div className="flex items-center gap-2">
              <XCircle className="h-4 w-4 text-rose-700 shrink-0" />
              <span>{triggerError}</span>
            </div>
            <button type="button" onClick={() => setTriggerError(null)} className="button-sm hover:underline">
              Dismiss
            </button>
          </div>
        )}

        {/* Three Scenario Trigger Cards */}
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {SCENARIOS.map(s => {
            const isTriggering = triggeringKey === s.key
            const Icon = s.key === 'B' ? Bell : s.key === 'C' ? XCircle : Utensils

            const badgeCls =
              s.accent === 'orange'
                ? 'border-[#1E3A8A] bg-orange-50 text-[#FC8019]'
                : s.accent === 'blue'
                ? 'border-[#1E3A8A] bg-[#DBEAFE] text-[#1E3A8A]'
                : 'border-rose-700 bg-rose-50 text-rose-700'

            const btnCls =
              s.accent === 'orange'
                ? 'border-[#1E3A8A] bg-[#FC8019] text-white hover:bg-[#E67312]'
                : s.accent === 'blue'
                ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white hover:bg-blue-900'
                : 'border-[#1E3A8A] bg-rose-600 text-white hover:bg-rose-700'

            return (
              <div
                key={s.key}
                className="flex flex-col justify-between rounded-2xl border border-[#1E3A8A] bg-white p-6 shadow-[3px_3px_0px_#1E3A8A] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-1"
              >
                <div>
                  <div className="mb-4 flex items-center justify-between gap-2">
                    <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 caption-3 uppercase ${badgeCls}`}>
                      <Icon className="h-3.5 w-3.5" />
                      {s.badge}
                    </span>
                    <span className="caption-4 text-slate-500">{s.windowMin} min TTL</span>
                  </div>

                  <h2 className="title-1 text-slate-900">{s.title}</h2>
                  <p className="body-6 mt-1.5 text-slate-600">{s.subtitle}</p>

                  <div className="mt-4 space-y-2 rounded-xl border border-[#1E3A8A]/20 bg-[#F4FAF8] p-3.5 body-6">
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Item</span>
                      <span className="text-right font-semibold text-slate-900">{s.item}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Pricing</span>
                      <span className="font-semibold text-emerald-700">{s.priceLine}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Merchant</span>
                      <span className="text-right font-medium text-[#1E3A8A]">{s.partnerHint}</span>
                    </div>
                  </div>

                  <ol className="mt-4 list-inside list-decimal space-y-1.5 caption-2 text-slate-600">
                    {s.steps.map(step => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                </div>

                <button
                  type="button"
                  disabled={triggeringKey !== null}
                  onClick={() => void handleTrigger(s.key)}
                  className={`mt-6 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 button-sm shadow-[2px_2px_0px_#1E3A8A] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 active:translate-y-px disabled:opacity-50 ${btnCls}`}
                >
                  {isTriggering ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <Play className="h-4 w-4 fill-current" />
                  )}
                  <span>{isTriggering ? `Triggering Scenario ${s.key}...` : `Trigger Scenario ${s.key}`}</span>
                </button>
              </div>
            )
          })}
        </section>

        {/* Execution Output + Real-Time Telemetry */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Last execution & backend snapshot */}
          <div className="space-y-4 rounded-2xl border border-[#1E3A8A] bg-white p-6 shadow-[3px_3px_0px_#1E3A8A]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2.5 title-2 text-[#1E3A8A]">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E3A8A] bg-[#DBEAFE] text-[#1E3A8A]">
                  <Server className="h-4 w-4" />
                </span>
                Backend Inspector
              </h2>
              <span className="caption-4 font-mono text-slate-500">{API_BASE}</span>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-[#1E3A8A]/20 bg-[#F4FAF8] p-3 text-center">
                <div className="caption-4 uppercase tracking-wider text-slate-500">API</div>
                <div className={`title-3 mt-1 uppercase ${health?.status === 'ok' ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {health?.status ?? 'Offline'}
                </div>
              </div>
              <div className="rounded-xl border border-[#1E3A8A]/20 bg-[#F4FAF8] p-3 text-center">
                <div className="caption-4 uppercase tracking-wider text-slate-500">Env</div>
                <div className="title-3 mt-1 text-slate-900">{health?.env ?? 'Unknown'}</div>
              </div>
              <div className="rounded-xl border border-[#1E3A8A]/20 bg-[#F4FAF8] p-3 text-center">
                <div className="caption-4 uppercase tracking-wider text-slate-500">Live Deals</div>
                <div className="title-3 mt-1 text-[#FC8019]">{activeDeals.length}</div>
              </div>
            </div>

            {lastResult ? (
              <div className="animate-pop-in space-y-2 rounded-xl border border-emerald-700 bg-emerald-50 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 title-4 text-emerald-900">
                    <CheckCircle2 className="h-4 w-4" />
                    Last Execution: {lastResult.name ?? lastResult.scenario}
                  </span>
                  <span className="rounded-full border border-emerald-800 bg-emerald-700 px-2.5 py-0.5 caption-3 text-white">
                    Deal #{lastResult.deal_id} · {lastResult.discount_pct}% OFF
                  </span>
                </div>
                <div className="body-5 text-slate-900">
                  {lastResult.restaurant} · {lastResult.item}
                </div>
                <p className="caption-2 text-slate-700">
                  Gemini Rationale: &ldquo;{lastResult.reasoning}&rdquo;
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[#1E3A8A]/30 bg-[#F4FAF8] p-6 text-center body-6 text-slate-600">
                No scenario triggered in this session yet. Click Scenario A, B, or C above to inspect payload telemetry.
              </div>
            )}
          </div>

          {/* Live SSE Telemetry Stream */}
          <div className="flex flex-col rounded-2xl border border-[#1E3A8A] bg-white p-6 shadow-[3px_3px_0px_#1E3A8A]">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="flex items-center gap-2.5 title-2 text-[#1E3A8A]">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-700 bg-emerald-50 text-emerald-700">
                  <Activity className="h-4 w-4" />
                </span>
                Live SSE Telemetry
              </h2>
              <span className="flex items-center gap-1.5 caption-4 text-slate-600">
                <Radio className="h-3.5 w-3.5 text-emerald-600" />
                /sse/student/1
              </span>
            </div>

            {logs.length === 0 ? (
              <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-[#1E3A8A]/30 bg-[#F4FAF8] p-6 text-center body-6 text-slate-600">
                Awaiting SSE frames from backend event dispatcher...
              </div>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {logs.map(entry => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#1E3A8A]/20 bg-[#F4FAF8] px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono caption-4 text-slate-500">{entry.timestamp}</span>
                        <span className="rounded-md border border-[#1E3A8A]/30 bg-[#DBEAFE] px-2 py-0.5 font-mono caption-3 text-[#1E3A8A]">
                          {entry.eventType}
                        </span>
                      </div>
                      <div className="mt-1 truncate body-6 text-slate-900">{entry.summary}</div>
                    </div>
                    {entry.latencyMs !== null && (
                      <span className="shrink-0 rounded-full border border-emerald-700 bg-emerald-50 px-2.5 py-0.5 font-mono caption-3 text-emerald-800">
                        {entry.latencyMs} ms
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  )
}
