ALTER TABLE profiles ADD CONSTRAINT profiles_workspace_id_unique UNIQUE (ecosystem_id, id);
ALTER TABLE warehouses ADD CONSTRAINT warehouses_workspace_id_unique UNIQUE (ecosystem_id, id);

CREATE TABLE warehouse_assignments (
    ecosystem_id uuid NOT NULL,
    user_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    PRIMARY KEY (ecosystem_id, user_id, warehouse_id),
    FOREIGN KEY (ecosystem_id, user_id) REFERENCES profiles (ecosystem_id, id) ON DELETE CASCADE,
    FOREIGN KEY (ecosystem_id, warehouse_id) REFERENCES warehouses (ecosystem_id, id) ON DELETE CASCADE
);
CREATE INDEX warehouse_assignments_site_idx ON warehouse_assignments (ecosystem_id, warehouse_id);
ALTER TABLE warehouse_assignments ENABLE ROW LEVEL SECURITY;
