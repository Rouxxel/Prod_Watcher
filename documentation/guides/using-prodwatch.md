# Using ProdWatch

This walkthrough follows a box of twelve items from receipt to sale. Use a demonstration workspace if you want to try the example. Recording a movement or completing checkout changes the workspace's stock history.

## Sign in and choose a language

An owner opens `/signup` to create an isolated business workspace, confirms their email if prompted, then signs in at `/login`. A new workspace starts with an empty catalog. For an existing business, ask its admin to create your staff account under **Users** and sign in with that account. A separate owner signup creates a separate catalog.

Use the visible **English / Español** selector on the account screens or in the workspace. A new visitor with Spanish first in their browser's supported language preferences sees Spanish, including for `es-VE`. The browser remembers an explicit choice. After sign-in, a saved account preference takes precedence. You can change the language while filling a form or building a cart. Merchant-entered names, SKUs, receipt text and quantities keep their values.

## Find your workspace

| Role | Typical tasks |
| --- | --- |
| Admin | Set up the business, manage staff, manage the catalog, record movements and complete sales. |
| Warehouse manager | Manage warehouses, maintain products, record stock movements and review transactions. |
| Warehouse worker | Create or update products and record receipts, transfers, dispatches and adjustments in Inventory. |
| Inspector | Inspect stock, movement and audit history, and review transactions. |
| Cashier | Find available items, review the cart, complete checkout and review sales in Selling. |

