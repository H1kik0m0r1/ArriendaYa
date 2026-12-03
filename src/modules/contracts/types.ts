import type { Profile } from "@/modules/auth/types";
import type { Property } from "@/modules/properties/types";

export type ContractStatus = "pending_signatures" | "active" | "expiring" | "suspended" | "renewed";

/** Estados que bloquean la creación de un nuevo contrato o eliminación del inmueble. */
export const BLOCKING_CONTRACT_STATUSES: readonly ContractStatus[] = [
  "pending_signatures",
  "active",
  "expiring",
  "renewed",
] as const;

/** Estados en los que el contrato admite registro de pagos y carga de comprobantes. */
export const PAYABLE_CONTRACT_STATUSES: readonly ContractStatus[] = [
  "active",
  "expiring",
  "renewed",
] as const;

export interface Contract {
  id: string;
  request_id: string | null;
  property_id: string;
  tenant_id: string;
  owner_id: string;
  start_date: string | null;
  end_date: string | null;
  terms: string | null;
  owner_signature_url: string | null;
  tenant_signature_url: string | null;
  signed_at: string | null;
  status: ContractStatus;
  reminder_month_sent: boolean;
  reminder_week_sent: boolean;
  created_at: string;
  updated_at: string;
  property?: Property;
  tenant?: Profile;
  owner?: Profile;
}
