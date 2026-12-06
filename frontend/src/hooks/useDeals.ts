import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type FlashDeal, type Reservation } from '../lib/api'
import { API_BASE } from '../lib/constants'
import { useSSE, type SSEConnectionStatus, type SSEEvent } from './useSSE'

export interface UseDealsOptions {
  studentId?: number | null
  enabled?: boolean
  autoFilterExpired?: boolean
  onBreakBell?: (deals: FlashDeal[]) => void
  onReservationUpdate?: (reservation: Reservation) => void
  onReconnectSync?: () => void
}

export interface UseDealsReturn {
  deals: FlashDeal[]
  loading: boolean
  error: string | null
  connectionStatus: SSEConnectionStatus
  refreshDeals: () => Promise<void>
}

/**
 * Custom React hook that loads active deals on mount and subscribes to
 * a single authenticated SSE stream for deals, break bells, and reservation updates.
 */
export function useDeals(options: UseDealsOptions = {}): UseDealsReturn {
  const {
    studentId = null,
    enabled = true,
    autoFilterExpired = true,
    onBreakBell,
    onReservationUpdate,
    onReconnectSync,
  } = options

  const [deals, setDeals] = useState<FlashDeal[]>([])
  const [loading, setLoading] = useState<boolean>(enabled)
  const [error, setError] = useState<string | null>(null)

  const onBreakBellRef = useRef(onBreakBell)
  const onReservationUpdateRef = useRef(onReservationUpdate)
  const onReconnectSyncRef = useRef(onReconnectSync)

  useEffect(() => {
    onBreakBellRef.current = onBreakBell
    onReservationUpdateRef.current = onReservationUpdate
    onReconnectSyncRef.current = onReconnectSync
  }, [onBreakBell, onReservationUpdate, onReconnectSync])

  const fetchDeals = useCallback(async () => {
    if (!enabled) return
    try {
      setLoading(true)
      setError(null)
      const data = await api.getDeals()
      setDeals(data)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch flash deals'
      setError(msg)
    } finally {
      setLoading(false)
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    const timer = setTimeout(() => {
      void fetchDeals()
    }, 0)
    return () => clearTimeout(timer)
  }, [enabled, fetchDeals])

  const sseUrl = enabled && studentId ? `${API_BASE}/sse/student` : null

  const handleSSEOpen = useCallback(() => {
    void fetchDeals()
    onReconnectSyncRef.current?.()
  }, [fetchDeals])

  const handleSSEMessage = useCallback((event: SSEEvent) => {
    if (event.type === 'new_deal') {
      const newDeal = event.deal
      setDeals((prev) => {
        const exists = prev.some((d) => d.id === newDeal.id)
        if (exists) {
          return prev.map((d) => (d.id === newDeal.id ? newDeal : d))
        }
        return [newDeal, ...prev]
      })
    } else if (event.type === 'break_bell') {
      const incomingDeals = event.deals
      setDeals((prev) => {
        const existingIds = new Set(prev.map((d) => d.id))
        const brandNew = incomingDeals.filter((d) => !existingIds.has(d.id))
        return [...brandNew, ...prev]
      })
      onBreakBellRef.current?.(incomingDeals)
    } else if (event.type === 'reservation_update') {
      onReservationUpdateRef.current?.(event.reservation)
    }
  }, [])

  const { status: connectionStatus } = useSSE<SSEEvent>(sseUrl, {
    enabled: Boolean(enabled && studentId),
    onOpen: handleSSEOpen,
    onMessage: handleSSEMessage,
  })

  useEffect(() => {
    if (!autoFilterExpired || !enabled) return

    const interval = setInterval(() => {
      const now = Date.now()
      setDeals((prev) =>
        prev.filter((d) => new Date(d.deal_window_end).getTime() > now),
      )
    }, 5000)

    return () => clearInterval(interval)
  }, [autoFilterExpired, enabled])

  return {
    deals,
    loading,
    error,
    connectionStatus,
    refreshDeals: fetchDeals,
  }
}
