#!/usr/bin/env python3
"""Provision Acme Demo and post sample activity through the application API."""

import argparse
import base64
from datetime import datetime, timezone
import ipaddress
import json
import os
from pathlib import Path
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID, uuid5


DEMO_ID = "33333333-3333-4333-8333-333333333301"
CENTRAL = "11111111-1111-4111-8111-111111111101"
NORTH = "11111111-1111-4111-8111-111111111102"
COASTAL = "11111111-1111-4111-8111-111111111103"
DEMO_MARKER = "acme-demo"
SUPPLIER_NAME = "Acme Demo Supply"
COFFEE_PART = "ACME-DEMO-COFFEE"
ACCOUNTS = (
    ("alex@acme.co", "Alex Reyes", "admin", "en", None),
    ("maya@acme.co", "Maya Chen", "warehouse_manager", "es", CENTRAL),
    ("jordan@acme.co", "Jordan Park", "warehouse_worker", "en", CENTRAL),
    ("sam@acme.co", "Sam Holt", "inspector", "es", NORTH),
    ("riley@acme.co", "Riley Vega", "cashier", "en", CENTRAL),
    ("devon@acme.co", "Devon Cruz", "cashier", "es", None),
)


class SeedError(Exception):
    pass


class RequestError(SeedError):
    def __init__(self, method, path, status):
        self.status = status
        super().__init__(f"{method} {path}: HTTP {status}")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


def service_url(value, label):
    parts = urlsplit(value)
    host = parts.hostname
    if not host or parts.username is not None or parts.query or parts.fragment:
        raise SeedError(f"{label} must be a service URL without credentials, query or fragment.")
    if parts.scheme == "https":
        return value.rstrip("/")
    loopback = host == "localhost"
    if not loopback:
        try:
            loopback = ipaddress.ip_address(host).is_loopback
        except ValueError:
            pass
    if parts.scheme != "http" or not loopback:
        raise SeedError(f"{label} requires HTTPS except for loopback fixtures.")
    return value.rstrip("/")


class Client:
    def __init__(self, url, token, api_key=True):
        self.url = url
        self.headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
        if api_key:
            self.headers["apikey"] = token
        self.opener = build_opener(NoRedirect())

    def request(self, method, path, *, query=None, payload=None, prefer=None, key=None):
        url = self.url + path + ("?" + urlencode(query) if query else "")
        headers = dict(self.headers)
        body = None
        if payload is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(payload).encode("utf-8")
        if prefer:
            headers["Prefer"] = prefer
        if key:
            headers["Idempotency-Key"] = str(operation_key(key))
        try:
            with self.opener.open(Request(url, body, headers, method=method), timeout=30) as response:
                data = response.read()
        except HTTPError as failure:
            failure.close()
            raise RequestError(method, path, failure.code) from None
        except (URLError, TimeoutError):
            raise SeedError(f"{method} {path}: service unavailable.") from None
        try:
            return json.loads(data) if data else None
        except (ValueError, UnicodeError):
            raise SeedError(f"{method} {path}: invalid JSON response.") from None


def operation_key(name):
    return uuid5(UUID(DEMO_ID), f"demo-refresh-v1:{name}")


def config(filename):
    values = {}
    if filename.is_file():
        for line in filename.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip().removeprefix("export ")
            if not line or line.startswith("#") or "=" not in line:
                continue
            name, value = (part.strip() for part in line.split("=", 1))
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                value = value[1:-1]
            values[name] = value
    values.update(os.environ)
    for name in (
        "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ANON_KEY",
        "DEV_SEED_API_URL", "DEV_SEED_PASSWORD",
    ):
        if not values.get(name):
            raise SeedError(f"Set {name} in the environment or the seed environment file.")
    return values


def only(rows, label):
    if len(rows) > 1:
        raise SeedError(f"Multiple matches for {label}; no seed record was selected.")
    return rows[0] if rows else None


def profile_for(admin, email):
    return only(admin.request("GET", "/rest/v1/profiles", query={
        "email": f"eq.{email}", "select": "id,email,name,ecosystem_id,active,language",
    }), "a demo email")


