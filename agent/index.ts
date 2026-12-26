import type { Reply } from '../shared/types.ts'
import { createContext, type TurnInput, type AgentState } from './context.ts'
import { orderAction, recall } from './orders.ts'
import { cartAction } from './cart.ts'
import { recommend } from './recommend.ts'

export type { TurnInput, AgentState }

// Every branch returns a user-visible outcome or defers to the next handler.
// The discovery planner never receives the checkout challenge.
export async function turn(input: TurnInput): Promise<{ state: AgentState; reply: Reply }> {
  const context = createContext(input)
  return (
    (await orderAction(context)) ??
    (await cartAction(context)) ??
    (await recall(context)) ??
    (await recommend(context))
  )
}
