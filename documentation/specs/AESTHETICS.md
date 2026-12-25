# Aesthetics — Visual Language

## 1. Intent & Vibe

ProdWatch uses a dark inventory workspace with burgundy accents. Use the current warehouse table and cashier layout as references for data density and interaction. Translated text should fit the same controls and remain readable.

## 2. Color Palette

Use the semantic tokens in [styles.css](../../frontend/src/styles.css). The base background is oklch(0.145 0.005 20), cards use oklch(0.185 0.008 20), and the primary action uses oklch(0.42 0.135 15). Use the existing success, warning and destructive tokens for stock and transaction states.

## 3. Typography

IBM Plex Sans is the body face. Headings use Orbitron with Space Grotesk as a fallback. Share Tech Mono is available for identifiers. Preserve tabular numeric alignment in prices, quantities and totals.

## 4. Spacing, Density & Shape

Use existing table, form and dialog spacing. The base corner radius is 0.625rem. Standard buttons use h-9, compact controls h-8. Reuse the spacing of the surrounding screen when adding a control.

## 5. Component Style

Use the existing Radix-based primitives in frontend/src/components/ui and Lucide icons. Give icon-only controls accessible labels in the active language. Keep inventory and currency values visually distinct from their descriptive labels.

## 6. Motion & Interaction

Retain the existing button hover, focus and disabled states. Use the existing notification, empty-state and table-loading components. Keep error and recovery messages specific to the operation.

## 7. Layout Principles

Use the existing authenticated shell, sidebar and top bar. Check narrow screens and long Spanish labels in dialogs, buttons, tables and checkout totals. Keep the selected warehouse visible at the point where a movement is posted.

## 8. Accessibility Floor

Preserve keyboard access, visible focus, meaningful field labels and dialog focus management. Give status colors a text equivalent. Verify the page language follows the selected language and that changing it preserves focus where practical.

### Language selector and translated controls

Show the language choice as **English / Español**, in the account flow and in the signed-in shell. Keep its accessible name in the active language. A keyboard user should be able to switch languages while keeping an open form or cart. Maintain readable labels at narrow widths and translate nonvisual controls such as dialog close buttons and quantity controls alongside the visible text. Include a product name with accents and a long SKU when checking table and receipt layouts. [Language selector](../../frontend/src/components/LanguageSwitch.tsx)

## 9. Visual Constraints

Keep the established palette, layout density, heading hierarchy and semantic tokens when extending existing workflows. Reserve the existing decorative effects for the surfaces that already use them.