def verify_owned_profile(admin, profile, account):
    email, name, role, _, _ = account
    user_id = profile["id"]
    reply = admin.request("GET", f"/auth/v1/admin/users/{user_id}")
    auth = reply.get("user", reply)
    workspace = profile["ecosystem_id"]
    roles = {row["role"] for row in admin.request("GET", "/rest/v1/user_roles", query={
        "user_id": f"eq.{user_id}", "select": "role",
    })}
    marked = (auth.get("app_metadata") or {}).get("prodwatch_demo_seed") == DEMO_MARKER
    legacy = workspace == DEMO_ID and profile["name"] == name and roles == {role}
    if (auth.get("email") != email or workspace not in (None, DEMO_ID)
            or not (marked or legacy) or roles not in (set(), {role})):
        raise SeedError(f"{email} is not a recognized demo account with the expected role; leaving it alone.")
    return auth, roles


def create_profile(admin, account, password):
    email, name, _, _, _ = account
    try:
        admin.request("POST", "/auth/v1/admin/users", payload={
            "email": email, "password": password, "email_confirm": True,
            "user_metadata": {"name": name},
            "app_metadata": {"prodwatch_demo_seed": DEMO_MARKER},
        })
    except RequestError as failure:
        if failure.status not in (409, 422):
            raise
        # A concurrent invocation may have created it. Validate ownership below.
    profile = profile_for(admin, email)
    if not profile:
        raise SeedError(f"Could not find the expected Auth-trigger profile for {email}.")
    return profile


def provision_accounts(admin, password):
    prepared = []
    # Reject an email collision before changing any existing record.
    for account in ACCOUNTS:
        profile = profile_for(admin, account[0])
        prepared.append((account, profile, verify_owned_profile(admin, profile, account) if profile else None))

    admin.request("POST", "/rest/v1/ecosystems", query={"on_conflict": "id"},
                  payload={"id": DEMO_ID, "name": "Acme Demo"}, prefer="resolution=ignore-duplicates")
    users = {}
    for account, profile, ownership in prepared:
        email, _, role, language, _ = account
        if profile is None:
            profile = create_profile(admin, account, password)
            ownership = verify_owned_profile(admin, profile, account)
        auth, roles = ownership
        user_id = profile["id"]
        active = email != "devon@acme.co"
        desired = {"ecosystem_id": DEMO_ID, "language": language, "active": active}
        if any(profile[key] != value for key, value in desired.items()):
            scope = "is.null" if profile["ecosystem_id"] is None else f"eq.{DEMO_ID}"
            updated = admin.request("PATCH", "/rest/v1/profiles", query={
                "id": f"eq.{user_id}", "email": f"eq.{email}", "ecosystem_id": scope,
            }, payload=desired, prefer="return=representation")
            if not updated:
                current = profile_for(admin, email)
                if not current or current["id"] != user_id or any(current[key] != val for key, val in desired.items()):
                    raise SeedError(f"Demo profile for {email} changed during seeding.")
        if not roles:
            admin.request("POST", "/rest/v1/user_roles", query={"on_conflict": "user_id,role"},
                          payload={"user_id": user_id, "role": role}, prefer="resolution=ignore-duplicates")
        if not active and not currently_banned(auth):
            admin.request("PUT", f"/auth/v1/admin/users/{user_id}", payload={"ban_duration": "876000h"})
        users[email] = user_id
    return users


def currently_banned(auth):
    until = auth.get("banned_until")
    return bool(until and datetime.fromisoformat(until.replace("Z", "+00:00")) > datetime.now(timezone.utc))


def find_existing_owner(admin):
    profile = profile_for(admin, ACCOUNTS[0][0])
    if not profile or profile["ecosystem_id"] != DEMO_ID:
        raise SeedError("Provision Acme Demo accounts before running with --activity-only.")
    verify_owned_profile(admin, profile, ACCOUNTS[0])
    return profile["id"]


def sign_in_owner(values, admin, api_url, owner_id):
    auth = Client(admin.url, values["SUPABASE_ANON_KEY"])
    reply = auth.request("POST", "/auth/v1/token", query={"grant_type": "password"},
                         payload={"email": ACCOUNTS[0][0], "password": values["DEV_SEED_PASSWORD"]})
    api = Client(api_url, reply["access_token"], api_key=False)
    actor = api.request("GET", "/users/me")
    if actor["id"] != owner_id or actor["ecosystemId"] != DEMO_ID or actor["role"] != "admin":
        raise SeedError("The backend did not resolve Alex as the expected Acme Demo administrator.")
    return api


