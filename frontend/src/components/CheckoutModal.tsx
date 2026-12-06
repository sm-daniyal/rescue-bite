import React, { useEffect, useState } from 'react'
import {
  CheckCircle2,
  CreditCard,
  Loader2,
  Minus,
  Plus,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react'
import {
  api,
  type FlashDeal,
  type Reservation,
  type ReservationCheckoutOut,
} from '../lib/api'
import { hmacSha256Hex } from '../lib/cryptoHmac'
import { getFoodImage } from '../lib/foodImages'
import { calcCampusDistanceKm, calcFuelCostInr } from '../lib/geo'

const UPI_APPS = [
  { id: 'gpay', label: 'Google Pay' },
  { id: 'phonepe', label: 'PhonePe' },
  { id: 'paytm', label: 'Paytm UPI' },
]

interface RazorpayHandlerResponse {
  razorpay_order_id: string
  razorpay_payment_id: string
  razorpay_signature: string
}

interface RazorpayOptions {
  key: string
  amount: number
  currency: string
  name: string
  description: string
  order_id: string
  handler: (response: RazorpayHandlerResponse) => void
  modal?: { ondismiss?: () => void }
  theme?: { color?: string }
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => { open: () => void }
  }
}

interface CheckoutModalProps {
  deal: FlashDeal | null
  isSubmitting: boolean
  onClose: () => void
  onCompleted: (reservation: Reservation) => void
  onError: (msg: string) => void
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  deal,
  isSubmitting,
  onClose,
  onCompleted,
  onError,
}) => {
  const [quantity, setQuantity] = useState(1)
  const [selectedUpiApp, setSelectedUpiApp] = useState('gpay')
  const [upiId, setUpiId] = useState('student@okaxis')
  const [pendingOrder, setPendingOrder] = useState<ReservationCheckoutOut | null>(null)
  const [authorizing, setAuthorizing] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    if (!deal) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !authorizing && !isSubmitting) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [deal, authorizing, isSubmitting, onClose])

  if (!deal) return null

  const maxOrderable = Math.max(1, Math.min(3, deal.portions_remaining ?? 3))
  const safeQty = Math.min(quantity, maxOrderable)
  const basePrice = deal.item?.base_price ?? 100
  const unitPrice = Math.round(basePrice * (1 - deal.discount_pct / 100))
  const totalPayable = unitPrice * safeQty
  const grossSavings = (basePrice - unitPrice) * safeQty
  const distKm = calcCampusDistanceKm(deal.restaurant?.lat, deal.restaurant?.lng)
  const fuelInr = calcFuelCostInr(distKm)
  const netSavings = Math.max(0, grossSavings - fuelInr)
  const imageUrl = getFoodImage(deal.item?.name ?? '', deal.item?.category ?? '')

  const handleStartCheckout = async () => {
    try {
      setAuthorizing(true)
      setLocalError(null)
      const checkout = await api.createReservation({
        flash_deal_id: deal.id,
        quantity: safeQty,
        payment_method: 'razorpay_upi',
      })

      if (window.Razorpay && checkout.razorpay_key_id !== 'rzp_test_dev_sandbox') {
        const rzp = new window.Razorpay({
          key: checkout.razorpay_key_id,
          amount: checkout.amount_paise,
          currency: checkout.currency,
          name: 'RescueBite',
          description: `${deal.item?.name ?? 'Surplus Meal'} — ${deal.restaurant?.name ?? 'Partner Kitchen'}`,
          order_id: checkout.razorpay_order_id,
          handler: async (resp: RazorpayHandlerResponse) => {
            try {
              setAuthorizing(true)
              const confirmed = await api.verifyRazorpayPayment({
                reservation_id: checkout.reservation.id,
                razorpay_order_id: resp.razorpay_order_id,
                razorpay_payment_id: resp.razorpay_payment_id,
                razorpay_signature: resp.razorpay_signature,
              })
              onCompleted(confirmed)
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Payment verification failed'
              setLocalError(msg)
              onError(msg)
            } finally {
              setAuthorizing(false)
            }
          },
          modal: {
            ondismiss: () => setAuthorizing(false),
          },
          theme: { color: '#1E3A8A' },
        })
        rzp.open()
        return
      }

      // Sandbox test flow (development mode) — awaits explicit user confirmation click
      setPendingOrder(checkout)
      setAuthorizing(false)
    } catch (err: unknown) {
      setAuthorizing(false)
      const msg = err instanceof Error ? err.message : 'Failed to lock surplus order'
      setLocalError(msg)
    }
  }

  const handleConfirmSandboxUpi = async () => {
    if (!pendingOrder) return
    try {
      setAuthorizing(true)
      setLocalError(null)
      const payId = `pay_${selectedUpiApp}_${Date.now()}`
      const sig = hmacSha256Hex('dev_razorpay_test_secret', `${pendingOrder.razorpay_order_id}|${payId}`)
      const verified = await api.verifyRazorpayPayment({
        reservation_id: pendingOrder.reservation.id,
        razorpay_order_id: pendingOrder.razorpay_order_id,
        razorpay_payment_id: payId,
        razorpay_signature: sig,
      })
      onCompleted(verified)
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : 'Sandbox payment failed')
    } finally {
      setAuthorizing(false)
    }
  }

  const busy = authorizing || isSubmitting

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 p-0 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-title"
    >
      <div className="animate-pop-in w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-[#1E3A8A] bg-white p-5 sm:p-6 shadow-[4px_4px_0px_#1E3A8A] max-h-[92dvh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1E3A8A] bg-[#DBEAFE] px-3 py-0.5 caption-3 text-[#1E3A8A]">
              <CreditCard className="h-3.5 w-3.5" />
              Razorpay UPI Prepaid
            </span>
            <h2 id="checkout-title" className="heading-5 mt-2 text-[#1E3A8A]">
              {pendingOrder ? 'Authorize UPI Payment' : 'Confirm your pickup order'}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close checkout"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#1E3A8A]/25 text-slate-600 hover:bg-[#F4FAF8] disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {localError && (
          <div className="mt-3 rounded-xl border border-rose-700 bg-rose-50 px-3.5 py-2.5 caption-1 text-rose-900">
            {localError}
          </div>
        )}

        {/* Dish Summary Card */}
        <div className="mt-4 flex items-center gap-3.5 rounded-xl border border-[#1E3A8A]/20 bg-[#F4FAF8] p-3">
          <img
            src={imageUrl}
            alt={deal.item?.name ?? 'Surplus dish'}
            className="h-16 w-20 shrink-0 rounded-lg object-cover border border-[#1E3A8A]/20"
          />
          <div className="min-w-0 flex-1">
            <h3 className="title-3 truncate text-slate-900">{deal.item?.name}</h3>
            <p className="caption-2 truncate text-slate-600">
              {deal.restaurant?.name} · {distKm} km away · {deal.portions_remaining ?? 6} left
            </p>
            <div className="mt-1 flex items-center gap-2">
              <span className="body-4 text-[#1E3A8A]">₹{unitPrice} each</span>
              <span className="caption-4 text-slate-400 line-through">₹{basePrice}</span>
              <span className="rounded bg-[#E23744] px-1.5 py-0.5 caption-4 text-white">
                {deal.discount_pct}% OFF
              </span>
            </div>
          </div>
        </div>

        {/* Quantity Selector (locked once Razorpay order exists) */}
        {!pendingOrder && (
          <div className="mt-4 flex items-center justify-between rounded-xl border border-[#1E3A8A]/20 bg-white px-4 py-3">
            <div>
              <div className="title-4 text-slate-900">Portions</div>
              <div className="caption-4 text-slate-500">15 min counter pickup window after UPI payment</div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy || safeQty <= 1}
                onClick={() => setQuantity(q => Math.max(1, q - 1))}
                aria-label="Decrease quantity"
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#1E3A8A] bg-[#F4FAF8] text-[#1E3A8A] disabled:opacity-40"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="w-8 text-center title-2 text-[#1E3A8A] tabular-nums">{safeQty}</span>
              <button
                type="button"
                disabled={busy || safeQty >= maxOrderable}
                onClick={() => setQuantity(q => Math.min(maxOrderable, q + 1))}
                aria-label="Increase quantity"
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#1E3A8A] bg-[#F4FAF8] text-[#1E3A8A] disabled:opacity-40"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Razorpay UPI Details */}
        <div className="mt-4 space-y-3 rounded-xl border border-[#1E3A8A]/20 bg-[#F4FAF8] p-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-[#1E3A8A]" />
              <span className="title-4 text-slate-900">
                {pendingOrder ? `Order ${pendingOrder.razorpay_order_id}` : 'Pay via UPI Intent (Razorpay)'}
              </span>
            </div>
            <CheckCircle2 className="h-4 w-4 text-emerald-700" />
          </div>
          <p className="caption-4 text-slate-600">
            5-minute stock lock while paying. Instant refund if kitchen stock runs out at confirmation.
          </p>
          <div className="flex flex-wrap gap-2">
            {UPI_APPS.map(app => (
              <button
                key={app.id}
                type="button"
                disabled={busy}
                onClick={() => setSelectedUpiApp(app.id)}
                className={`rounded-full border px-3 py-1.5 caption-3 transition-colors ${
                  selectedUpiApp === app.id
                    ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                    : 'border-[#1E3A8A]/30 bg-white text-[#1E3A8A]'
                }`}
              >
                {app.label}
              </button>
            ))}
          </div>
          <div>
            <label htmlFor="upi-vpa" className="caption-4 block text-slate-600 mb-1">
              UPI VPA ID
            </label>
            <input
              id="upi-vpa"
              type="text"
              disabled={busy}
              value={upiId}
              onChange={e => setUpiId(e.target.value)}
              className="w-full rounded-lg border border-[#1E3A8A]/30 bg-white px-3 py-2 body-6 text-slate-900 focus:border-[#1E3A8A] focus:outline-none"
            />
          </div>
        </div>

        {/* Bill Summary */}
        <div className="mt-4 space-y-1.5 rounded-xl border border-[#1E3A8A]/20 bg-white p-4 caption-1">
          <div className="flex justify-between text-slate-600">
            <span>Meal subtotal ({safeQty} × ₹{unitPrice})</span>
            <span>₹{totalPayable}</span>
          </div>
          <div className="flex justify-between text-slate-600">
            <span>Delivery fleet fee (Self pickup)</span>
            <span className="font-semibold text-emerald-700">₹0</span>
          </div>
          <div className="flex justify-between text-emerald-700">
            <span>Net savings after ₹{fuelInr} campus ride</span>
            <span className="font-semibold">₹{netSavings}</span>
          </div>
          <hr className="my-2 border-slate-200" />
          <div className="flex justify-between title-2 text-[#1E3A8A]">
            <span>Total UPI Payable</span>
            <span>₹{totalPayable}</span>
          </div>
        </div>

        {/* Proceed CTA */}
        {!pendingOrder ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleStartCheckout()}
            className="mt-5 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-5 py-3 button-md text-white shadow-[3px_3px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5 active:translate-y-px disabled:opacity-60"
          >
            {authorizing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Locking Portions & Creating Order...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" />
                <span>Pay ₹{totalPayable} via Razorpay UPI</span>
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleConfirmSandboxUpi()}
            className="mt-5 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[#1E3A8A] bg-emerald-700 px-5 py-3 button-md text-white shadow-[3px_3px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5 active:translate-y-px disabled:opacity-60"
          >
            {authorizing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Verifying HMAC Signature...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" />
                <span>Complete Razorpay UPI Payment (₹{totalPayable})</span>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  )
}
