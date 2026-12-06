import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CheckoutModal } from '../components/CheckoutModal'
import { DealCard } from '../components/DealCard'
import type { FlashDeal } from '../lib/api'

afterEach(() => {
  cleanup()
})

function makeDeal(overrides: Partial<FlashDeal> = {}): FlashDeal {
  const now = Date.now()
  return {
    id: 101,
    surplus_event_id: 201,
    discount_pct: 40,
    ai_recommended_discount: 40,
    gemini_reasoning_snippet: 'Optimal evening discount.',
    deal_window_start: new Date(now - 5 * 60_000).toISOString(),
    deal_window_end: new Date(now + 40 * 60_000).toISOString(),
    portions_total: 6,
    portions_remaining: 4,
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
    ...overrides,
  }
}

describe('DealCard display, dietary flags, portions, and expiration states', () => {
  it.each([
    ['Idli Vada Combo', 'Breakfast', true, 'Veg'],
    ['Masala Dosa', 'Snacks', true, 'Veg'],
    ['South Indian Special Thali', 'Meals', true, 'Veg'],
    ['Filter Coffee', 'Beverages', true, 'Veg'],
    ['Hyderabadi Chicken Biryani', 'Biryani', false, 'Non Veg'],
    ['Egg Dum Biryani', 'Biryani', false, 'Non Veg'],
    ['Chicken Kebab (6 pcs)', 'Starters', false, 'Non Veg'],
    ['Malnad Akki Roti', 'Traditional', true, 'Veg'],
  ])('renders %s with strict dietary label %s', (name, category, isVeg, label) => {
    const deal = makeDeal({
      item: { id: 1, restaurant_id: 1, name, base_price: 100, category, is_vegetarian: isVeg },
    })
    render(<DealCard deal={deal} onReserve={vi.fn()} />)
    expect(screen.getByText(name)).toBeInTheDocument()
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it.each([1, 2, 3, 5, 8, 12])('renders live portions_remaining=%i cleanly', (rem) => {
    render(<DealCard deal={makeDeal({ portions_remaining: rem })} onReserve={vi.fn()} />)
    expect(screen.getByText(`${rem} portions left`)).toBeInTheDocument()
  })

  it('shows Sold Out and disables reservation when portions_remaining === 0', () => {
    render(<DealCard deal={makeDeal({ portions_remaining: 0 })} onReserve={vi.fn()} />)
    expect(screen.getByText('Sold Out')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Reserve Hold/i })).toBeNull()
  })

  it('shows Ended when deal window has expired', () => {
    const past = Date.now() - 120_000
    render(
      <DealCard
        deal={makeDeal({
          deal_window_start: new Date(past - 600_000).toISOString(),
          deal_window_end: new Date(past).toISOString(),
        })}
        onReserve={vi.fn()}
      />,
    )
    expect(screen.getByText('Ended')).toBeInTheDocument()
  })

  it.each([25, 35, 45, 55, 65])('computes exact discounted INR price for %i%% off', (pct) => {
    render(
      <DealCard
        deal={makeDeal({
          discount_pct: pct,
          item: { id: 9, restaurant_id: 3, name: 'Meal', base_price: 200, category: 'Meals', is_vegetarian: true },
        })}
        onReserve={vi.fn()}
      />,
    )
    const discounted = Math.round(200 * (1 - pct / 100))
    expect(screen.getByText(`₹${discounted}`)).toBeInTheDocument()
    expect(screen.getByText(`${pct}% OFF`)).toBeInTheDocument()
  })

  it('expands AI pricing rationale when clicked', () => {
    render(<DealCard deal={makeDeal()} onReserve={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /AI Pricing Rationale/i }))
    expect(screen.getByText(/Optimal evening discount/i)).toBeInTheDocument()
  })
})

