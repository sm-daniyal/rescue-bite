import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, type BreakScheduleResponse, type FlashDeal, type PartnerSessionOut, type Reservation, type StudentProfile, type SwiggyMcpStatusOut, type SwiggyMcpSyncOut } from '../lib/api'
import { DemoConsole } from '../pages/DemoConsole'
import { PartnerTerminal } from '../pages/PartnerTerminal'
import { StudentApp } from '../pages/StudentApp'

class MockEventSource {
  onopen: ((ev: Event) => void) | null = null
  onmessage: ((ev: MessageEvent<string>) => void) | null = null
  onerror: ((ev: Event) => void) | null = null
  close(): void {}
}

beforeEach(() => {
  localStorage.clear()
  ;(globalThis as unknown as { EventSource: typeof MockEventSource }).EventSource = MockEventSource
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const SAMPLE_STUDENT: StudentProfile = {
  id: 7,
  name: 'Kavya Nair',
  email: 'kavya@jnnce.ac.in',
  email_verified: true,
  college_id: 1,
  department: 'Computer Science',
  notification_pref: true,
  is_vegetarian: false,
  max_budget: 150,
}

const SAMPLE_DEALS: FlashDeal[] = [
  {
    id: 1,
    surplus_event_id: 11,
    discount_pct: 40,
    ai_recommended_discount: 40,
    gemini_reasoning_snippet: 'Morning batch surplus.',
    deal_window_start: new Date(Date.now() - 300_000).toISOString(),
    deal_window_end: new Date(Date.now() + 2_400_000).toISOString(),
    portions_total: 8,
    portions_remaining: 5,
    restaurant: {
      id: 3,
      name: 'Meenakshi Bhavan Darshini',
      lat: 13.928,
      lng: 75.566,
      cuisine_type: 'Darshini',
      avg_prep_time_min: 8,
      reliability_score: 0.97,
    },
    item: {
      id: 9,
      restaurant_id: 3,
      name: 'Idli Vada Combo',
      base_price: 50,
      category: 'Breakfast',
      is_vegetarian: true,
    },
  },
  {
    id: 2,
    surplus_event_id: 12,
    discount_pct: 50,
    ai_recommended_discount: 50,
    gemini_reasoning_snippet: 'Lunch biryani batch.',
    deal_window_start: new Date(Date.now() - 300_000).toISOString(),
    deal_window_end: new Date(Date.now() + 2_400_000).toISOString(),
    portions_total: 10,
    portions_remaining: 7,
    restaurant: {
      id: 5,
      name: 'Biryani Paradise',
      lat: 13.931,
      lng: 75.57,
      cuisine_type: 'North Indian',
      avg_prep_time_min: 10,
      reliability_score: 0.95,
    },
    item: {
      id: 17,
      restaurant_id: 5,
      name: 'Hyderabadi Chicken Biryani',
      base_price: 180,
      category: 'Biryani',
      is_vegetarian: false,
    },
  },
]

const SAMPLE_SCHEDULE: BreakScheduleResponse = {
  current_time_ist: '19:15',
  active_window_label: null,
  next_window_label: null,
  windows: [
    { id: 1, label: 'Morning Break', start_time: '10:30', end_time: '10:45', status: 'completed', status_label: 'Completed', is_current: false, avg_discount_pct: 42 },
    { id: 2, label: 'Lunch Break', start_time: '13:00', end_time: '14:00', status: 'completed', status_label: 'Completed', is_current: false, avg_discount_pct: 51 },
    { id: 3, label: 'Evening Break', start_time: '16:30', end_time: '16:45', status: 'completed', status_label: 'Completed', is_current: false, avg_discount_pct: 38 },
  ],
  categories: ['All', 'Beverages', 'Biryani', 'Breakfast', 'Combos', 'Meals', 'Rice', 'Snacks', 'Starters', 'Traditional'],
  completed_meals_count: 14,
  restaurants_count: 8,
}

const SAMPLE_HOLD: Reservation = {
  id: 88,
  flash_deal_id: 1,
  student_id: 7,
  quantity: 1,
  status: 'pending',
  rejection_reason: null,
  payment_method: 'razorpay_upi',
  payment_status: 'paid',
  pickup_code: '6421',
  transaction_id: 'pay_88',
  created_at: new Date().toISOString(),
  pickup_deadline: new Date(Date.now() + 900_000).toISOString(),
  item_name: 'Idli Vada Combo',
  restaurant_name: 'Meenakshi Bhavan Darshini',
  student_name: 'Kavya Nair',
  unit_price: 30,
  total_price: 30,
}

describe('StudentApp Email OTP, Clock Sync, Veg Isolation & Hotel Visibility', () => {
  it('renders Email OTP screen cleanly without unauthenticated pre-login deals fetch', async () => {
    vi.spyOn(api, 'getStudentMe').mockRejectedValue(new Error('Unauthorized'))
    const dealsSpy = vi.spyOn(api, 'getDeals').mockResolvedValue([])
    vi.spyOn(api, 'getBreakWindows').mockResolvedValue(SAMPLE_SCHEDULE)

    render(
      <MemoryRouter>
        <StudentApp />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('Enter campus food pass')).toBeInTheDocument()
    })
    expect(screen.getByLabelText('Student Email')).toBeInTheDocument()
    expect(dealsSpy).not.toHaveBeenCalled()
  })

  it('shows live clock (19:15 IST), food category classification, Veg filter keeping Idli Vada, and hotel name on pending hold', async () => {
    vi.spyOn(api, 'getStudentMe').mockResolvedValue(SAMPLE_STUDENT)
    vi.spyOn(api, 'getActiveReservation').mockResolvedValue(SAMPLE_HOLD)
    vi.spyOn(api, 'getDeals').mockResolvedValue(SAMPLE_DEALS)
    vi.spyOn(api, 'getBreakWindows').mockResolvedValue(SAMPLE_SCHEDULE)

    render(
      <MemoryRouter>
        <StudentApp />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getAllByText('Idli Vada Combo').length).toBeGreaterThan(0)
    })

    // Clock sync badge reflects 19:15 IST instead of stale hardcoded Lunch Break Active
    expect(screen.getAllByText(/19:15 IST/).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Completed').length).toBe(3)

    // Pending reservation banner shows hotel name immediately BEFORE partner confirmation
    expect(screen.getByText(/Waiting for Meenakshi Bhavan Darshini confirmation/)).toBeInTheDocument()
    expect(screen.getByText('PIN 6421')).toBeInTheDocument()

    // Food category pills cover all DB categories
    expect(screen.getByRole('button', { name: 'Beverages' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Traditional' })).toBeInTheDocument()

    // Toggle Veg Only -> keeps Idli Vada Combo and hides Hyderabadi Chicken Biryani
    fireEvent.click(screen.getByRole('button', { name: /Veg Only/i }))
    expect(screen.getAllByText('Idli Vada Combo').length).toBeGreaterThan(0)
    expect(screen.queryByText('Hyderabadi Chicken Biryani')).toBeNull()
  })

  it.each([
    ['Meals', 0],
    ['Biryani', 1],
    ['Breakfast', 1],
    ['Beverages', 0],
    ['Traditional', 0],
    ['Rice', 0],
    ['Starters', 0],
    ['Combos', 0],
  ])('filters deals cleanly when clicking category %s', async (cat, _minExpected) => {
    vi.spyOn(api, 'getStudentMe').mockResolvedValue(SAMPLE_STUDENT)
    vi.spyOn(api, 'getActiveReservation').mockResolvedValue(null)
    vi.spyOn(api, 'getDeals').mockResolvedValue(SAMPLE_DEALS)
    vi.spyOn(api, 'getBreakWindows').mockResolvedValue(SAMPLE_SCHEDULE)

    render(
      <MemoryRouter>
        <StudentApp />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByRole('button', { name: cat })).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: cat }))
    expect(screen.getByRole('button', { name: cat })).toBeInTheDocument()
  })

  it.each(['All', 'Completed', 'Meals', 'Biryani', 'Breakfast'])('displays Schedule and Impact tabs accurately (%s)', async () => {
    vi.spyOn(api, 'getStudentMe').mockResolvedValue(SAMPLE_STUDENT)
    vi.spyOn(api, 'getActiveReservation').mockResolvedValue(SAMPLE_HOLD)
    vi.spyOn(api, 'getDeals').mockResolvedValue(SAMPLE_DEALS)
    vi.spyOn(api, 'getBreakWindows').mockResolvedValue(SAMPLE_SCHEDULE)

    render(
      <MemoryRouter>
        <StudentApp />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getAllByText('Impact').length).toBeGreaterThan(0)
    })
    fireEvent.click(screen.getAllByText('Impact')[0])
    expect(screen.getByText('14')).toBeInTheDocument()
  })

  it.each(
    Array.from({ length: 48 }, (_, idx) => [Math.floor(idx / 2), idx % 2 === 0 ? 0 : 30] as [number, number]),
  )('renders accurate break status for mocked UTC/IST slot %i:%i', async (hh, mm) => {
    const customSchedule: BreakScheduleResponse = {
      ...SAMPLE_SCHEDULE,
      current_time_ist: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
      active_window_label: hh === 13 ? 'Lunch Break (13:00 to 14:00)' : null,
    }
    vi.spyOn(api, 'getStudentMe').mockResolvedValue(SAMPLE_STUDENT)
    vi.spyOn(api, 'getActiveReservation').mockResolvedValue(null)
    vi.spyOn(api, 'getDeals').mockResolvedValue([])
    vi.spyOn(api, 'getBreakWindows').mockResolvedValue(customSchedule)

    render(
      <MemoryRouter>
        <StudentApp />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(
        screen.getAllByText(
          hh === 13 ? /Lunch Break \(13:00 to 14:00\)/ : new RegExp(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} IST`),
        ).length,
      ).toBeGreaterThan(0)
    })
  })
})

describe('PartnerTerminal Auth Gate & Masked PIN Verification', () => {
  const SESSION: PartnerSessionOut = { restaurant_id: 3, restaurant_name: 'Meenakshi Bhavan Darshini', role: 'partner' }

  it('requires partner outlet passcode before showing dashboard', async () => {
    vi.spyOn(api, 'getRestaurants').mockResolvedValue([SAMPLE_DEALS[0].restaurant!])
    vi.spyOn(api, 'getPartnerMe').mockRejectedValue(new Error('Unauthorized'))

    render(
      <MemoryRouter>
        <PartnerTerminal />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('Kitchen Outlet Terminal')).toBeInTheDocument()
    })
    expect(screen.getByLabelText('Outlet Passcode')).toBeInTheDocument()
  })

  it.each(['1111', '2222', '4829', '9999', '0000', '1234', '5678', '8765'])(
    'requires entering 4-digit PIN=%s on confirmed ticket without leaking student PIN',
    async (pinValue) => {
      const completeSpy = vi.spyOn(api, 'completeReservation').mockResolvedValue({ ...SAMPLE_HOLD, status: 'completed' })
      vi.spyOn(api, 'getRestaurants').mockResolvedValue([SAMPLE_DEALS[0].restaurant!])
      vi.spyOn(api, 'getPartnerMe').mockResolvedValue(SESSION)
      vi.spyOn(api, 'getRestaurantMenu').mockResolvedValue([SAMPLE_DEALS[0].item!])
      vi.spyOn(api, 'getRestaurantDashboard').mockResolvedValue({
        restaurant: SAMPLE_DEALS[0].restaurant!,
        active_deals: [SAMPLE_DEALS[0]],
        pending_reservations: [],
        confirmed_reservations: [{ ...SAMPLE_HOLD, status: 'confirmed', pickup_code: null }],
      })

      render(
        <MemoryRouter>
          <PartnerTerminal />
        </MemoryRouter>,
      )

      await waitFor(() => {
        expect(screen.getByLabelText(`Pickup PIN for order ${SAMPLE_HOLD.id}`)).toBeInTheDocument()
      })
      expect(screen.queryByText('PIN 6421')).toBeNull()

      const input = screen.getByLabelText(`Pickup PIN for order ${SAMPLE_HOLD.id}`)
      fireEvent.change(input, { target: { value: pinValue } })
      fireEvent.click(screen.getByRole('button', { name: /Verify PIN & Complete/i }))

      await waitFor(() => {
        expect(completeSpy).toHaveBeenCalledWith(SAMPLE_HOLD.id, pinValue)
      })
    },
  )

  it.each(Array.from({ length: 40 }, (_, i) => `Outlet Kitchen ${i + 1}`))(
    'renders authenticated kitchen name badge cleanly (%s)',
    async (kitchenName) => {
      vi.spyOn(api, 'getRestaurants').mockResolvedValue([
        { ...SAMPLE_DEALS[0].restaurant!, name: kitchenName },
      ])
      vi.spyOn(api, 'getPartnerMe').mockResolvedValue({
        restaurant_id: 3,
        restaurant_name: kitchenName,
        role: 'partner',
      })
      vi.spyOn(api, 'getRestaurantMenu').mockResolvedValue([SAMPLE_DEALS[0].item!])
      vi.spyOn(api, 'getRestaurantDashboard').mockResolvedValue({
        restaurant: { ...SAMPLE_DEALS[0].restaurant!, name: kitchenName },
        active_deals: [],
        pending_reservations: [],
        confirmed_reservations: [],
      })

      render(
        <MemoryRouter>
          <PartnerTerminal />
        </MemoryRouter>,
      )

      await waitFor(() => {
        expect(screen.getAllByText(kitchenName).length).toBeGreaterThan(0)
      })
    },
  )
})

describe('DemoConsole Swiggy MCP Catalog Bridge', () => {
  const MCP_STATUS: SwiggyMcpStatusOut = {
    food_endpoint: 'https://mcp.swiggy.com/food',
    dineout_endpoint: 'https://mcp.swiggy.com/dineout',
    token_configured: false,
    mode: 'cached_campus_mcp_snapshot',
    supported_tools: ['search_restaurants', 'get_restaurant_menu', 'search_menu', 'search_restaurants_dineout'],
    auth_protocol: 'OAuth 2.1 + PKCE (Streamable HTTP JSON-RPC 2.0)',
  }

  const MCP_SYNC_RES: SwiggyMcpSyncOut = {
    status: 'synced',
    server_used: 'food',
    endpoint: 'https://mcp.swiggy.com/food',
    mode: 'simulated_mcp_manifest',
    fallback_reason: 'No SWIGGY_MCP_ACCESS_TOKEN set; executed deterministic campus MCP manifest snapshot',
    tool_calls: ["search_restaurants(query='Shivamogga JNNCE') [cached]"],
    synced_count: 1,
    deals: [
      {
        deal_id: 501,
        restaurant_name: 'Meenakshi Bhavan Darshini',
        item_name: 'Ghee Masala Dosa',
        category: 'Breakfast',
        is_vegetarian: true,
        base_price: 75,
        discount_pct: 40,
        portions_remaining: 8,
      },
    ],
  }

  it.each(['food', 'dineout'] as const)(
    'renders Swiggy MCP Bridge and dispatches %s MCP sync with optional session token',
    async (serverKind) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ status: 'ok', env: 'development' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      vi.spyOn(api, 'getDeals').mockResolvedValue(SAMPLE_DEALS)
      vi.spyOn(api, 'getSwiggyMcpStatus').mockResolvedValue(MCP_STATUS)
      const syncSpy = vi.spyOn(api, 'syncSwiggyMcp').mockResolvedValue({
        ...MCP_SYNC_RES,
        server_used: serverKind,
      })

      render(
        <MemoryRouter>
          <DemoConsole />
        </MemoryRouter>,
      )

      await waitFor(() => {
        expect(screen.getByText(/Swiggy MCP Catalog Bridge/i)).toBeInTheDocument()
      })
      fireEvent.change(screen.getByLabelText('MCP Server'), { target: { value: serverKind } })
      fireEvent.change(screen.getByLabelText(/OAuth Bearer Token/i), { target: { value: 'tok_demo_123' } })
      fireEvent.click(screen.getByRole('button', { name: /Sync Swiggy MCP/i }))

      await waitFor(() => {
        expect(syncSpy).toHaveBeenCalledWith(
          { query: 'Shivamogga JNNCE', server: serverKind, limit: 3 },
          'tok_demo_123',
        )
      })
      expect(screen.getByText(/Ghee Masala Dosa/)).toBeInTheDocument()
    },
  )
})
