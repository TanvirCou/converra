import type { ColumnType, Generated } from "kysely";

/** NUMERIC arrives from pg as a string and may be written as a number. */
type Decimal = ColumnType<
  string | null,
  number | string | null | undefined,
  number | string | null
>;
type RequiredDecimal = ColumnType<
  string,
  number | string,
  number | string
>;
type Nullable<T> = ColumnType<
  T | null,
  T | null | undefined,
  T | null
>;

export type SalesOrderStatus =
  | "PENDING"
  | "COMPLETED"
  | "CANCELLED"
  | "RETURNED"
  | "PARTIAL"
  | "UNKNOWN";

/** What a workspace's own order step means for the order's status. */
export type SalesStageStatus = "PENDING" | "COMPLETED" | "CANCELLED";

export interface SalesBusinessesTable {
  id: Generated<string>;
  customer_type: Generated<"business" | "person">;
  contact_id: Nullable<string>;
  name: string;
  category: Nullable<string>;
  area: Nullable<string>;
  district: Nullable<string>;
  contact_name: Nullable<string>;
  phone_raw: Nullable<string>;
  phone_normalized: Nullable<string>;
  address: Nullable<string>;
  latitude: Decimal;
  longitude: Decimal;
  coordinate_source: Nullable<string>;
  place_provider: Nullable<string>;
  external_place_id: Nullable<string>;
  osm_latitude: Decimal;
  osm_longitude: Decimal;
  osm_place_id: Nullable<string>;
  osm_formatted_address: Nullable<string>;
  google_latitude: Decimal;
  google_longitude: Decimal;
  google_place_id: Nullable<string>;
  google_formatted_address: Nullable<string>;
  custom_latitude: Decimal;
  custom_longitude: Decimal;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Read as a value, written as JSON text. */
type Json<T> = ColumnType<T, string | undefined, string>;

export interface SalesProductOption {
  name: string;
  /** Exactly one choice, or any number of them. */
  pick: "one" | "any";
  choices: { name: string; priceBdt: number }[];
}

export interface SalesProductsTable {
  id: Generated<string>;
  name: string;
  sku: Nullable<string>;
  unit: Nullable<string>;
  price_bdt: Decimal;
  /** Menu section or product group. */
  category: Nullable<string>;
  options: Json<SalesProductOption[]>;
  /** The unit price from `wholesale_min_qty` up. */
  wholesale_price_bdt: Decimal;
  wholesale_min_qty: Decimal;
  /** False while sold out; an archived product is `is_active` false. */
  is_available: Generated<boolean>;
  /** What is free to sell. Null while nobody counts this product. */
  stock_qty: Decimal;
  /** Orders from before the first count never change it. */
  stock_since: Nullable<Date>;
  low_stock_qty: Decimal;
  /** The picture in object storage. */
  image_key: Nullable<string>;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SalesOrdersTable {
  id: Generated<string>;
  business_id: string;
  ordered_at: Nullable<Date>;
  status: Generated<SalesOrderStatus>;
  source: Generated<string>;
  source_status_raw: Nullable<string>;
  external_order_id: Nullable<string>;
  consignment_id: Nullable<string>;
  tracking_code: Nullable<string>;
  cod_amount: Decimal;
  total_amount_bdt: Decimal;
  courier_checked_at: Nullable<Date>;
  /** The number the courier knows the parcel by. It takes each one only once. */
  courier_invoice: Nullable<string>;
  /** Parcels asked for so far, the ones taken back included. */
  courier_attempts: Generated<number>;
  /** Set before the courier is asked, so a lost answer leaves a trace. */
  courier_requested_at: Nullable<Date>;
  /** Set once the courier is known to have the parcel. */
  courier_booked_at: Nullable<Date>;
  /** The chat this order was taken in. */
  contact_id: Nullable<string>;
  fulfilment: Nullable<"delivery" | "pickup" | "dine_in">;
  table_name: Nullable<string>;
  delivery_phone: Nullable<string>;
  delivery_address: Nullable<string>;
  /** Part of the total. */
  delivery_fee_bdt: ColumnType<
    string,
    number | string | undefined,
    number | string
  >;
  note: Nullable<string>;
  stage_id: Nullable<string>;
  rider_id: Nullable<string>;
  rider_status: Nullable<"assigned" | "on_way" | "delivered" | "failed">;
  /** Why it could not be delivered. */
  rider_note: Nullable<string>;
  /** When the rider status last changed. */
  rider_at: Nullable<Date>;
  /** False when nobody said whether the order was paid. */
  tracks_payment: Generated<boolean>;
  invoice_number: Nullable<number>;
  invoiced_at: Nullable<Date>;
  /** A day in Bangladesh, maybe with a time; null for as soon as possible. */
  needed_at: Nullable<string>;
  created_by: Nullable<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SalesOrderStagesTable {
  id: Generated<string>;
  name: string;
  status: SalesStageStatus;
  position: number;
  /** Skipped by orders the customer collects or eats here. */
  delivery_only: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface SalesOrderItemsTable {
  id: Generated<string>;
  order_id: string;
  product_id: Nullable<string>;
  source_product_name: Nullable<string>;
  quantity: RequiredDecimal;
  unit_price_bdt: RequiredDecimal;
  choices: Json<{ option: string; name: string }[]>;
  /** What the customer wants for this item only. */
  note: Nullable<string>;
  created_at: Generated<Date>;
}

export interface SalesCourierConfigsTable {
  provider: string;
  api_key: Nullable<string>;
  secret_key: Nullable<string>;
  webhook_key: Nullable<string>;
  webhook_secret: Nullable<string>;
  is_active: Generated<boolean>;
  balance: Decimal;
  last_synced_at: Nullable<Date>;
  last_auto_sync_at: Nullable<Date>;
  last_tested_at: Nullable<Date>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SalesWebhookEventsTable {
  id: Generated<string>;
  provider: string;
  event_type: Nullable<string>;
  payload: unknown;
  status: string;
  error: Nullable<string>;
  created_at: Generated<Date>;
}

export interface SalesSettingsTable {
  id: Generated<number>;
  /** Null until someone chooses. */
  business_type: Nullable<"restaurant" | "shop" | "distributor" | "general">;
  delivery_fees: Json<{ name: string; priceBdt: number }[]>;
  invoice_name: Nullable<string>;
  invoice_address: Nullable<string>;
  invoice_phone: Nullable<string>;
  invoice_note: Nullable<string>;
  last_invoice_number: Generated<number>;
  /** Whether the AI writes down orders customers place in a chat. */
  ai_orders: Generated<boolean>;
  /** Whether the AI may send product pictures customers ask for. */
  ai_pictures: Generated<boolean>;
  updated_at: Generated<Date>;
}

export interface SalesPaymentsTable {
  id: Generated<string>;
  /** Shared by the parts of one payment that covered several orders. */
  batch_id: string;
  order_id: string;
  kind: "payment" | "refund";
  amount_bdt: RequiredDecimal;
  method: "cash" | "bkash" | "nagad" | "card" | "bank" | "courier";
  reference: Nullable<string>;
  note: Nullable<string>;
  created_by: Nullable<string>;
  created_at: Generated<Date>;
  /** Set when the entry was a mistake; it then counts for nothing. */
  voided_at: Nullable<Date>;
  voided_by: Nullable<string>;
  /** Collected by this rider, who hands it over later. */
  rider_id: Nullable<string>;
  handed_over_at: Nullable<Date>;
  handed_over_to: Nullable<string>;
}

export interface SalesStockMovementsTable {
  id: Generated<string>;
  product_id: string;
  kind: "order" | "received" | "lost" | "count";
  /** Signed: what it added to the stock. */
  quantity: RequiredDecimal;
  stock_after: RequiredDecimal;
  order_id: Nullable<string>;
  note: Nullable<string>;
  created_by: Nullable<string>;
  created_at: Generated<Date>;
}

export interface SalesRidersTable {
  id: Generated<string>;
  name: string;
  phone: Nullable<string>;
  /** Of the secret in the rider's own link. */
  link_hash: Nullable<string>;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
}

/** An order the AI took down in a chat, until a member decides on it. */
export interface SalesOrderDraftsTable {
  id: Generated<string>;
  contact_id: string;
  status: Generated<"open" | "approved" | "rejected" | "cancelled">;
  /** Goes up with every change, so nobody approves what they did not read. */
  revision: Generated<number>;
  customer_name: Nullable<string>;
  phone: Nullable<string>;
  fulfilment: Nullable<"delivery" | "pickup" | "dine_in">;
  table_name: Nullable<string>;
  address: Nullable<string>;
  /** Null while the charge for the place is not known. */
  delivery_fee_bdt: Decimal;
  items: Json<
    {
      productId: string;
      sourceProductName: string;
      quantity: number;
      unitPriceBdt: number | null;
      choices: { option: string; name: string }[];
      note?: string;
    }[]
  >;
  needed_at: Nullable<string>;
  /** What the customer has not said yet. */
  gaps: Json<{ need: string; item?: string; option?: string }[]>;
  note: Nullable<string>;
  /** What the customer says they paid, which nobody has checked. */
  payment_claim: Nullable<string>;
  order_id: Nullable<string>;
  reason: Nullable<string>;
  decided_by: Nullable<string>;
  decided_at: Nullable<Date>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface SalesMapSettingsTable {
  id: Generated<number>;
  default_engine: Generated<"google" | "geoapify">;
  google_browser_key: Nullable<string>;
  google_map_id: Nullable<string>;
  google_server_key: Nullable<string>;
  geoapify_key: Nullable<string>;
  updated_at: Generated<Date>;
}

export interface SalesImportBatchesTable {
  id: Generated<string>;
  created_by: Nullable<string>;
  imported_orders: Generated<number>;
  new_businesses: Generated<number>;
  linked_businesses: Generated<number>;
  created_at: Generated<Date>;
}

export interface SalesTenantTables {
  sales_businesses: SalesBusinessesTable;
  sales_products: SalesProductsTable;
  sales_orders: SalesOrdersTable;
  sales_order_items: SalesOrderItemsTable;
  sales_order_stages: SalesOrderStagesTable;
  sales_courier_configs: SalesCourierConfigsTable;
  sales_webhook_events: SalesWebhookEventsTable;
  sales_settings: SalesSettingsTable;
  sales_payments: SalesPaymentsTable;
  sales_order_drafts: SalesOrderDraftsTable;
  sales_stock_movements: SalesStockMovementsTable;
  sales_riders: SalesRidersTable;
  sales_map_settings: SalesMapSettingsTable;
  sales_import_batches: SalesImportBatchesTable;
}

type Camel<S extends string> = S extends `${infer Head}_${infer Tail}`
  ? `${Head}${Capitalize<Camel<Tail>>}`
  : S;

/** The tenant tables as Kysely's CamelCasePlugin exposes them. */
export type CamelCaseTables<DB> = {
  [T in keyof DB as Camel<T & string>]: {
    [C in keyof DB[T] as Camel<C & string>]: DB[T][C];
  };
};

// ── Public (cross-workspace) tables ─────────────────────────────────────────

export interface SalesWebhookRoutesTable {
  company_id: string;
  provider: string;
  key_hash: string;
  created_at: Generated<Date>;
}

export interface PlanLimits {
  members: number | null;
  connections: number;
  businesses: number | null;
  ordersPerMonth: number | null;
}
export type BillingCycle = "monthly" | "yearly";
export type PaymentMethod = "bkash" | "nagad" | "rocket" | "bank" | "cash" | "paystation";
export type PaymentStatus = "pending" | "approved" | "rejected";

export interface PlansTable {
  code: string;
  name: string;
  description: Generated<string>;
  price_monthly_bdt: number;
  price_yearly_bdt: number;
  limits: unknown;
  features: string[];
  is_active: Generated<boolean>;
  sort_order: Generated<number>;
  is_featured: Generated<boolean>;
  updated_at: Generated<Date>;
}

/** `unpaid`: opened without a trial, and nothing was paid yet. */
export type SubscriptionStatus = "unpaid" | "trialing" | "active";

export interface CompanySubscriptionsTable {
  company_id: string;
  plan_code: string;
  status: SubscriptionStatus;
  billing_cycle: Generated<BillingCycle>;
  current_period_end: Date;
  suspended_at: Nullable<Date>;
  suspended_reason: Nullable<string>;
  /** The last email about the end of a period, and the period it was about. */
  reminder_stage: Nullable<"soon" | "ended" | "read_only">;
  reminder_for: Nullable<Date>;
  reminder_tried_at: Nullable<Date>;
  /** Null until the mail provider took it. */
  reminder_sent_at: Nullable<Date>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface BillingPaymentsTable {
  id: Generated<string>;
  company_id: string;
  plan_code: string;
  billing_cycle: BillingCycle;
  amount_bdt: number;
  method: PaymentMethod;
  reference: string;
  payer_note: Nullable<string>;
  status: Generated<PaymentStatus>;
  review_note: Nullable<string>;
  submitted_by: Nullable<string>;
  reviewed_by: Nullable<string>;
  reviewed_at: Nullable<Date>;
  /** Paid through the gateway's sandbox: no real money. */
  is_test: Generated<boolean>;
  created_at: Generated<Date>;
}

export type GatewayMode = "sandbox" | "live";
export type CheckoutStatus =
  | "started"
  | "paid"
  | "failed"
  | "expired"
  | "review";

export interface BillingCheckoutsTable {
  id: Generated<string>;
  invoice: string;
  company_id: string;
  plan_code: string;
  billing_cycle: BillingCycle;
  amount_bdt: number;
  mode: GatewayMode;
  merchant_id: string;
  status: Generated<CheckoutStatus>;
  gateway_trx_id: Nullable<string>;
  gateway_method: Nullable<string>;
  note: Nullable<string>;
  payment_id: Nullable<string>;
  created_by: Nullable<string>;
  checked_at: Nullable<Date>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PlatformSettingsTable {
  key: string;
  value: unknown;
  updated_at: Generated<Date>;
}

export interface ContactMessagesTable {
  id: Generated<string>;
  name: string;
  email: string;
  phone: Nullable<string>;
  company: Nullable<string>;
  topic: string;
  message: string;
  handled_at: Nullable<Date>;
  created_at: Generated<Date>;
}

export interface PlatformAdminsTable {
  user_id: string;
  /** Sealed with the credential keyring. */
  totp_secret: Generated<string | null>;
  totp_confirmed_at: Generated<Date | null>;
  totp_last_step: Generated<string | null>;
  recovery_code_hashes: Generated<string[]>;
  created_at: Generated<Date>;
}

export interface PlatformAuditLogsTable {
  id: Generated<string>;
  actor_id: Nullable<string>;
  company_id: Nullable<string>;
  action: string;
  details: unknown;
  created_at: Generated<Date>;
}

export interface SaasPublicTables {
  sales_webhook_routes: SalesWebhookRoutesTable;
  plans: PlansTable;
  company_subscriptions: CompanySubscriptionsTable;
  billing_payments: BillingPaymentsTable;
  billing_checkouts: BillingCheckoutsTable;
  platform_settings: PlatformSettingsTable;
  contact_messages: ContactMessagesTable;
  platform_admins: PlatformAdminsTable;
  platform_audit_logs: PlatformAuditLogsTable;
}
