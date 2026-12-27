# Product Requirements Document (PRD)

## 1. Product and audience

This expansion builds on the [original product brief](../archive/original-product-brief.md). A shop owner in Venezuela or Germany should be able to answer “What do I have, where is it, and why did the quantity change?” from the first delivery onward. When the business opens a second location, the same workspace, catalog and stock history must continue to work. Larger operators need warehouse-level accountability and consolidated reporting. Businesses that sell through ProdWatch also need locally meaningful prices, payments and receipts.

## 2. Available in this application

An owner signup creates an isolated workspace and admin account. Admins provision staff in that workspace. Inventory staff maintain the warehouse and product catalogs, search by SKU, filter quantities by location and record inbound, outbound, transfer and adjustment movements. The dashboard summarizes activity and low stock. Audit entries identify the user and affected record.

Cashiers build a cart across warehouses and record a sale. The API checks prices and stock, applies the workspace tax rate and posts a stock movement for each line. A receipt can be printed immediately after checkout and the sale appears in transaction history. Admins can configure tax and receipt details and use the API to refund or void an eligible sale. [Walkthrough and roles](../guides/using-prodwatch.md)

Owners can set the shop's country, base currency, business time zone and sales preference. Existing catalog prices retain their USD denomination. New prices default to the chosen base currency and can be explicitly repriced. Checkout accepts a cart in one currency, records the denomination on the sale, and uses the currency's minor-unit precision. Older transactions have an unknown denomination. Exchange rates and payments in a different currency are planned. [Settings and transaction contracts](../../backend/API.md#settings)

## 3. Regional expansion requirements

The outcomes below describe the intended expansion for businesses in Venezuela and Germany. Opening-stock imports, barcode receiving and physical counts with attributed corrections are available in both languages. Employees work within the sites an administrator assigns in Users & Roles. Stock, sales, count history and audit summaries use that site scope. Staged transfers, consolidated exports, tender conversion and fiscal issuance are expansion requirements. The current walkthrough above covers operations available today.

| User | Required outcome |
| --- | --- |
| Shop owner | Choose business country, time zone and currency, name one location, use inventory independently of checkout, and invite an employee with their own language preference. |
| Stockroom worker | Import opening stock, scan a delivery by barcode, receive pieces, cases or measured quantities, and count and explain differences. |
| Multi-site operator | Add locations without duplicating products. Dispatch, track, receive and reconcile transfers within authorized sites. |
| Regional manager or owner | Search a large catalog, compare authorized warehouses, reconcile totals including in-transit stock, and export results. |
| Cashier | Quote and settle a sale using the correct product taxes, currency, rounding, payment methods and change. Reproduce the amounts later. |
| Merchant issuing receipts | Use an existing till integration or a validated local issuance path. Link reprints and corrections to the original sale. |

### Currency selection and payments

A shop can choose any ISO 4217 monetary currency with a defined minor unit as its base currency, independently of its country and employees' interface languages. The selector uses the currency registry and shows the code alongside the localized name so currencies with the same symbol are distinguishable. USD, VES and EUR are examples.

Catalog prices, checkout, receipts, exports and settlement must use the currency recorded for the amount. Apply that currency's precision when booking money, including zero, two, three or four fractional digits. Support payment in a different currency wherever the shop accepts it and an explicit rate is available. Record the currency pair, rate direction, rate used, amount tendered and change on the sale. Group totals by currency or show an explicit conversion. Changing a setting cannot convert existing prices or rewrite earlier receipts.

### Interface language across the application

A shop employee must be able to use the entire web app in English or Spanish. A first-time visitor using a Venezuelan Spanish browser sees Spanish on arrival. Visitors can choose English or Español before signing in, and each employee can change their own language later without losing an unfinished form or cart. The choice persists on reload.

This requirement covers every role and every current and future screen. It includes sign-up, email confirmation, mode selection, dashboard, products, warehouses, stock movements, staff, audit history, settings, cashier, cart, transaction history and receipts. Navigation, dialogs, filters, table headings, tooltips, accessible names, validation messages, notifications, empty states and recovery pages must use the selected language. Merchant-entered product names, SKUs and identifiers retain their original values. Changing language preserves the transaction currency, amounts and business time zone.

Verify the rendered interface in both languages for every route and its relevant states. A Venezuelan employee must be able to sign in, receive stock, find a product, make a sale, print a receipt and find that transaction again entirely in Spanish. An English fallback for a missing Spanish message on any supported screen fails the coverage check.

## 4. Scope boundaries

General-ledger accounting, payroll, payment processing/acquiring, intercompany accounting and cross-border tax consolidation are outside this expansion. The product covers recording payments and reconciling stock and sales. A business operating legal entities in both countries needs a separate decision on entity boundaries before consolidated financial reporting.

## 5. Regional expansion acceptance criteria

- A new owner can import inventory and complete a count in English or Spanish with sales disabled. Both languages are available in either country, from sign-in through checkout. Employees can switch languages without losing the cart or changing the currency or business date. Adding a warehouse preserves product identifiers, opening balances and movement history.
- A shipment of ten with eight received leaves two traceable in transit. Retried operations preserve quantities. Staff views, writes, reports and exports respect their authorized locations.
- A larger pilot agrees workload and response-time targets, meets them under concurrent use, and reproduces balances from an isolated restore.
- German and Venezuelan sample baskets reconcile to their stored taxes, tender and change. A later settings or exchange-rate change leaves the original sale reproducible.
- Inventory rollout, sales recording, and official fiscal issuance have independent acceptance gates.
