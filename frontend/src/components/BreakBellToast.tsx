import React from 'react'
import * as Toast from '@radix-ui/react-toast'
import { Bell, Flame, X } from 'lucide-react'

export interface BreakBellToastProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  dealCount: number
  breakLabel?: string
  onViewDeals?: () => void
}

export const BreakBellToast: React.FC<BreakBellToastProps> = ({
  open,
  onOpenChange,
  dealCount,
  breakLabel = 'Campus Break Window',
  onViewDeals,
}) => {
  return (
    <Toast.Provider swipeDirection="right">
      <Toast.Root
        open={open}
        onOpenChange={onOpenChange}
        className="data-[state=open]:animate-slideIn data-[state=closed]:animate-hide flex w-full max-w-md items-start gap-3 rounded-2xl border border-[#1E3A8A] bg-white p-4 text-slate-900 shadow-[4px_4px_0px_#1E3A8A]"
      >
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#1E3A8A] bg-[#FC8019] text-white">
          <Bell className="h-5 w-5" />
        </div>

        <div className="flex-1">
          <Toast.Title className="flex flex-wrap items-center gap-2 title-4 text-[#1E3A8A]">
            <span>Break Bell Fired</span>
            <span className="rounded-full border border-[#1E3A8A] bg-[#DBEAFE] px-2.5 py-0.5 caption-3 text-[#1E3A8A]">
              {breakLabel}
            </span>
          </Toast.Title>

          <Toast.Description className="mt-1 body-6 text-slate-700">
            <span className="font-semibold text-slate-900">{dealCount} surplus flash deals</span> are
            now live within 5 km of JNNCE. Portions stay open for 30 to 45 mins.
          </Toast.Description>

          <div className="mt-3 flex items-center gap-2">
            <Toast.Action
              asChild
              altText="View available flash deals"
              onClick={() => {
                onViewDeals?.()
                onOpenChange(false)
              }}
            >
              <button
                type="button"
                className="flex items-center gap-1.5 rounded-lg border border-[#1E3A8A] bg-[#FC8019] px-3 py-1.5 button-sm text-white shadow-[2px_2px_0px_#1E3A8A] transition-transform duration-300 hover:-translate-y-0.5 active:translate-y-px"
              >
                <Flame className="h-3.5 w-3.5" />
                View Deals
              </button>
            </Toast.Action>

            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="rounded-lg px-3 py-1.5 button-sm text-slate-600 transition-colors hover:bg-[#F4FAF8] hover:text-[#1E3A8A]"
            >
              Dismiss
            </button>
          </div>
        </div>

        <Toast.Close className="text-slate-400 transition-colors hover:text-[#1E3A8A]">
          <X className="h-4 w-4" />
        </Toast.Close>
      </Toast.Root>

      <Toast.Viewport className="fixed bottom-5 right-5 z-50 flex w-full max-w-sm flex-col gap-2 outline-none" />
    </Toast.Provider>
  )
}
