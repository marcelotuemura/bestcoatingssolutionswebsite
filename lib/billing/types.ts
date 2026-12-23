export type Money = number;

export type BillingSettings = {
  company_name: string;
  company_address: string;
  company_phone: string;
  company_email: string;
  company_website: string;
  default_tax_rate: number;
  default_deposit_percent: number;
  card_surcharge_percent: number;
  card_surcharge_enabled: boolean;
  payment_instructions: string;
  /** Phone or email customers send Zelle payments to. */
  zelle_contact: string;
  estimate_terms: string;
  invoice_terms: string;
  estimate_valid_days: number;
  invoice_due_days: number;
  default_labor_rate: number;
  default_markup_percent: number;
  tax_on_surcharge: boolean;
};

export type Customer = {
  id: string;
  display_name: string;
  company_name: string;
  email: string;
  phone: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
  notes: string;
  created_at: string;
};

export type Craft = {
  id: string;
  customer_id: string;
  kind: 'marine' | 'aviation' | 'other';
  name: string;
  make: string;
  model: string;
  year: number | null;
  length_ft: number | null;
  identifier: string;
  location: string;
  notes: string;
};

export type LineItem = {
  id: string;
  position: number;
  kind: 'labor' | 'parts' | 'materials' | 'other';
  description: string;
  details: string;
  quantity: number;
  unit: string;
  unit_price: number;
  taxable: boolean;
  line_total: number;
  supply_id: string | null;
};

export type EstimateStatus =
  'draft' | 'sent' | 'accepted' | 'declined' | 'void';
export type InvoiceStatus =
  'draft' | 'sent' | 'partially_paid' | 'paid' | 'void';
export type WorkOrderStatus =
  'open' | 'scheduled' | 'in_progress' | 'completed' | 'invoiced' | 'cancelled';

type DocBase = {
  id: string;
  number: string;
  customer_id: string;
  craft_id: string | null;
  title: string;
  notes: string;
  terms: string;
  issue_date: string;
  tax_rate: number;
  subtotal: number;
  taxable_subtotal: number;
  tax_amount: number;
  /** Card surcharge %, editable per document (0 = none). */
  surcharge_percent: number;
  surcharge_amount: number;
  labor_rate: number;
  labor_subtotal: number;
  supplies_subtotal: number;
  total: number;
  public_token: string;
  sent_at: string | null;
  created_at: string;
  customer_name?: string;
  customer_email?: string;
};

export type Estimate = DocBase & {
  status: EstimateStatus;
  valid_until: string;
  deposit_mode: 'percent' | 'fixed';
  deposit_percent: number;
  deposit_fixed: number | null;
  deposit_amount: number;
  deposit_paid: number;
  accepted_at: string | null;
  accepted_name: string | null;
  accepted_ip: string | null;
  accepted_via: 'click' | 'deposit_payment' | 'staff' | null;
  work_order_id: string | null;
  /** How the customer said they will pay the deposit. */
  deposit_method?: DepositOption | null;
};

export type PaymentOption = 'card' | 'wire' | 'zelle' | 'check' | 'cash';
export type DepositOption = Extract<PaymentOption, 'card' | 'wire' | 'zelle'>;

export type Invoice = DocBase & {
  /** How the customer may pay; null until someone chooses. */
  payment_methods: PaymentOption[] | null;
  /** Deposit in advance? null until someone answers. */
  deposit_requested: boolean | null;
  deposit_mode: 'percent' | 'fixed';
  deposit_percent: number;
  deposit_fixed: number | null;
  deposit_amount: number;
  deposit_due_date: string | null;
  status: InvoiceStatus;
  due_date: string;
  estimate_id: string | null;
  work_order_id: string | null;
  amount_paid: number;
  balance_due: number;
  paid_at: string | null;
};

export type WorkOrder = {
  id: string;
  number: string;
  estimate_id: string | null;
  customer_id: string;
  craft_id: string | null;
  status: WorkOrderStatus;
  title: string;
  description: string;
  scheduled_date: string | null;
  completed_at: string | null;
  invoice_id: string | null;
  created_at: string;
  customer_name?: string;
  estimate_number?: string | null;
  invoice_number?: string | null;
};

export type Payment = {
  id: string;
  estimate_id: string | null;
  invoice_id: string | null;
  purpose: 'deposit' | 'payment';
  method: string;
  amount: number;
  surcharge_amount: number;
  refunded_amount: number;
  reference: string;
  note: string;
  received_at: string;
  stripe_payment_intent_id: string | null;
};

export type PaymentLink = {
  id: string;
  document_type: 'estimate' | 'invoice';
  document_id: string;
  purpose: 'deposit' | 'balance' | 'partial';
  amount: number;
  surcharge_percent: number;
  surcharge_amount: number;
  total_charged: number;
  stripe_checkout_session_id: string | null;
  url: string | null;
  status: 'pending' | 'open' | 'completed' | 'expired' | 'cancelled';
  created_at: string;
  expires_at: string | null;
};

export type ActivityEntry = {
  id: number;
  action: string;
  detail: Record<string, unknown>;
  created_at: string;
};

export type EmailLogEntry = {
  id: string;
  to_email: string;
  subject: string;
  provider: 'resend' | 'test';
  status: 'sent' | 'test_logged' | 'failed';
  error: string | null;
  created_at: string;
};

export type DocumentBundle<T> = {
  doc: T;
  customer: Customer;
  craft: Craft | null;
  items: LineItem[];
  payments: Payment[];
  links: PaymentLink[];
  activity: ActivityEntry[];
  emails: EmailLogEntry[];
  settings: BillingSettings;
};
