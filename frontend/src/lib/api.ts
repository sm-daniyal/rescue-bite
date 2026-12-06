import { API_BASE } from './constants'

// ── Types & Contracts ────────────────────────────────────────────────────────

export interface Restaurant {
  id: number
  name: string
  lat: number
  lng: number
  cuisine_type: string
  avg_prep_time_min: number
  reliability_score: number
}

export interface MenuItem {
  id: number
  restaurant_id: number
  name: string
  base_price: number
  category: string
  is_vegetarian: boolean
}

export interface StudentProfile {
  id: number
  name: string
  email?: string | null
  email_verified?: boolean
  college_id: number
  department: string
  notification_pref: boolean
  is_vegetarian: boolean
  max_budget: number
}

export interface StudentOtpRequestOut {
  sent: boolean
  expires_in_seconds: number
  dev_otp?: string | null
}

export interface StudentOtpVerifyIn {
  email: string
  code: string
  name: string
  department: string
  is_vegetarian: boolean
}

export interface PartnerSessionOut {
  restaurant_id: number
  restaurant_name: string
  role: 'partner'
}

export interface FlashDeal {
  id: number
  surplus_event_id: number
  discount_pct: number
  ai_recommended_discount: number
  gemini_reasoning_snippet?: string | null
  deal_window_start: string
  deal_window_end: string
  portions_total?: number
  portions_remaining?: number
  restaurant?: Restaurant | null
  item?: MenuItem | null
}

export interface FlashDealDetail extends FlashDeal {
  score: number
}

export interface SurplusPublishIn {
  item_id: number
  quantity: number
  window_minutes: number
  discount_pct?: number | null
}

export type PaymentMethod = 'razorpay_upi' | 'upi' | 'counter'

export interface Reservation {
  id: number
  flash_deal_id: number
  student_id: number
  quantity: number
  status:
    | 'awaiting_payment'
    | 'pending'
    | 'confirmed'
    | 'rejected'
    | 'completed'
    | 'no_show'
    | 'payment_expired'
  rejection_reason?: string | null
  payment_method: PaymentMethod
  payment_status: 'pending' | 'paid' | 'expired' | 'refund_pending' | 'refunded' | 'pay_at_counter'
  pickup_code?: string | null
  transaction_id?: string | null
  razorpay_order_id?: string | null
  payment_expires_at?: string | null
  created_at: string
  pickup_deadline: string
  item_name?: string | null
  restaurant_name?: string | null
  student_name?: string | null
  unit_price?: number | null
  total_price?: number | null
}

export interface ReservationCheckoutOut {
  reservation: Reservation
  razorpay_order_id: string
  amount_paise: number
  currency: string
  razorpay_key_id: string
  test_mode: boolean
  payment_expires_at: string
}

export interface RazorpayVerifyIn {
  reservation_id: number
  razorpay_order_id: string
  razorpay_payment_id: string
  razorpay_signature: string
}

export interface ReservationCreate {
  flash_deal_id: number
  quantity: number
  payment_method?: PaymentMethod
}

export interface DashboardData {
  restaurant: Restaurant
  active_deals: FlashDeal[]
  pending_reservations: Reservation[]
  confirmed_reservations: Reservation[]
}

export interface BreakWindowStatus {
  id: number
  label: string
  start_time: string
  end_time: string
  status: 'completed' | 'active' | 'upcoming'
  status_label: string
  is_current: boolean
  avg_discount_pct: number
}

export interface BreakScheduleResponse {
  current_time_ist: string
  active_window_label?: string | null
  next_window_label?: string | null
  windows: BreakWindowStatus[]
  categories: string[]
  completed_meals_count: number
  restaurants_count: number
}

export interface SwiggyMcpStatusOut {
  food_endpoint: string
  dineout_endpoint: string
  token_configured: boolean
  mode: 'live_oauth' | 'cached_campus_mcp_snapshot' | string
  supported_tools: string[]
  auth_protocol: string
}

export interface SwiggyMcpSyncIn {
  query?: string
  server?: 'food' | 'dineout'
  lat?: number
  lng?: number
  limit?: number
}

export interface SwiggyMcpSyncedDealOut {
  deal_id: number
  restaurant_name: string
  item_name: string
  category: string
  is_vegetarian: boolean
  base_price: number
  discount_pct: number
  portions_remaining: number
}

export interface SwiggyMcpSyncOut {
  status: string
  server_used: string
  endpoint: string
  mode: string
  fallback_reason?: string | null
  tool_calls: string[]
  synced_count: number
  deals: SwiggyMcpSyncedDealOut[]
}

// ── Generic Fetch Helper ─────────────────────────────────────────────────────

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const url = `${API_BASE}${endpoint}`
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  }

  const response = await fetch(url, { ...options, credentials: 'include', headers })

  if (!response.ok) {
    let errorDetail = `Request failed with status ${response.status}`
    try {
      const errorJson = await response.json()
      if (errorJson.detail) {
        errorDetail = errorJson.detail
      }
    } catch {
      // Ignore JSON parse failure on non-JSON response
    }
    throw new Error(errorDetail)
  }

  if (response.status === 204) {
    return undefined as T
  }
  return response.json() as Promise<T>
}