def assign_sites(api, admin, users):
    scoped = [(users[email], site) for email, _, role, _, site in ACCOUNTS if role != "admin"]
    user_ids = ",".join(user_id for user_id, _ in scoped)
    existing = admin.request("GET", "/rest/v1/warehouse_assignments", query={
        "ecosystem_id": f"eq.{DEMO_ID}", "user_id": f"in.({user_ids})", "select": "user_id,warehouse_id",
    })
    for user_id, site in scoped:
        current = sorted(row["warehouse_id"] for row in existing if row["user_id"] == user_id)
        desired = [site] if site else []
        if current != desired:
            api.request("PATCH", f"/users/{user_id}/warehouse-assignments", payload={
                "expectedWarehouseIds": current, "warehouseIds": desired,
            })

def prepare_workspace(api):
    sites = {row["id"] for row in api.request("GET", "/warehouses")}
    if not {CENTRAL, NORTH, COASTAL}.issubset(sites):
        raise SeedError("Acme Demo is missing its migrated Central Depot, North Hub or Coastal Annex.")
    settings = api.request("GET", "/settings")
    if settings["salesEnabled"] is False:
        raise SeedError("Demo sales are disabled in Settings; enable them before seeding activity.")
    # Retain the workspace tax and tender policy. Checkout uses the current quote.
    desired = {
        "businessName": "Acme Demo", "businessMode": "multi", "businessCountry": "VE",
        "businessTimeZone": "America/Caracas", "baseCurrency": "USD",
    }
    changed = {field: value for field, value in desired.items() if settings.get(field) != value}
    if changed:
        api.request("PATCH", "/settings", payload=changed)


def find_or_create(find, create):
    existing = find()
    if existing is not None:
        return existing
    try:
        return create()
    except RequestError as failure:
        if failure.status not in (409, 422):
            raise
        existing = find()
        if existing is None:
            raise
        return existing


def find_supplier(api):
    rows = api.request("GET", "/suppliers", query={"search": SUPPLIER_NAME, "includeArchived": "true"})
    return only([row for row in rows if row["name"] == SUPPLIER_NAME], "the demo supplier name")


def ensure_product(api, *, name, sku, site, price, threshold, supplier=None):
    def find():
        rows = api.request("GET", "/products/search", query={"search": sku, "size": 50})["content"]
        match = only([row for row in rows if row["sku"] == sku], "a demo SKU")
        return api.request("GET", f"/products/{match['id']}") if match else None

    payload = {
        "name": name, "sku": sku, "category": "Demo supplies", "price": price, "priceCurrency": "USD",
        "warehouseId": site, "lowStockThreshold": threshold, "images": [],
    }
    if supplier:
        payload["supplierReferences"] = [{"supplierName": SUPPLIER_NAME, "partNumber": COFFEE_PART}]
    product = find_or_create(find, lambda: api.request("POST", "/products", payload=payload))
    if product["name"] != name or product["warehouseId"] != site or product["priceCurrency"] != "USD":
        raise SeedError(f"{sku} exists with conflicting fixture details; leaving it alone.")
    if supplier and not any(
        ref["supplierId"] == supplier and ref["partNumber"] == COFFEE_PART
        for ref in product.get("supplierReferences") or []
    ):
        raise SeedError(f"{sku} exists without its demo supplier reference; leaving it alone.")
    return product["id"]