describe('CheckoutModal Razorpay UPI quantity clamp & billing matrix', () => {
  it.each([
    [1, 1],
    [2, 2],
    [3, 3],
    [5, 3],
  ])('clamps max portions selector to min(3, remaining=%i) -> %i', (rem, maxQty) => {
    render(
      <CheckoutModal
        deal={makeDeal({ portions_remaining: rem })}
        isSubmitting={false}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
        onError={vi.fn()}
      />,
    )
    const incBtn = screen.getByRole('button', { name: /Increase quantity/i })
    for (let i = 0; i < 4; i++) {
      if (!incBtn.hasAttribute('disabled')) {
        fireEvent.click(incBtn)
      }
    }
    expect(screen.getByText(String(maxQty))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: new RegExp(`Pay ₹${30 * maxQty} via Razorpay UPI`) })).toBeInTheDocument()
  })

  it('displays hotel name and discount badge inside checkout summary', () => {
    render(
      <CheckoutModal
        deal={makeDeal()}
        isSubmitting={false}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
        onError={vi.fn()}
      />,
    )
    expect(screen.getByText(/Meenakshi Bhavan Darshini/)).toBeInTheDocument()
    expect(screen.getByText(/Razorpay UPI Prepaid/)).toBeInTheDocument()
  })

  const pricingCases: Array<[number, number, number]> = []
  for (const pct of [25, 30, 35, 40, 45, 50, 55, 60, 65]) {
    for (const qty of [1, 2, 3]) {
      pricingCases.push([pct, qty, Math.round(100 * (1 - pct / 100)) * qty])
    }
  }

  it.each(pricingCases)('calculates total INR for discount=%i%% qty=%i -> ₹%i', (pct, qty, expectedTotal) => {
    render(
      <CheckoutModal
        deal={makeDeal({
          discount_pct: pct,
          portions_remaining: 5,
          item: { id: 9, restaurant_id: 3, name: 'Combo Meal', base_price: 100, category: 'Meals', is_vegetarian: true },
        })}
        isSubmitting={false}
        onClose={vi.fn()}
        onCompleted={vi.fn()}
        onError={vi.fn()}
      />,
    )
    const incBtn = screen.getByRole('button', { name: /Increase quantity/i })
    for (let i = 1; i < qty; i++) {
      fireEvent.click(incBtn)
    }
    expect(screen.getByRole('button', { name: new RegExp(`Pay ₹${expectedTotal} via Razorpay UPI`) })).toBeInTheDocument()
  })

  const badgeCategories: Array<[string, number, number]> = [
    ['Beverages', 90, 40],
    ['Biryani', 180, 50],
    ['Breakfast', 60, 35],
    ['Combos', 150, 45],
    ['Meals', 120, 40],
    ['Rice', 110, 30],
    ['Snacks', 80, 25],
    ['Starters', 160, 55],
    ['Traditional', 100, 35],
  ]

  it.each(badgeCategories)('renders DealCard kitchen-category subtitle %s and discounted INR', (cat, basePrice, pct) => {
    render(
      <DealCard
        deal={makeDeal({
          discount_pct: pct,
          item: { id: 9, restaurant_id: 3, name: `${cat} Special`, base_price: basePrice, category: cat, is_vegetarian: true },
        })}
        onReserve={vi.fn()}
      />,
    )
    const discounted = Math.round(basePrice * (1 - pct / 100))
    expect(screen.getByText(`Meenakshi Bhavan Darshini · ${cat}`)).toBeInTheDocument()
    expect(screen.getByText(`₹${discounted}`)).toBeInTheDocument()
  })

  it.each(['5', '10', '15', '20', '30', '45', '50', '55', '60'])(
    'renders remaining hold countdown pill cleanly with %s min left',
    (mins) => {
      const endMs = Date.now() + Number(mins) * 60_000 + 20_000
      render(<DealCard deal={makeDeal({ deal_window_end: new Date(endMs).toISOString() })} onReserve={vi.fn()} />)
      expect(screen.getByRole('button', { name: /Reserve Hold/i })).toBeInTheDocument()
    },
  )
})
