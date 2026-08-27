import { KioskFlow } from '@/components/kiosk/flow'

/**
 * `/kiosk`. The whole machine is one route.
 *
 * Everything on this page is the flow state held in the store; nothing about a
 * patient is in the URL — see `components/kiosk/flow/kiosk-flow.tsx` for the
 * routing decision that this page exists to make true.
 */

export default function KioskPage() {
  return <KioskFlow />
}
