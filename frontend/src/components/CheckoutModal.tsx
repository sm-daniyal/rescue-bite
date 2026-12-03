import React, { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  Minus,
  Plus,
  ShieldCheck,
  Smartphone,
  Wallet,
  X,
} from 'lucide-react'
import type { FlashDeal, PaymentMethod } from '../lib/api'
import { getFoodImage } from '../lib/foodImages'
import { calcCampusDistanceKm, calcFuelCostInr } from '../lib/geo'

const UPI_APPS = [
  { id: 'gpay', label: 'Google Pay' },
  { id: 'phonepe', label: 'PhonePe' },
  { id: 'paytm', label: 'Paytm UPI' },
]

interface CheckoutModalProps {
  deal: FlashDeal | null
  isSubmitting: boolean
  onClose: () => void
  onConfirm: (payload: {
    dealId: number
    quantity: number
    paymentMethod: PaymentMethod
    transactionId?: string
  }) => Promise<void>
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  deal,
  isSubmitting,
  onClose,
  onConfirm,
}) => {
  const [quantity, setQuantity] = useState(1)
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi')
  const [selectedUpiApp, setSelectedUpiApp] = useState('gpay')
  const [upiId, setUpiId] = useState('student@okaxis')
  const [authorizing, setAuthorizing] = useState(false)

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

  const basePrice = deal.item?.base_price ?? 100
  const unitPrice = Math.round(basePrice * (1 - deal.discount_pct / 100))
  const totalPayable = unitPrice * quantity
  const grossSavings = (basePrice - unitPrice) * quantity
  const distKm = calcCampusDistanceKm(deal.restaurant?.lat, deal.restaurant?.lng)
  const fuelInr = calcFuelCostInr(distKm)
  const netSavings = Math.max(0, grossSavings - fuelInr)
  const imageUrl = getFoodImage(deal.item?.name ?? '', deal.item?.category ?? '')

  const handleProceed = async () => {
    if (paymentMethod === 'upi') {
      setAuthorizing(true)
      await new Promise(resolve => setTimeout(resolve, 1100))
      const txId = `UPI-${selectedUpiApp.toUpperCase()}-${Math.floor(100000 + Math.random() * 900000)}`
      setAuthorizing(false)
      await onConfirm({
        dealId: deal.id,
        quantity,
        paymentMethod: 'upi',
        transactionId: txId,
      })
      return
    }

    await onConfirm({
      dealId: deal.id,
      quantity,
      paymentMethod: 'counter',
    })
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
              Counter Hold Checkout
            </span>
            <h2 id="checkout-title" className="heading-5 mt-2 text-[#1E3A8A]">
              Confirm your pickup hold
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
              {deal.restaurant?.name} · {distKm} km away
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

        {/* Quantity Selector */}
        <div className="mt-4 flex items-center justify-between rounded-xl border border-[#1E3A8A]/20 bg-white px-4 py-3">
          <div>
            <div className="title-4 text-slate-900">Portions</div>
            <div className="caption-4 text-slate-500">Self pickup within 30 mins</div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy || quantity <= 1}
              onClick={() => setQuantity(q => Math.max(1, q - 1))}
              aria-label="Decrease quantity"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#1E3A8A] bg-[#F4FAF8] text-[#1E3A8A] disabled:opacity-40"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span className="w-8 text-center title-2 text-[#1E3A8A] tabular-nums">{quantity}</span>
            <button
              type="button"
              disabled={busy || quantity >= 3}
              onClick={() => setQuantity(q => Math.min(3, q + 1))}
              aria-label="Increase quantity"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#1E3A8A] bg-[#F4FAF8] text-[#1E3A8A] disabled:opacity-40"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Payment Method Toggle */}
        <div className="mt-4 space-y-3">
          <div className="title-4 text-[#1E3A8A]">Select Payment Method</div>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => setPaymentMethod('upi')}
              className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-all ${
                paymentMethod === 'upi'
                  ? 'border-[#1E3A8A] bg-[#DBEAFE]/60 shadow-[2px_2px_0px_#1E3A8A]'
                  : 'border-[#1E3A8A]/25 bg-white hover:border-[#1E3A8A]'
              }`}
            >
              <div className="flex w-full items-center justify-between">
                <Smartphone className="h-5 w-5 text-[#1E3A8A]" />
                {paymentMethod === 'upi' && <CheckCircle2 className="h-4 w-4 text-[#1E3A8A]" />}
              </div>
              <span className="title-4 mt-2 text-slate-900">UPI Instant Pay</span>
              <span className="caption-4 text-slate-600">Simulated Gateway</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => setPaymentMethod('counter')}
              className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-all ${
                paymentMethod === 'counter'
                  ? 'border-[#1E3A8A] bg-[#DBEAFE]/60 shadow-[2px_2px_0px_#1E3A8A]'
                  : 'border-[#1E3A8A]/25 bg-white hover:border-[#1E3A8A]'
              }`}
            >
              <div className="flex w-full items-center justify-between">
                <Wallet className="h-5 w-5 text-[#FC8019]" />
                {paymentMethod === 'counter' && <CheckCircle2 className="h-4 w-4 text-[#1E3A8A]" />}
              </div>
              <span className="title-4 mt-2 text-slate-900">Pay at Counter</span>
              <span className="caption-4 text-slate-600">Cash or UPI on pickup</span>
            </button>
          </div>

          {paymentMethod === 'upi' && (
            <div className="animate-reveal-down space-y-3 rounded-xl border border-[#1E3A8A]/20 bg-[#F4FAF8] p-3.5">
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
                  UPI ID (Mock Sandbox)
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
          )}
        </div>

        {/* Bill Summary */}
        <div className="mt-4 space-y-1.5 rounded-xl border border-[#1E3A8A]/20 bg-white p-4 caption-1">
          <div className="flex justify-between text-slate-600">
            <span>Meal subtotal ({quantity} × ₹{unitPrice})</span>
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
            <span>{paymentMethod === 'upi' ? 'Pay Now' : 'Pay at Counter'}</span>
            <span>₹{totalPayable}</span>
          </div>
        </div>

        {/* Proceed CTA */}
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleProceed()}
          className="mt-5 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[#1E3A8A] bg-[#FC8019] px-5 py-3 button-md text-white shadow-[3px_3px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5 active:translate-y-px disabled:opacity-60"
        >
          {authorizing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Authorizing UPI Hold...</span>
            </>
          ) : isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Generating Pickup PIN...</span>
            </>
          ) : paymentMethod === 'upi' ? (
            <>
              <ShieldCheck className="h-4 w-4" />
              <span>Pay ₹{totalPayable} via UPI &amp; Lock Hold</span>
            </>
          ) : (
            <>
              <Clock className="h-4 w-4" />
              <span>Lock Hold · Pay ₹{totalPayable} at Counter</span>
            </>
          )}
        </button>
      </div>
    </div>
  )
}