// ── Typed API Endpoints ──────────────────────────────────────────────────────

export const api = {
  /** Auth: Student email OTP + Partner passcode login */
  requestStudentOtp: (email: string): Promise<StudentOtpRequestOut> => {
    return request<StudentOtpRequestOut>('/auth/student/request-otp', {
      method: 'POST',
      body: JSON.stringify({ email }),
    })
  },

  verifyStudentOtp: (payload: StudentOtpVerifyIn): Promise<StudentProfile> => {
    return request<StudentProfile>('/auth/student/verify-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  getStudentMe: (): Promise<StudentProfile> => {
    return request<StudentProfile>('/auth/student/me')
  },

  partnerLogin: (restaurant_id: number, passcode: string): Promise<PartnerSessionOut> => {
    return request<PartnerSessionOut>('/auth/partner/login', {
      method: 'POST',
      body: JSON.stringify({ restaurant_id, passcode }),
    })
  },

  getPartnerMe: (): Promise<PartnerSessionOut> => {
    return request<PartnerSessionOut>('/auth/partner/me')
  },

  logout: (): Promise<void> => {
    return request<void>('/auth/logout', { method: 'POST' })
  },

  /** Fetch all active flash deals sorted by deal window urgency */
  getDeals: (): Promise<FlashDeal[]> => {
    return request<FlashDeal[]>('/deals')
  },

  /** Fetch live IST break schedule, dish categories, and real impact counts */
  getBreakWindows: (): Promise<BreakScheduleResponse> => {
    return request<BreakScheduleResponse>('/deals/windows')
  },

  /** Fetch full deal details including surplus score and AI reasoning */
  getDeal: (id: number): Promise<FlashDealDetail> => {
    return request<FlashDealDetail>(`/deals/${id}`)
  },

  /** Rehydrate authenticated student's active reservation after reload or reconnect */
  getActiveReservation: (): Promise<Reservation | null> => {
    return request<Reservation | null>('/reservations/active')
  },

  /** Lock finite portions and create Razorpay UPI payment order */
  createReservation: (data: ReservationCreate): Promise<ReservationCheckoutOut> => {
    return request<ReservationCheckoutOut>('/reservations', {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  /** Verify Razorpay checkout signature and unlock student 4-digit pickup PIN */
  verifyRazorpayPayment: (payload: RazorpayVerifyIn): Promise<Reservation> => {
    return request<Reservation>('/payments/razorpay/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  /** Restaurant confirms a paid pending reservation */
  confirmReservation: (id: number): Promise<Reservation> => {
    return request<Reservation>(`/reservations/${id}/confirm`, {
      method: 'PATCH',
    })
  },

  /** Restaurant rejects a reservation (restocks deal + triggers Razorpay auto-refund) */
  rejectReservation: (id: number, rejection_reason: string): Promise<Reservation> => {
    return request<Reservation>(`/reservations/${id}/reject`, {
      method: 'PATCH',
      body: JSON.stringify({ rejection_reason }),
    })
  },

  /** Restaurant validates student's 4-digit PIN and completes counter handoff */
  completeReservation: (id: number, pickup_code: string): Promise<Reservation> => {
    return request<Reservation>(`/reservations/${id}/complete`, {
      method: 'PATCH',
      body: JSON.stringify({ pickup_code }),
    })
  },

  /** List partner restaurants */
  getRestaurants: (): Promise<Restaurant[]> => {
    return request<Restaurant[]>('/restaurants')
  },

  /** Fetch menu items for a restaurant */
  getRestaurantMenu: (restaurantId: number): Promise<MenuItem[]> => {
    return request<MenuItem[]>(`/restaurants/${restaurantId}/menu`)
  },

  /** Publish live surplus deal from partner terminal */
  publishSurplus: (restaurantId: number, payload: SurplusPublishIn): Promise<FlashDeal> => {
    return request<FlashDeal>(`/restaurants/${restaurantId}/surplus`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  },

  /** Fetch restaurant operational dashboard data */
  getRestaurantDashboard: (restaurantId: number): Promise<DashboardData> => {
    return request<DashboardData>(`/restaurants/${restaurantId}/dashboard`)
  },

  /** Swiggy MCP Bridge endpoints (mcp.swiggy.com/food + /dineout) */
  getSwiggyMcpStatus: (overrideToken?: string): Promise<SwiggyMcpStatusOut> => {
    const headers: Record<string, string> = {}
    if (overrideToken?.trim()) {
      headers['X-Swiggy-MCP-Token'] = overrideToken.trim()
    }
    return request<SwiggyMcpStatusOut>('/mcp/swiggy/status', { headers })
  },

  syncSwiggyMcp: (payload: SwiggyMcpSyncIn, overrideToken?: string): Promise<SwiggyMcpSyncOut> => {
    const headers: Record<string, string> = {}
    if (overrideToken?.trim()) {
      headers['X-Swiggy-MCP-Token'] = overrideToken.trim()
    }
    return request<SwiggyMcpSyncOut>('/mcp/swiggy/sync', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    })
  },
}
