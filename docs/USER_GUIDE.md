# User guide

For the people who use the system in the shop: the owner, managers, cashiers and the stock keeper.
You only see the menu items your role allows. If something below is missing for you, your role
doesn't include it; ask the owner.

## 1. Getting started

- **Sign in** with the email and password the owner gave you. Change the password at once:
  your name (top right) → **My profile** → new password.
- **Forgot your password?** The "Forgot your password?" link on the sign-in page emails you a reset link.
  The owner can also set a new password for you in **Users**.
- **Signing out**: always sign out on a shared computer. If you leave the shop, the owner
  deactivates your account and it stops working everywhere at once.
- Too many wrong passwords block sign-in for a few minutes. Wait and try again.
- Everything you do is recorded with your name in the audit log. Use your own account only.

**Moving around.** The menu on the left groups the screens. Lists have a search box, filters, sort
by clicking a column title, and page controls under the table (choose how many rows per page).
A thin bar at the top of the screen means a page is loading.

**Dates.** Every date (payment dates, invoice and due dates, report and list periods) is picked
from a calendar: click the date box, choose the month and year from the menus at the top, and
click the day. **Today** picks today; **Clear** (or the ✕ in the box) empties an optional date.
Days that aren't allowed (a payment date in the future, a due date before the invoice date) are
greyed out.

## 2. Selling at the till (Point of sale)

The till shows the products as cards with their photo, price and stock. The sale itself opens
in a panel on the right from the **Cart** button (top right, next to **Sales history**). The
button shows how many products are on the sale and the total; when you scroll down, a round cart
button stays in the bottom corner. The panel has four numbered parts (**1 Items**,
**2 Customer**, **3 Discount & totals**, **4 Payment**), with the total and **Complete sale**
always at the bottom. **Esc** or **F2** closes it.

1. **Find the product** and press **Add** on its card (pressing again adds one more):
   - **Search** (**F2**): part of the name, the SKU, the part number, the brand or the vehicle,
     e.g. `corolla 2015 filter`. The cards narrow as you type.
   - **Scan** the barcode (or type a code and press **Enter**): the product goes straight onto the
     sale. With several matches, **Enter** moves to the cards; use the arrow keys and **Enter**.
   - **Filters**: category (its subcategories included), brand, the customer's vehicle
     (make → model → year), and **In stock only**. **Clear** resets them.
   - **Sort**: best sellers (the last 90 days, the default), name, price or most in stock. The sort
     and the in-stock choice are remembered on this computer.
   - Each card shows the stock left (amber when low), and how many are already on the sale. **Add**
     is greyed out when the product is out of stock, has no price, or all its stock is already on
     the sale. More cards load as you scroll (or press **Show more**).
2. Open the **Cart** and change the **quantity** if needed. Each line shows the stock left. A line
   that can't be sold (no stock, no price, inactive) is marked: remove it. With the cart open you
   can still scan: the code box at the top of **Items** adds the product.
3. **Discount** (optional) on a line or on the whole bill. Up to the shop's limit (10% unless the
   owner changed it) anyone can give; more needs a manager.
4. **Customer** (**F4** opens the cart here): leave empty for a walk-in sale, or choose a registered customer.
   For a walk-in you may type a name and phone for the receipt.
5. **Payment** (**F8** opens the cart at "Cash received"): pick the method and amount. For cash, type what the customer handed over
   and the till shows the **change**. Up to 5 payments can be combined (e.g. part cash, part card);
   together they must equal the total.
6. **On account (credit)**: only for a registered customer with a credit limit. Tick
   **"Put on the customer's account"** to put the unpaid rest on their account. The till shows
   their available credit and whether they have overdue bills; the sale is refused if it goes over
   the limit or they are overdue, unless a manager overrides with a reason.
7. **Complete** with **F9** (or Ctrl+Enter). The first press opens the cart so you see the total
   and payment; press it again to complete. Print the receipt (80 mm) or the A4 invoice. Press
   **Enter** for the next sale.

Good to know:
- Prices come from the system, not from the till. If a price changed while the sale was open, the
  till warns you and refreshes the total before anything is charged.
- Pressing Complete twice, or a slow network, never creates two sales.
- If stock ran out (another till sold the last unit), nothing is saved and the till lists what is short.

### Correcting a sale
- **Void** (managers, **same day only**, with a reason): Sales → the sale → **Void sale**. Stock goes
  back and the sale stays in the history marked VOIDED. A sale with returns or with customer
  payments against it can't be voided.
- **Return** (any other day, or part of a sale): Sales → the sale → **Return**. Choose the lines
  and quantities, whether the items are **sellable** (back to stock) or **damaged**, and a reason.
  The return first reduces anything the customer still owes on that bill; the rest is refunded by
  the method you choose. The refund is always what the customer actually paid, not today's price.
- Sales can never be edited after completion. This keeps each day's takings fixed.

## 3. Customers and credit

- **Customers**: add a customer with name and phone; set a **credit limit** and **credit days**
  only for customers allowed to buy on account. Without a limit, a customer can't buy on credit.
- The customer page shows what they owe, credit available, overdue bills, their sales and payments.
- **Receiving a payment**: customer page → **Receive** (or **Sales → Customer payments**). Enter the
  amount, method, date and reference (cheque or slip number). It pays the oldest bills first unless
  you split it yourself. You can't take more than they owe; give change instead.