def post_activity(api, admin, owner_id):
    supplier = find_or_create(lambda: find_supplier(api),
                              lambda: api.request("POST", "/suppliers", payload={"name": SUPPLIER_NAME}))
    if supplier.get("archivedAt"):
        raise SeedError("The demo supplier is archived; restore it before seeding activity.")
    supplier_id = supplier["id"]
    coffee = ensure_product(api, name="Demo House Coffee", sku="DEMO-COFFEE-01", site=CENTRAL,
                            price=18.50, threshold=8, supplier=supplier_id)
    filters = ensure_product(api, name="Demo Paper Filters", sku="DEMO-FILTER-01", site=NORTH,
                             price=6.00, threshold=8)
    api.request("POST", "/stock-movements", key="filters-opening", payload={
        "type": "IN", "productId": filters, "qty": 6, "toWarehouseId": NORTH,
        "provider": SUPPLIER_NAME, "note": "Acme Demo opening stock",
    })
    site = {"warehouseId": CENTRAL}
    draft = api.request("POST", "/purchase-orders", query=site, key="coffee-po", payload={
        "supplierId": supplier_id, "lines": [{"productId": coffee, "partNumber": COFFEE_PART, "quantity": 12}],
    })
    order_id = draft["order"]["id"]
    order = api.request("POST", f"/purchase-orders/{order_id}/status", query=site, key="coffee-po-ordered",
                        payload={"version": draft["order"]["version"], "status": "ORDERED"})
    document = b"Part,Quantity,Unit cost,Currency\nACME-DEMO-COFFEE,8,8.50,USD\n"
    api.request("POST", "/supplier-receipts", query=site, key="coffee-receipt", payload={
        "supplierId": supplier_id, "orderId": order_id, "documentKind": "DELIVERY",
        "documentReference": "ACME-DEMO-RECEIPT-1", "documentDate": "2026-01-15",
        "sourceName": "acme-demo-delivery.csv", "sourceBytes": base64.b64encode(document).decode("ascii"),
        "lines": [{"productId": coffee, "partNumber": COFFEE_PART, "orderLineId": order["lines"][0]["id"],
                   "quantity": 8, "unitCost": "8.50", "costCurrency": "USD"}],
    })
    post_sale(api, admin, coffee, owner_id)


def post_sale(api, admin, coffee, owner_id):
    # An already-booked sale does not need a new quote against changing prices or stock.
    saved = only(admin.request("GET", "/rest/v1/operation_results", query={
        "ecosystem_id": f"eq.{DEMO_ID}", "operation_key": f"eq.{operation_key('coffee-sale')}",
        "select": "actor_id,kind",
    }), "the demo checkout key")
    if saved:
        if saved != {"actor_id": owner_id, "kind": "checkout"}:
            raise SeedError("The demo checkout key belongs to a different operation or actor.")
        return
    quote = api.request("POST", "/transactions/quote", payload={
        "items": [{"productId": coffee, "qty": 2, "warehouseId": CENTRAL}],
    })
    checkout = {key: quote[key] for key in ("items", "currency", "subtotal", "tax", "total", "quoteToken")}
    checkout["tenders"] = [{"method": "CARD", "currency": quote["currency"], "amount": quote["total"]}]
    api.request("POST", "/transactions", payload=checkout, key="coffee-sale")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env-file", type=Path, help="Environment file (default: backend/.env if present).")
    parser.add_argument("--activity-only", action="store_true", help="Post activity using an existing demo owner.")
    args = parser.parse_args()
    try:
        path = args.env_file or Path(__file__).resolve().parents[1] / ".env"
        if args.env_file and not path.is_file():
            raise SeedError("The requested seed environment file does not exist.")
        values = config(path)
        api_url = service_url(values["DEV_SEED_API_URL"], "DEV_SEED_API_URL")
        if not api_url.endswith("/api/v1"):
            raise SeedError("DEV_SEED_API_URL must end in /api/v1.")
        admin = Client(service_url(values["SUPABASE_URL"], "SUPABASE_URL"), values["SUPABASE_SERVICE_ROLE_KEY"])
        users = None if args.activity_only else provision_accounts(admin, values["DEV_SEED_PASSWORD"])
        owner_id = users[ACCOUNTS[0][0]] if users else find_existing_owner(admin)
        api = sign_in_owner(values, admin, api_url, owner_id)
        prepare_workspace(api)
        if users:
            assign_sites(api, admin, users)
        post_activity(api, admin, owner_id)
    except SeedError as failure:
        print(f"Acme Demo seed stopped: {failure}", file=sys.stderr)
        return 1
    except (AttributeError, KeyError, TypeError, IndexError, ValueError, OSError):
        print("Acme Demo seed stopped: invalid configuration or unexpected service response.", file=sys.stderr)
        return 1
    print("Acme Demo activity ready: stock, partial supplier receipt, cost and checkout.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