The top bar lets people with access to both modes switch between **Inventory** and **Selling**. Role checks also apply at the API. An admin can provision or deactivate staff, reset a staff password and manage roles from **Users**. [Endpoint permissions](../../backend/API.md#roles)

## Receive stock at one location

1. In **Inventory → Warehouses**, choose **Add first location** and enter a name and address, for example *Main shop*. If the workspace already has a location, use it or choose **Add warehouse** to add another. Existing product IDs and stock stay with their locations. In **Products**, add an item with its SKU, price and default warehouse. For this example, use a new item with zero opening stock.
2. Open **Stock movements** and create an inbound movement. Select the product, enter **12**, choose *Main shop* as the destination and enter the supplier as the provider. Save the movement.
3. In **Products**, filter by *Main shop*. The example item now has **12** available there. Without a warehouse filter the product list shows stock at the item's default warehouse.
4. To move stock internally, choose **Transfer**, a source and a different destination. To record an external dispatch, use **Out** and supply the recipient. For a shelf count, follow the [physical count workflow](#physical-count-history). **Stock movements** shows the postings behind the balance.

The workspace header shows your **Working location**. With one available site, receiving and checkout use it automatically. With several sites, choose one in the header. Switching pages keeps the selection. Recording a movement remembers its source or receiving location. Dashboard totals still cover all permitted sites, and products use the shared workspace catalog. If an administrator revokes a location, refreshing removes the saved selection. With no assignments, an employee sees **No assigned location** until an administrator updates **Users & Roles**. A movement form also rechecks the location before posting and preserves the draft if the location is no longer available.

## Sell an item and check the result

1. In **Selling → Cashier**, choose *Main shop*. Search by name or SKU, add the item and set quantity to **2**. Each line keeps its warehouse, so you can add items from a second location to the same cart.
2. Review quantities, subtotal, the workspace tax and total. Complete checkout in **Cashier**. The API validates prices and stock, records the transaction and posts outbound stock movements.
3. Use **Print** in the receipt dialog after checkout. **Transactions** shows the sale ID, cashier, quantity, total, status and time. The receipt uses the business name, logo, tax label and footer configured for the workspace.
4. Return to **Products**, choose *Main shop* and check for **10** remaining. **Stock movements** shows the outbound posting. For an authorized refund or void, the admin API reverses stock to the sale's original warehouses. [Sales and reversals](../../backend/API.md#transactions-pos)

## Configure the business

Admins use **Settings** for business identity, contact details, the workspace tax rate, receipt presentation and the single- or multi-location display preference. The form accepts the tax rate as a percentage. The API uses a decimal fraction, so **16%** in the form corresponds to `0.16` on the API.

The settings API also accepts a business country (`DE` or `VE`), a base currency, an IANA time zone and a sales-enabled preference. These are workspace settings shared by staff. The current web form covers the fields listed above. Prices in the web client currently display in USD and times use the browser's time zone. Saving regional settings alone does not change checkout availability or convert existing amounts. [Settings API](../../backend/API.md#settings) · [Regional requirements](../specs/PRD.md)

### Receiving and selling by unit or case

Choose a base unit when creating a product. Pieces use whole quantities. Kilograms and liters support up to three decimal places. For packaged stock, enter the base quantity in one case and optionally enter distinct barcodes for the individual unit and case. Keep leading zeroes when entering barcodes.

In a stock movement, scan a barcode into the barcode field and press Enter, or select the product manually. Choose the unit or case, enter the quantity, and review the base-unit total before recording. Two cases of 24 pieces record 48 pieces. A code without a unique match requires a new scan or manual selection.

At the cashier, choose the selling warehouse and scan or select the product. Confirm the measured or case quantity before adding it to the cart. Select the quantity on a measured or packaged cart line to change it. Use the decimal separator for the current language, such as `0.750` in English or `0,750` in Spanish.

### Preparing an opening-stock spreadsheet

Open **Products → Import opening stock** (**Productos → Importar inventario inicial**). Owners, warehouse managers and warehouse workers can import with sales disabled. Select the location and download its TSV template. Fill in one row per opening adjustment. Format SKU and barcode columns as text before entering codes such as `0007`. Each row needs a warehouse ID, unit and quantity. Use the product’s base unit (`PIECE`, `KG` or `L`) or `CASE` for a configured case, and a decimal point for file quantities such as `0.750`.

Upload the tab-separated file or paste its cells. Map custom column headings, then choose **Preview stock**. The preview shows converted quantities and the original row number for each error. Fix the source and preview again. Once all rows are valid, confirm the listed locations and choose **Post opening stock**. Each row adds to the current balance at its location. [Spreadsheet format and examples](../../backend/API.md#opening-stock-preview)

If a connection drops, choose **Check last import receipt** in the same browser tab, including after a reload. The server returns the saved count when the import completed. If no receipt is available, retry the same reviewed sheet. The browser retains the last import key and preview ID for the signed-in user in the tab. Spreadsheet contents are held in memory only. [Confirmation and receipt](../../backend/API.md#confirm-or-retrieve-opening-stock)

### Physical count history

In **Stock movements → Physical counts** (**Movimientos de inventario → Conteos físicos**), start a count for the product and warehouse before counting the shelf. Open **Count history** (**Historial de conteos**) to resume a count or see who recorded a correction and when. Review intervening movements and recount if someone received, moved, or sold stock during the count. Submit the observed base quantity and reason with the reviewed cutoff. For example, recording 47 pieces against an expected 48 adds one deducted piece to movement history. The count records the reason, employee and time. Retry the same finalization if its response is lost. [Physical count endpoints](../../backend/API.md#physical-inventory-counts)

### Assign an employee to warehouses

Open **Users & Roles**, find the employee, and choose **Assigned locations** (**Usuarios y roles → Ubicaciones asignadas** in Spanish). Select one or more warehouses and save. Clear all checkboxes to remove the assignments. If another administrator edits the selection first, reload and review it before saving.

Administrators manage the whole workspace. Existing employees and new hires start with an empty selection. Employees can work only at their assigned locations. An employee with an empty selection can still look up shared products, but has no warehouse balances, receipts or stock operations. Assign at least one site for receiving or selling. A manager can edit their assigned locations. Only an administrator creates new locations.

### Retrying a receipt or sale

If a stock movement or checkout loses its connection, retry the same entry in the same browser tab. ProdWatch reuses its posting identifier and returns the original result when the server already recorded it. A successful submission clears that identifier so a later identical receipt or sale can be posted separately.

## Shipment receiving in the inventory workspace

From Stock Movements, choose **Record movement** and select **Immediate transfer** to post both sites at once, or **Ship for later receipt** to review the product, quantity, source and destination before dispatch. Shipment destinations come from the source site's routing list. Only staff assigned to the destination can receive or record a loss there. Administrators can post at either site.

Open **Shipments** to review dispatched, received, lost and in-transit quantities and the employee and time for each event. Dispatching ten and receiving eight adds eight to destination stock and leaves two in transit. For a later receipt or loss, enter the remaining quantity and a reason. Administrators also see company-wide on-hand stock summed across sites and outstanding shipments for the same product. A repeated submission after an unacknowledged response uses the same operation identity.