- **A bounced cheque or a wrong payment**: open the payment → **Void**, with a reason. The amount is
  owed again.
- **Statement**: customer page → **Statement** → choose the period → print or save as PDF for the
  customer.
- **Opening balance**: what a customer owed before you started using the system. Enter it once per
  customer (managers).
- **Owed by customers** lists everyone with an unpaid balance, aged (current, 1–30, 31–60, 61–90,
  90+ days overdue), to plan collection calls.

## 4. Buying stock (Purchasing)

1. **Purchases → New**: choose the supplier, the supplier's invoice number and date, and add the
   products with quantity and unit price. Add transport or other **charges**, tax and a bill
   discount if any. Save as a **draft**: drafts change nothing and can be edited.
2. When the goods arrive, check them against the draft, correct it if the delivery differs, then
   **Receive**. Stock goes up and each product's cost is updated (charges and tax are shared across
   the lines, so the cost includes them). You can record a payment at the same time.
3. **Pay suppliers**: Purchasing → **Supplier payments** → new payment; it pays the oldest bills first
   unless you split it. **Owed to suppliers** shows what is due and overdue.
4. **Return to a supplier**: the purchase → **Return**: choose the lines and quantities (from sellable
   or damaged stock). It reduces what you owe; if the bill was already paid, record the refund.

A received purchase is never edited or cancelled. Mistakes are fixed with a return.

## 5. Stock

- **Stock levels**: what is in stock, its value at cost (if you may see costs), and what is low or
  out (at or below the product's reorder level). **Stock movements** shows every change, with who
  and why.
- **Opening stock** (first setup): enter the quantity and cost for many products on one grid.
  Allowed only for products with no other movements yet.
- **Adjustments** (with a reason): **Stock count** (set the counted quantity), **Found**,
  **Missing / lost**, **Damaged** (moves stock to the damaged area: no longer sellable but still
  valued), and **Write-off** (removes damaged stock). Adjustments can't be edited; a new adjustment
  corrects a wrong one.
- Stock never goes below zero. If the system says there isn't enough, count the shelf and post a
  stock count.

## 6. Products and vehicles

- **Products**: SKU, name, category, brand, part numbers, selling price, reorder level, tax rate,
  photos (up to 8; the first is the main photo) and the vehicles the part fits. A product with stock
  can't be archived; mark it inactive instead or bring the stock to zero.
- **Find parts by vehicle**: choose make, model and year to see the parts that fit.
- **Vehicles**: the shop's list of makes, models and engines. Anything already used by a vehicle
  can't be deleted, only deactivated (it then disappears from the lists but old records keep it).

## 7. Reports and dashboard

- **Dashboard**: today's sales and stock alerts, net sales for the last 30 days, this month against
  the same days last month, top products and money taken today by payment method. Owners and
  managers also see gross profit.
- **Reports**: choose a report, the period (presets or two dates) and filters. Every report can be
  **printed** (or saved as PDF from the print dialog) and **exported to Excel**. Cost and profit
  columns appear only for roles allowed to see costs.
  - Sales: summary, by product, category, brand, customer, staff member, payment method.
  - Purchases: summary, by supplier, by product.
  - Stock: valuation (today or a past date), movement, damaged, slow-moving.
  - Financial: profit (gross profit and stock losses), money in and out, balances.
- Figures follow the shop's day (Sri Lanka time). A return counts on the day it was taken back.

## 8. Administration (owner)

- **Users**: create staff with a role; change a role; set a password; **deactivate** people who
  leave (never share accounts). The last active owner can't be deactivated.
- **Roles & permissions**: the built-in roles are Owner, Manager, Cashier and Stock Manager. You can
  change what each role may do (except Owner, which can do everything, and your own role).
  - **New role** for a job the built-in roles don't fit (e.g. "Senior cashier" who may also void
    sales, or "Accountant" who sees reports and supplier payments but doesn't sell): give it a name,
    start from the permissions of an existing role (or none), then tick or untick permissions and
    **Save permissions**. **Duplicate** does the same starting from the role you are looking at.
  - Some permissions need others and are ticked for you (e.g. "Void completed sales" needs "View
    sales history"); unticking one also unticks what depends on it.
  - Give the role to people in **Users** (edit the user → Role). Changes apply on their next page.
  - **Rename** or **Delete** your own roles. A role can be deleted only when nobody has it,
    including deactivated users: give them another role first. Built-in roles can't be renamed or
    deleted.
- **Settings**: shop details and logo (on receipts and invoices), document numbering, sales and
  inventory rules (maximum discount, credit hold when overdue, return window, default reorder
  level), payment methods and tax.
- **Audit log**: a permanent record of sign-ins, changes to users, products, prices and settings,
  and every document, void, payment and adjustment, with who, when and from where. Nobody can edit
  or delete it.

## 9. When something goes wrong

- **"Nothing was saved. Please try again"**: the connection or the database was busy. Try again; it
  is safe (the system never saves the same sale or payment twice).
- **"Too many attempts"**: wait a few minutes.
- **An error with a reference number**: tell the owner or the developer the reference; it points
  straight to the cause in the system's logs.
- **The printer prints nothing or the layout is wrong**: use the browser's print dialog, choose the
  right printer and paper size (80 mm receipt or A4), margins "None" or "Default".
