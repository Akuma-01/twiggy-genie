CREATE TABLE group_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 host_id uuid NOT NULL REFERENCES users,
 restaurant_id text NOT NULL REFERENCES restaurants,
 status text NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','LOCKED','CLOSED','ORDERED')),
 invite_hash text UNIQUE, expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE group_members (
 group_id uuid NOT NULL REFERENCES group_orders ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users,
 joined_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(group_id,user_id)
);
CREATE INDEX groups_by_member ON group_members(user_id);
CREATE TABLE group_items (
 group_id uuid NOT NULL, user_id uuid NOT NULL,
 dish_id text NOT NULL REFERENCES dishes,
 quantity smallint NOT NULL CHECK(quantity BETWEEN 1 AND 50),
 FOREIGN KEY(group_id,user_id) REFERENCES group_members ON DELETE CASCADE,
 PRIMARY KEY(group_id,user_id,dish_id)
);
ALTER TABLE carts ADD COLUMN group_id uuid UNIQUE REFERENCES group_orders;
