# External till imports

Workspace administrators can link a sale already issued by a till through
`POST /api/v1/transactions/external-sales`. Authenticate as a workspace
administrator and choose a stable provider name and a reference unique to that
till's issued document. References are case-sensitive and retain whitespace.
The same provider and reference can be used independently in different workspaces.

## Link an existing ProdWatch receipt

If the sale was already booked in ProdWatch, supply its exact receipt
`transactionId`. The import stores the external reference and preserves the
existing inventory movements, tax, tenders, and settlement.

```json
{
  "provider": "Sample Till",
  "externalReference": "Store 04 / Sale 1539",
  "issuedAt": "2026-08-11T13:27:20Z",
  "transactionId": "91cfc95f-8e3b-49e5-a0cd-d2e25207008d"
}
```

Use an existing receipt ID only after reconciling it against the issued sale.
One ProdWatch receipt can be linked to one external sale identity. A receipt
from another workspace returns HTTP 404.

## Book an issued sale for the first time

Use this path only if ProdWatch has no receipt for the issued sale. Obtain a
current quote from `POST /api/v1/transactions/quote` for the issued products,
quantities, and warehouses. Supply `sale` in the regular checkout format with
the quote token, issued line prices, currency, subtotal, tax, total, and recorded
tenders. Include the checkout `changeCurrency` when needed. Supply
`expectedChange` with `currency` and `amount` if the till issued change.

Booking uses current ProdWatch product, warehouse, price, tax, stock, and tender
validation. The issued subtotal, tax, total, and change must agree exactly with
the resulting booking. Quotes that no longer match, insufficient stock, and
conflicting amounts fail atomically. A successful import posts the standard
sale, stock deduction, and tender records. Retain the original import request
for retries.

## Apply a full correction

Send the issued refund or void to
`POST /api/v1/transactions/external-sales/corrections` with its own reference
and the original sale reference. Both references use the same provider.

```json
{
  "provider": "Sample Till",
  "externalReference": "Store 04 / Refund 218",
  "originalExternalReference": "Store 04 / Sale 1539",
  "issuedAt": "2026-08-12T10:18:00Z",
  "type": "REFUND"
}
```

The supported correction types are `REFUND` and `VOID`. ProdWatch reverses
the entire original booking once, restoring its stock and recording the
correction against its original currency and tender methods. An already reversed
receipt cannot be reversed again through either correction route.

Both endpoints return HTTP 200 with the provider, external reference, ProdWatch
transaction ID, and optional issuance timestamp. A correction also returns its
original external reference and correction type. Repeating the original
request returns the same mapping. Reusing a reference for a changed request,
or attempting to link the same receipt under a second sale identity, returns
HTTP 409 with `EXTERNAL_SALE_REFERENCE_CONFLICT`.

The optional `issuedAt` preserves the source instant as immutable import
metadata. Daily settlement uses the existing receipt's booking day or, for a
new sale or correction, the day ProdWatch posts the event in the workspace
time zone. A late import enters settlement on its ProdWatch posting day.
