/** How a bank line came about, read from the start of its booking text. */
export type Kind =
  | 'card' // debit-card purchase
  | 'twint-purchase' // TWINT payment to a shop
  | 'twint-in' // TWINT money received (person or shop refund)
  | 'twint-out' // TWINT money sent to a person
  | 'credit' // incoming bank transfer
  | 'payment' // outgoing e-banking payment
  | 'standing-order'
  | 'direct-debit' // LSV / Système de recouvrement direct
  | 'batch' // grouped payment the export did not itemize
  | 'batch-item' // one line of an itemized grouped payment
  | 'card-item' // one purchase or refund on a credit-card bill, from the card's own export
  | 'transfer' // between the user's own accounts
  | 'cash' // ATM withdrawal
  | 'fee' // bank and card fees
  | 'interest' // interest, member-share dividend, cashback
  | 'refund' // card purchase refunded by the merchant
  | 'closing' // year-end closing line
  | 'other';

/** One line as it appears in a Raiffeisen CSV export, continuation lines folded into `details`. */
export interface RawRow {
  iban: string;
  booked: string; // YYYY-MM-DD
  valuta: string; // YYYY-MM-DD
  text: string;
  amount: number; // signed CHF
  balance: number;
  details: string[];
  source: string; // file name
  line: number; // 1-based line in the file
}

export type AccountRole = 'main' | 'pillar3a' | 'revolut';

export interface Account {
  iban: string;
  role: AccountRole;
  name: string;
}

export interface Txn {
  id: string;
  account: string; // IBAN
  booked: string; // booking date, YYYY-MM-DD
  /** When the money actually moved: the purchase date for card lines, else the booking date. */
  date: string;
  time?: string; // HH:MM when the text gives one
  text: string; // booking text as exported
  details: string[]; // continuation lines (payee address, purpose, ...)
  amount: number; // signed CHF
  balance: number | null; // account balance after booking; null for split items
  kind: Kind;
  /** Cleaned shop, payee, payer or person. */
  counterparty: string;
  fx?: { currency: string; amount: number };
  parentId?: string; // set on items split out of a grouped payment or a card bill
  source: string;
  /** Position in the export: orders bookings that share a date (later = higher). */
  seq: number;
}

export type GroupType = 'income' | 'expense' | 'savings' | 'internal';

export interface Category {
  id: string; // "group.category"
  name: string;
  group: string;
}

export interface Group {
  id: string;
  name: string;
  type: GroupType;
  note?: string;
  categories: Category[];
}

export interface Taxonomy {
  groups: Group[];
  byCategory: Map<string, Category>;
  byGroup: Map<string, Group>;
}

/** A rule's conditions. Every given condition must hold. Text conditions are case-insensitive regexes. */
export interface RuleWhen {
  counterparty?: string;
  text?: string;
  details?: string;
  any?: string; // matches counterparty, text or details
  kind?: Kind | Kind[];
  direction?: 'in' | 'out';
  min?: number; // absolute amount, inclusive
  max?: number; // absolute amount, inclusive
  from?: string; // effective date, inclusive
  to?: string; // effective date, inclusive
  account?: AccountRole;
  /** An account with this role is loaded, and its lines span the line's date (first and last day included). */
  tracked?: AccountRole;
  abroad?: boolean; // paid in a foreign currency
}

export interface Rule {
  when: RuleWhen;
  category: string;
  /** Display name for the counterparty; defaults to the cleaned counterparty. */
  merchant?: string;
  /** With "net shared costs" on, the line counts against this category instead (e.g. rent share → rent). */
  offset?: string;
  note?: string;
}

export interface Overrides {
  /** Keyed by merchant display name. */
  merchants: Record<string, { category: string }>;
  /** Keyed by transaction id. */
  transactions: Record<string, { category: string }>;
}

export interface Categorized extends Txn {
  category: string;
  /** Category to use when shared costs are netted; equals `category` unless a rule says otherwise. */
  netCategory: string;
  merchant: string;
  /** Where the category came from, for the "why" shown in the table. */
  via: 'transaction' | 'merchant' | 'rule' | 'default';
  ruleIndex?: number;
}

export interface DataPayload {
  transactions: Txn[];
  accounts: Account[];
  files: { name: string; rows: number; from: string; to: string }[];
  checks: { account: string; rows: number; breaks: number }[];
  /** Booked balances, from the bookings as the bank made them (grouped payments whole). */
  balances: Balances;
  config: { taxonomy: RawTaxonomy; rules: Rule[] };
  overrides: Overrides;
}

export interface Balances {
  /** Per account, the balance before its first booking on record. */
  opening: Record<string, number>;
  /** Per month with bookings, each account's balance at its end (carried forward when it had none). */
  months: { month: string; byAccount: Record<string, number> }[];
}

/** Taxonomy as written in config/categories.yaml. */
export interface RawTaxonomy {
  [groupId: string]: {
    name: string;
    type: GroupType;
    note?: string;
    categories: Record<string, string>;
  };
}
