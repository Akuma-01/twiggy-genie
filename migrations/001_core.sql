CREATE TABLE restaurants (
 id text PRIMARY KEY, name text NOT NULL, city text NOT NULL, cuisine text NOT NULL,
 description text NOT NULL, lat double precision NOT NULL CHECK(lat BETWEEN -90 AND 90),
 lng double precision NOT NULL CHECK(lng BETWEEN -180 AND 180),
 rating float NOT NULL CHECK(rating BETWEEN 0 AND 5), open_hours text NOT NULL,
 is_open boolean NOT NULL, price_band smallint NOT NULL CHECK(price_band BETWEEN 1 AND 4)
);
CREATE INDEX city_cuisine ON restaurants(city,cuisine);
CREATE TABLE dishes (
 id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES restaurants, name text NOT NULL,
 veg_type text NOT NULL CHECK(veg_type IN ('veg','egg','nonveg')),
 jain_friendly boolean NOT NULL CHECK(NOT jain_friendly OR veg_type='veg'),
 spice_level smallint NOT NULL CHECK(spice_level BETWEEN 0 AND 5),
 allergens text[] NOT NULL, price_paise int NOT NULL CHECK(price_paise>0),
 prep_minutes smallint NOT NULL CHECK(prep_minutes>0), rating float NOT NULL CHECK(rating BETWEEN 0 AND 5),
 available boolean NOT NULL DEFAULT true
);
CREATE INDEX dish_menu ON dishes(restaurant_id,price_paise);
CREATE TABLE users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE, password_hash text,
 account_type text NOT NULL CHECK(account_type IN ('user','eval','guest')),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((account_type='user')=(email IS NOT NULL AND password_hash IS NOT NULL))
);
CREATE TABLE profiles (
 user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE, display_name text NOT NULL,
 city text NOT NULL, address text NOT NULL, lat float NOT NULL CHECK(lat BETWEEN -90 AND 90),
 lng float NOT NULL CHECK(lng BETWEEN -180 AND 180),
 diet text NOT NULL CHECK(diet IN ('veg','jain','eggetarian','nonveg')),
 allergens text[] NOT NULL, budget_paise int CHECK(budget_paise>0),
 version int NOT NULL DEFAULT 1
);
CREATE TABLE tokens (
 digest text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('session','eval','mcp','agent')), expires_at timestamptz NOT NULL
);
CREATE INDEX token_owner ON tokens(user_id,kind);
CREATE INDEX token_expiry ON tokens(expires_at);
CREATE TABLE carts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL UNIQUE REFERENCES users,
 version int NOT NULL DEFAULT 0, constraints jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE cart_items (
 cart_id uuid NOT NULL REFERENCES carts ON DELETE CASCADE, dish_id text NOT NULL REFERENCES dishes,
 quantity smallint NOT NULL CHECK(quantity BETWEEN 1 AND 50),
 position bigint GENERATED ALWAYS AS IDENTITY, PRIMARY KEY(cart_id,dish_id)
);
CREATE TABLE confirmations (
 digest text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users, cart_id uuid NOT NULL REFERENCES carts,
 cart_version int NOT NULL, profile_version int NOT NULL, snapshot_hash text NOT NULL,
 total_paise int NOT NULL CHECK(total_paise>0), stage smallint NOT NULL CHECK(stage IN (1,2)),
 expires_at timestamptz NOT NULL, consumed_at timestamptz
);
CREATE INDEX user_confirmations ON confirmations(user_id,expires_at);
CREATE TYPE order_status AS ENUM ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED');
CREATE TABLE orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users,
 confirmation_digest text NOT NULL UNIQUE REFERENCES confirmations,
 restaurant jsonb NOT NULL, items jsonb NOT NULL, address text NOT NULL,
 total_paise int NOT NULL CHECK(total_paise>0), status order_status NOT NULL DEFAULT 'PLACED',
 created_at timestamptz NOT NULL DEFAULT now(), estimated_delivery_at timestamptz NOT NULL,
 next_transition_at timestamptz, simulation_seconds int NOT NULL, cancel_reason text
);
CREATE INDEX order_owner ON orders(user_id,created_at DESC);
CREATE INDEX due_orders ON orders(next_transition_at) WHERE next_transition_at IS NOT NULL;
CREATE TABLE order_events (
 order_id uuid NOT NULL REFERENCES orders, status order_status NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(order_id,status)
);
CREATE TABLE conversations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users,
 title text NOT NULL, state jsonb NOT NULL DEFAULT '{}', last_turn uuid,
 busy_until timestamptz, lease uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_owner ON conversations(user_id,updated_at DESC);
CREATE TABLE turns (
 id uuid PRIMARY KEY, conversation_id uuid NOT NULL REFERENCES conversations ON DELETE CASCADE,
 content jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_history ON turns(conversation_id,created_at);
