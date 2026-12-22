import type { RenderedEmailContent } from './layout.ts';
import {
  renderDirectOrderInquiryEmail,
  renderOrderCancelledEmail,
  renderOrderConfirmationEmail,
  renderOrderShippedEmail,
  renderOwnerAlertEmail,
  type DirectOrderInquiryPayload,
  type OrderCancelledPayload,
  type OrderConfirmationPayload,
  type OrderShippedPayload,
  type OwnerAlertPayload,
} from './orders.ts';
import {
  renderDropAlertEmail,
  renderWaitlistConfirmEmail,
  type DropAlertPayload,
  type WaitlistConfirmPayload,
} from './waitlist.ts';

export type EmailKind =
  | 'waitlist_confirm'
  | 'drop_alert'
  | 'order_confirmation'
  | 'order_shipped'
  | 'order_cancelled'
  | 'owner_alert'
  | 'direct_order_inquiry';

/**
 * Dispatches an outbox row's `kind` and JSON `payload` into HTML + plain-text Polish email content.
 */
export function renderOutboxEmail(kind: string, payloadJson: string): RenderedEmailContent {
  const payload = JSON.parse(payloadJson) as unknown;

  switch (kind as EmailKind) {
    case 'waitlist_confirm':
      return renderWaitlistConfirmEmail(payload as WaitlistConfirmPayload);
    case 'drop_alert':
      return renderDropAlertEmail(payload as DropAlertPayload);
    case 'order_confirmation':
      return renderOrderConfirmationEmail(payload as OrderConfirmationPayload);
    case 'order_shipped':
      return renderOrderShippedEmail(payload as OrderShippedPayload);
    case 'order_cancelled':
      return renderOrderCancelledEmail(payload as OrderCancelledPayload);
    case 'owner_alert':
      return renderOwnerAlertEmail(payload as OwnerAlertPayload);
    case 'direct_order_inquiry':
      return renderDirectOrderInquiryEmail(payload as DirectOrderInquiryPayload);
    default:
      throw new Error(`Unknown email_outbox kind: ${kind}`);
  }
}
