-- Each shipment starts with one ordinary OUT ledger posting. Each receipt adds one IN.
CREATE TABLE shipments (
    id uuid PRIMARY KEY REFERENCES stock_movements(id),
    ecosystem_id uuid NOT NULL,
    to_warehouse_id uuid NOT NULL,
    FOREIGN KEY (ecosystem_id, to_warehouse_id) REFERENCES warehouses(ecosystem_id, id)
);
CREATE INDEX shipments_destination_idx ON shipments(ecosystem_id, to_warehouse_id);

CREATE TABLE shipment_resolutions (
    id uuid PRIMARY KEY,
    shipment_id uuid NOT NULL REFERENCES shipments(id),
    kind varchar(7) NOT NULL CHECK (kind IN ('RECEIPT', 'LOSS')),
    qty numeric(13,3) NOT NULL CHECK (qty > 0),
    reason varchar(240),
    actor_id uuid NOT NULL REFERENCES profiles(id),
    created_at timestamp with time zone NOT NULL,
    movement_id uuid UNIQUE REFERENCES stock_movements(id),
    CHECK ((kind = 'RECEIPT') = (movement_id IS NOT NULL)),
    CHECK (kind <> 'LOSS' OR (reason IS NOT NULL AND length(trim(reason)) > 0))
);
CREATE INDEX shipment_resolutions_history_idx ON shipment_resolutions(shipment_id, created_at, id);
ALTER TABLE public.shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipment_resolutions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shipments, public.shipment_resolutions FROM anon, authenticated;
