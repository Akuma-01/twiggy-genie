import type { Item } from './types.ts'
export type Group = {
  id: string
  restaurant_id: string
  restaurant_name: string
  city: string
  host: boolean
  status: 'OPEN' | 'LOCKED' | 'CLOSED' | 'ORDERED'
  total: number
  members: { name: string; me: boolean; host: boolean; subtotal: number; items: Item[] }[]
}
