export type Diet = 'veg' | 'nonveg' | 'eggetarian' | 'jain'
export type Profile = {
  display_name: string
  city: string
  address: string
  lat: number
  lng: number
  diet: Diet
  allergens: string[]
  budget: number | null
  account_type: 'user' | 'guest' | 'eval'
}
export type Restaurant = {
  restaurant_id: string
  name: string
  city: string
  cuisine: string
  rating: number
  is_open: boolean
  open_hours: string
}
export type Dish = {
  dish_id: string
  restaurant_id: string
  restaurant_name: string
  cuisine: string
  name: string
  rating: number
  price: number
  veg_type: 'veg' | 'egg' | 'nonveg'
  jain_friendly: boolean
  spice_level: number
  allergens: string[]
  prep_minutes: number
  eta_minutes: number
  available: boolean
  eligible: boolean
  warnings: string[]
}
export type Match = Restaurant & { matching_dishes: Dish[]; eta_minutes: number }
export type Constraints = {
  diet?: Diet
  allergens?: string[]
  max_total?: number
  max_eta_minutes?: number
  max_price?: number
  min_spice?: number
  max_spice?: number
  exclude?: string[]
}
export type Weather = {
  source: 'Open-Meteo'
  city: string
  at: string
  temperature_c: number
  precipitation_mm: number
}
export type Filters = Constraints & {
  weather?: boolean
  query?: string
  restaurant_id?: string
  cuisine?: string
  city?: string
  min_price?: number
  min_rating?: number
  min_dish_rating?: number
  spice_level?: number
  sort?: 'rating' | 'price' | 'eta' | 'recommended'
  limit?: number
  quantity?: number
  meal?: 'breakfast' | 'lunch' | 'snack' | 'dinner' | 'late'
}
export type Item = {
  dish_id: string
  name: string
  quantity: number
  unit_price: number
  line_total: number
}
export type Cart = {
  cart_id: string
  group_id?: string
  restaurant: Restaurant | null
  items: Item[]
  total: number
  currency: 'INR'
  budget: number | null
  remaining_budget: number | null
  version: number
  warnings: string[]
  eta_minutes: number
  constraints: Constraints
}
export type Preview = {
  cart: Cart
  address: string
  expires_at: string
  requires_additional_confirmation: boolean
  stage: 1 | 2
  diet: Diet
  allergens: string[]
}
export type Status = 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED'
export type Order = {
  order_id: string
  restaurant: Restaurant
  items: Item[]
  total: number
  address: string
  status: Status
  timeline: { status: Status; at: string }[]
  created_at: string
  estimated_delivery_at: string
  cancellable: boolean
}
export type Result = {
  weather?: Weather
  ok: boolean
  code?: string
  message?: string
  restaurants?: Match[]
  dishes?: Dish[]
  restaurant?: Restaurant
  cart?: Cart
  order?: Order
  orders?: Order[]
  preview?: Preview
  confirmation_id?: string
  profile?: Profile
}
export type Trace = {
  name: string
  input: Record<string, unknown>
  output: Record<string, unknown>
  duration_ms: number
  ok: boolean
  code?: string
}
export type Reply = {
  weather?: Weather
  text: string
  dishes?: Dish[]
  preview?: Preview
  order?: Order
  cart?: Cart
  usage?: {
    fallback?: boolean
    provider: string
    model: string
    input_tokens: number | null
    output_tokens: number | null
  }
  kind: string
}
export type Turn = Reply & { conversation_id: string; message: string; traces: Trace[]; turn_id: string }
