"""Exercise the demo seed using disposable PostgreSQL, Auth, REST and the packaged API."""

import argparse
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

FIXTURE = Path(__file__).resolve().parent
BACKEND = FIXTURE.parents[2]
SQL_FIXTURES = BACKEND.parent / "migrations" / "fixtures" / "postgres"
DEMO = "33333333-3333-4333-8333-333333333301"
LEGACY = "00000000-0000-4000-a000-000000000001"
REQUEST = urllib.request.build_opener(urllib.request.ProxyHandler({}))

STORAGE_SQL = """
CREATE TABLE storage.buckets (
    id text PRIMARY KEY, name text NOT NULL, public boolean, file_size_limit bigint, allowed_mime_types text[]
);
CREATE TABLE storage.objects (id uuid PRIMARY KEY, bucket_id text REFERENCES storage.buckets, name text);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO postgres;
ALTER TABLE storage.buckets OWNER TO postgres;
ALTER TABLE storage.objects OWNER TO postgres;
"""

BUSINESS_TABLES = (
    "warehouses", "products", "product_supplier_references", "suppliers", "inventory_balances",
    "stock_movements", "audit_entries", "audit_warehouse_sites", "transactions", "purchase_orders",
    "purchase_order_lines", "purchase_order_status_events", "supplier_receipts", "supplier_receipt_lines",
    "inventory_cost_bookings", "inventory_cost_inputs", "inventory_cost_layers", "inventory_cost_parts",
    "warehouse_assignments",
)


def require(condition, description):
    if not condition:
        raise RuntimeError(description)


def token(secret, role):
    def encode(data):
        return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")

    header = encode(b'{"alg":"HS256","typ":"JWT"}')
    claims = encode(json.dumps({"role": role, "iss": "supabase", "exp": int(time.time()) + 3600}).encode())
    unsigned = f"{header}.{claims}"
    signature = hmac.new(secret.encode(), unsigned.encode(), hashlib.sha256).digest()
    return f"{unsigned}.{encode(signature)}"


def request(url, method="GET", body=None, headers=None):
    if body is not None:
        body = json.dumps(body).encode()
        headers = {**(headers or {}), "Content-Type": "application/json"}
    with REQUEST.open(urllib.request.Request(url, data=body, headers=headers or {}, method=method), timeout=12) as r:
        raw = r.read()
        return json.loads(raw) if raw else None


def reachable(url, headers=None, seconds=75):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        try:
            return request(url, headers=headers)
        except (urllib.error.URLError, ValueError, TimeoutError, ConnectionError):
            time.sleep(2)
    raise RuntimeError(f"Timed out waiting for {urllib.parse.urlsplit(url).path}")


class Fixture:
    def __init__(self, project):
        require(not os.environ.get("DOCKER_HOST") and not os.environ.get("DOCKER_CONTEXT"),
                "Use a local Docker socket without environment overrides")
        endpoint = subprocess.check_output(
            ["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], text=True
        ).strip()
        require(endpoint.startswith(("unix:///", "npipe:////./pipe/docker")), "Expected a local Docker engine")
        secret = secrets.token_hex(32)
        self.anon = token(secret, "anon")
        self.service = token(secret, "service_role")
        self.password = "Demo-" + secrets.token_urlsafe(20)
        self.env = dict(os.environ, PRODWATCH_FIXTURE_JWT_SECRET=secret,
                        PRODWATCH_DEMO_FIXTURE_ANON_KEY=self.anon, PRODWATCH_DEMO_FIXTURE_SERVICE_KEY=self.service)
        self.composer = ["docker", "compose", "--project-name", project, "--project-directory", str(FIXTURE),
                         "-f", str(FIXTURE / "compose.yaml"), "-f", str(FIXTURE / "compose.demo-seed.yaml")]

    def compose(self, *args, input=None, capture=False):
        return subprocess.run([*self.composer, *args], env=self.env, text=True, check=True,
                              input=input, stdout=subprocess.PIPE if capture else None).stdout

    def sql(self, source, user="postgres"):
        return self.compose("exec", "-T", "db", "psql", "-XAtq", "-v", "ON_ERROR_STOP=1",
                            "-U", user, "-d", "postgres", input=source, capture=True).strip()

    def port(self, service, internal_port):
        binding = self.compose("port", service, str(internal_port), capture=True).strip()
        hostname, _, port = binding.rpartition(":")
        require(hostname == "127.0.0.1" and port.isdigit(), f"{service} must bind only to loopback")
        return f"http://127.0.0.1:{port}"

    def start(self, upgrade):
        self.compose("up", "-d", "--pull", "never", "--wait", "db")
        self.sql(STORAGE_SQL, "supabase_admin")
        self.sql("ALTER ROLE supabase_auth_admin PASSWORD 'fixture'; ALTER ROLE authenticator PASSWORD 'fixture';",
                 "supabase_admin")
        self.compose("up", "-d", "--pull", "never", "auth", "gateway")
        self.gateway = self.port("gateway", 8000)
        self.supabase_headers = {"apikey": self.service, "Authorization": f"Bearer {self.service}"}
        reachable(self.gateway + "/auth/v1/health")
        if upgrade:
            self.compose("-f", str(FIXTURE / "compose.v26.yaml"), "up", "-d", "--pull", "never",
                         "--wait", "--wait-timeout", "150", "api")
            require(self.version() == 26, "Expected the legacy V26 migration target")
            self.sql((SQL_FIXTURES / "seed-workspace.sql").read_text(encoding="utf-8"))
            original = self.non_demo_legacy()
            self.compose("up", "-d", "--force-recreate", "--pull", "never",
                         "--wait", "--wait-timeout", "150", "api")
            require(self.non_demo_legacy() == original, "Upgrade changed the original non-demo legacy rows")
        else:
            self.compose("up", "-d", "--pull", "never", "--wait", "--wait-timeout", "150", "api")
        self.api = self.port("api", 8080) + "/api/v1"
        self.compose("up", "-d", "--pull", "never", "rest")
        reachable(self.gateway + "/rest/v1/ecosystems?select=id", self.supabase_headers)
        print(f"Disposable Auth, REST and packaged API ready on schema V{self.version()}", flush=True)

    def version(self):
        return int(self.sql("select version from flyway_schema_history order by installed_rank desc limit 1;"))

    def non_demo_legacy(self):
        return self.sql(f"""
        select id, name from ecosystems where id = '{LEGACY}';
        select id, sku, trim_scale(price::numeric) from products where ecosystem_id = '{LEGACY}' order by id;
        select id, items, trim_scale(subtotal::numeric), trim_scale(tax::numeric), trim_scale(total::numeric), status
          from transactions where ecosystem_id = '{LEGACY}' order by id;
        select id, product_id, type, trim_scale(qty::numeric), to_warehouse_id from stock_movements
          where ecosystem_id = '{LEGACY}' order by id;
        """)

    def seed(self, check=True):
        config = dict(self.env, SUPABASE_URL=self.gateway, SUPABASE_SERVICE_ROLE_KEY=self.service,
                      SUPABASE_ANON_KEY=self.anon, DEV_SEED_API_URL=self.api, DEV_SEED_PASSWORD=self.password)
        return subprocess.run([sys.executable, str(BACKEND / "scripts" / "seed-demo.py")],
                              env=config, check=check, cwd=BACKEND)

    def check_collision(self):
        identity = request(self.gateway + "/auth/v1/admin/users", method="POST", headers=self.supabase_headers,
                           body={"email": "alex@acme.co", "password": self.password, "email_confirm": True})
        user = identity["id"]
        require(len(user) == 36 and all(c in "0123456789abcdef-" for c in user), "Invalid fixture Auth ID")
        self.sql(f"""
            insert into ecosystems(id,name) values ('{LEGACY}', 'Unrelated fixture workspace');
            update profiles set ecosystem_id='{LEGACY}' where id='{user}';
        """)
        prior = self.sql(f"select to_jsonb(p) from profiles p where id='{user}';")
        auth_users = self.sql("select count(*) from auth.users;")
        require(self.seed(check=False).returncode != 0, "Seed must reject the unrelated existing account")
        require(self.sql(f"select to_jsonb(p) from profiles p where id='{user}';") == prior,
                "Seed changed the unrelated profile")
        require(self.sql("select count(*) from auth.users;") == auth_users,
                "Identity preflight created an account despite the collision")
        require(self.sql(f"select count(*) from profiles where ecosystem_id='{DEMO}' and email='alex@acme.co';") == "0",
                "Seed claimed the unrelated account")
        print("A same-email account in another workspace was rejected without changes.", flush=True)

    def user_token(self, username):
        body = {"email": f"{username}@acme.co", "password": self.password}
        response = request(self.gateway + "/auth/v1/token?grant_type=password", method="POST", body=body,
                           headers={"apikey": self.anon})
        return response["access_token"]

    def get(self, path, access_token):
        return request(self.api + path, headers={"Authorization": f"Bearer {access_token}"})

    def snapshot(self):
        available = set(self.sql("select table_name from information_schema.columns where table_schema='public' and column_name='ecosystem_id';").splitlines())
        checks = [f"""
            select '{table}', count(*), md5(coalesce(string_agg(to_jsonb(t)::text, E'\\n' order by to_jsonb(t)::text),''))
            from public.{table} t where ecosystem_id = '{DEMO}';
        """ for table in BUSINESS_TABLES if table in available]
        checks.append(f"""
            select 'inventory_cost_inputs', count(*),
              md5(coalesce(string_agg(to_jsonb(i)::text, E'\\n' order by i.movement_id),''))
            from inventory_cost_inputs i join stock_movements m on m.id=i.movement_id
            where m.ecosystem_id='{DEMO}';
            select p.id, p.email, p.active, p.language,
              (select string_agg(r.role::text, ',' order by r.role::text) from public.user_roles r where r.user_id=p.id)
            from public.profiles p where p.ecosystem_id='{DEMO}' order by p.id;
            select a.id, a.email, a.raw_app_meta_data from auth.users a
              join public.profiles p on p.id=a.id where p.ecosystem_id='{DEMO}' order by a.id;
        """)
        return self.sql("\n".join(checks))

    def check_seed(self, browser):
        require(self.version() >= 52, "Expected current Flyway migrations")
        legacy_before = self.non_demo_legacy()
        self.seed()
        require(self.non_demo_legacy() == legacy_before, "The first seed modified legacy non-demo rows")
        before = self.snapshot()
        self.seed()
        require(self.snapshot() == before, "Replaying the seed changed business rows, users or roles")
        require(self.non_demo_legacy() == legacy_before, "Replaying the seed modified legacy non-demo rows")
        owner = self.user_token("alex")
        staff = self.user_token("sam")
        owner_profile = self.get("/users/me", owner)
        staff_profile = self.get("/users/me", staff)
        require(owner_profile["role"] == "admin" and owner_profile["language"] == "en",
                "Demo owner did not have the expected role and language")
        require(staff_profile["role"] != "admin" and staff_profile["language"] == "es",
                "Demo employee did not have the expected role and language")
        owners_sites = {site["name"] for site in self.get("/warehouses", owner)}
        employee_sites = {site["name"] for site in self.get("/warehouses", staff)}
        require({"Central Depot", "North Hub", "Coastal Annex"} <= owners_sites, "Demo sites missing for owner")
        require(employee_sites == {"North Hub"}, "Demo employee warehouse scope differs")
        require(self.sql(f"""
          select count(*) from warehouse_assignments a join profiles p on p.id=a.user_id
          where p.ecosystem_id='{DEMO}' and p.email='sam@acme.co';
        """) == "1", "North Hub employee needs exactly one assignment")
        rows = self.sql(f"""
            select p.sku, w.name, trim_scale(b.quantity)
            from inventory_balances b join products p on p.id=b.product_id join warehouses w on w.id=b.warehouse_id
            where p.ecosystem_id='{DEMO}' and p.sku in ('DEMO-COFFEE-01', 'DEMO-FILTER-01')
            order by p.sku, w.name;
        """).splitlines()
        require(rows == ["DEMO-COFFEE-01|Central Depot|6", "DEMO-FILTER-01|North Hub|6"],
                f"Demo inventory differed: {rows}")
        require(self.sql(f"""
            select count(*) from profiles where ecosystem_id='{DEMO}' and email in
              ('alex@acme.co','maya@acme.co','jordan@acme.co','sam@acme.co','riley@acme.co','devon@acme.co');
        """) == "6", "Expected all six demo profiles")
        joined = self.sql(f"""
            select trim_scale(o.requested_qty), trim_scale(o.received_qty), trim_scale(l.confirmed_qty),
                   trim_scale(c.unit_cost), c.currency
            from supplier_receipts r join supplier_receipt_lines l on l.receipt_id=r.id
            join purchase_order_lines o on o.id=l.order_line_id
            join inventory_cost_inputs c on c.movement_id=l.movement_id
            where r.ecosystem_id='{DEMO}' and r.document_reference='ACME-DEMO-RECEIPT-1';
        """)
        require(joined == "12|8|8|8.5|USD", "Receipt, order balance and cost input do not reconcile")
        sample = self.sql(f"""
            select t.id, (t.created_at at time zone s.business_time_zone)::date, trim_scale(t.total)
            from transactions t join workspace_settings s on s.ecosystem_id=t.ecosystem_id
            where t.ecosystem_id='{DEMO}' and t.payment is not null
              and exists (select from jsonb_array_elements(t.items) item where item->>'sku'='DEMO-COFFEE-01');
        """).splitlines()
        require(len(sample) == 1, "Expected exactly one demo checkout with a payment snapshot")
        sale_id, business_day, sale_total = sample[0].split("|")
        audit = self.sql(f"""
            select count(*) from audit_warehouse_sites a join audit_entries e on e.id=a.audit_id
              join warehouses w on w.id=a.warehouse_id
            where a.ecosystem_id='{DEMO}' and w.name='Central Depot' and (
              (e.action='TRANSACTION_COMPLETED' and e.entity_id='{sale_id}') or
              (e.action='SUPPLIER_RECEIPT_CONFIRMED' and e.entity_id in (
                select id from supplier_receipts where ecosystem_id='{DEMO}'
                  and document_reference='ACME-DEMO-RECEIPT-1')));
        """)
        require(audit == "2", "Receipt and sale need two scoped audit records")
        site_id = next(site["id"] for site in self.get("/warehouses", owner) if site["name"] == "Central Depot")
        purchases = self.get(f"/purchase-orders?warehouseId={site_id}", owner)
        require(purchases["content"], "Owner purchase order view is empty")
        report = self.get(f"/transactions/settlement?businessDate={business_day}&warehouseId={site_id}", owner)
        require(any(row.get("currency") == "USD" and float(row["sales"]) >= float(sale_total) for row in report["sales"]),
                "Owner settlement report does not include the posted demo sale")
        try:
            self.get(f"/warehouses/{site_id}", staff)
        except urllib.error.HTTPError as error:
            require(error.code == 404, "Employee cross-warehouse request should return 404")
        else:
            raise RuntimeError("Restricted employee could access the Central Depot")
        print("Repeat seed preserved profiles, roles and legacy data. Stock, purchase orders, receiving, costing, "
              "settlement, audit links and API warehouse scope passed.", flush=True)
        if browser:
            child_env = dict(os.environ, PRODWATCH_DEMO_FIXTURE_API=self.api,
                             PRODWATCH_DEMO_FIXTURE_FRONTEND=str(BACKEND.parent / "frontend"),
                             PRODWATCH_DEMO_FIXTURE_PASSWORD=self.password)
            subprocess.run(["node", str(FIXTURE / "verify-demo-browser.mjs")], env=child_env, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upgrade", action="store_true", help="start from a seeded V26 disposable database")
    parser.add_argument("--smoke", action="store_true", help="only verify local Auth, REST and Flyway startup")
    parser.add_argument("--collision", action="store_true", help="verify a conflicting account remains untouched")
    parser.add_argument("--browser", action="store_true", help="test demo roles in Chromium after seeding")
    args = parser.parse_args()
    if args.collision and (args.upgrade or args.smoke):
        parser.error("--collision requires a fresh application stack")
    require((BACKEND / "build/libs/app.jar").is_file(), "Build the packaged application before running the fixture")
    fixture = Fixture("prodwatch-demo-" + secrets.token_hex(5))
    try:
        fixture.start(args.upgrade)
        if args.collision:
            fixture.check_collision()
        elif not args.smoke:
            fixture.check_seed(args.browser)
    finally:
        fixture.compose("down", "--volumes")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, subprocess.CalledProcessError, urllib.error.URLError) as exc:
        raise SystemExit(f"Demo fixture failed: {exc}") from None
