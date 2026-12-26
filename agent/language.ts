import type { Constraints, Diet, Dish, Filters } from '../shared/types.ts'
import { normalize as toAllergens, strictest, rupees, paise } from '../server/domain.ts'

export const normalize = (raw: string) =>
  raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/[,;:]+/g, ' ')
    .replace(/\beggless\b/g, 'egg-free')
    .replace(/\bsoy beans?\b/g, 'soybean')
    .replace(/(?<=\w)\/(?=[a-z])/g, ' or ')
    .replace(/\s+/g, ' ')
    .trim()

// Only an entire, unambiguous user utterance can authorize a pending checkout.
// Whitespace and terminal punctuation are harmless. A question mark isn't.
export function consents(raw: string) {
  const line = normalize(raw)
    .replace(/[.!]+$/, '')
    .trim()
  return /^(?:yes|confirm|yes (?:please|confirm|place (?:it|the order)|go ahead)|i confirm|go ahead|place (?:the |my )?order|haan?(?: ji)?(?: confirm)?(?: kar do)?|confirm kar do)$/.test(
    line,
  )
}
export const declines = (s: string) =>
  /\b(?:don'?t|do not|never|stop|pause|hold (?:off|on)|wait|not yet|not now|ruko|ruk jao|mat kar\w*|abhi nahi|no thanks)\b/.test(
    s,
  ) || /^(?:no|nope|nah|nahi|cancel|cancel (?:it|checkout|preview)|skip)[.!]*$/.test(s)

export const hinglish = (s: string) =>
  /\b(?:mujhe|mujhko|bhai|kuch|dikha\w*|mangwa\w*|chalega|lekin|bilkul|nahi|nhi|kar do|haan?|mat|ruko|mera|kahaa?n?|hai|andar|teekha|tikha|thoda|bhej\w*|chahiye|wala|zyada|kam|aur|sasta|batao)\b/.test(
    s,
  )

export const ordinal = (s: string) => {
  const choice = s.match(/\b(?:option|item|number|dish|choice)\s*#?([1-9])\b|#([1-9])\b/)
  if (choice) return Number(choice[1] || choice[2]) - 1
  if (/\b(?:first|1st|pehla|pehli)\b/.test(s)) return 0
  if (/\b(?:second|2nd|doosra|dusra|dusri)\b/.test(s)) return 1
  if (/\b(?:third|3rd|teesra|teesri)\b/.test(s)) return 2
  if (/\b(?:fourth|4th)\b/.test(s)) return 3
  if (/\b(?:fifth|5th)\b/.test(s)) return 4
}

const counts: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  ek: 1,
  do: 2,
  teen: 3,
  chaar: 4,
  paanch: 5,
  char: 4,
  panch: 5,
  das: 10,
}
const count = '(?:-?\\d+(?:\\.\\d+)?|' + Object.keys(counts).join('|') + ')'
const units = '(?! (?:rupees?|mins?|minutes?|ke andar|rs|stars?)\\b)'
const targetedEdit = new RegExp(
  '\\b(?:increase|decrease|reduce|make|change|set|update)(?: [a-z]+){1,6} to (' + count + ')\\b' + units,
)
const edit = new RegExp(
  '(?:^|\\b)(?:(?:make|set|change|update)(?: the)?(?: it| that| them| qty| quantity| this| one)?(?: to)? |actually |quantity (?:of |to )?)(' +
    count +
    ')\\b' +
    units +
    '|^(' +
    count +
    ') (?:kar do|chahiye)\\b',
)
const portions = new RegExp(
  '(?:\\bfor (?:the )?|(?:^|\\b)(?:order|add|get me|bring me|send me|want|need|give me) |^)(' +
    count +
    ')\\b' +
    units +
    '|\\b(' +
    count +
    ') ?(?:x|portions?|plates?|servings?|people|pieces?)\\b|\\bx(\\d+)\\b',
)
function parseCount(match: RegExpMatchArray | null) {
  if (!match) return
  const token = match.slice(1).find(Boolean)
  if (token) return counts[token] ?? Number(token)
}
export const editCount = (s: string) => parseCount(s.match(edit) ?? s.match(targetedEdit))
export const quantity = (s: string) => {
  // "Add the second one" refers to a position, not a serving count.
  if (/^do\b/.test(s) && !/^do (?:kar do|chahiye|plates?|portions?)/.test(s)) return
  return editCount(s) ?? parseCount(s.match(portions))
}

const ingredient =
  '(?:tree[ _-]?nuts?|ground[ -]?nuts?|pea[ -]?nuts?|moongphali|moongfali|mungfali|badam|kaju|anda|doodh|nuts?|cashews?|almonds?|walnuts?|pistachios?|dairy|milk|gluten|wheat|soy(?:a|beans?)?|egg(?:s)?|shell[ -]?fish|prawns?|shrimps?|crabs?|fish|seafood|paneer|chicken|meat|mutton|onions?|garlic|chill?i(?:es)?|sugar|sesame|mushrooms?)'
const separated = '(?: (?:or |and |aur |ya |/ )?' + ingredient + ')*'
const forbidden = new RegExp(
  '\\b(?:no|without(?: any)?|allerg(?:ic to|y to|ies to)|avoid|exclude|excluding|remove|minus|skip|hold the|cannot eat|can\\x27t eat|free (?:of|from)|(?:don\\x27t|do not) (?:include|add|want|eat|like)) (?:(?:any|all) )?(' +
    ingredient +
    separated +
    ')\\b|\\b(' +
    ingredient +
    separated +
    ')(?:[ -]free| (?:allergy|allergies|not allowed|(?:bilkul )?(?:nahi|nhi)|mat daalo))\\b',
  'g',
)
// Extra speech variants are translated into the same vocabulary as profile restrictions.
const ingredientAlias: Record<string, string> = {
  moongphali: 'peanut',
  mungfali: 'peanut',
  badam: 'almond',
  kaju: 'cashew',
  anda: 'egg',
  doodh: 'milk',
  pistachio: 'tree_nut',
  pistachios: 'tree_nut',
  shrimps: 'shrimp',
  crabs: 'crab',
}
function exclusions(s: string) {
  const allergens: string[] = [],
    exclude: string[] = []
  let vegetarian = false
  let unknown: string | undefined
  const positive = s.replace(forbidden, (phrase: string, a: string, b: string) => {
    for (const term of (a || b).match(new RegExp(ingredient, 'g')) ?? []) {
      if (term === 'meat') vegetarian = true
      else if (/^(?:paneer|chicken|mutton|fish|seafood)$/.test(term) && !phrase.includes('allerg')) {
        if (term === 'seafood') {
          exclude.push('fish')
          allergens.push('shellfish')
        } else exclude.push(term)
      } else if (
        /^(?:onions?|garlic|chill?i(?:es)?|sugar|sesame|mushrooms?|wheat|paneer|chicken|mutton|fish|seafood)$/.test(
          term,
        )
      ) {
        unknown = term
      } else {
        const canonical = (ingredientAlias[term] ?? term).replace(/^(pea|ground)[ -]/, '$1')
        allergens.push(...toAllergens([canonical]))
      }
    }
    return ' '
  })
  if (/\b(?:allerg\w*|intoleran\w*|vegan|lactose|[a-z]+-free)\b/.test(positive))
    unknown ??= 'this restriction'
  return { allergens, exclude, vegetarian, positive, unknown }
}

export const stricterDiet = (a?: Diet, b?: Diet) => (a || b ? strictest(a, b) : undefined)
export function deduceDiet(s: string): Diet | undefined {
  if (/\bjain\b/.test(s)) return 'jain'
  if (/\b(?:no|avoid|without) non[ -]?veg(?:etarian)?\b/.test(s)) return 'veg'
  if (/\b(?:veg(?:etarian)?|veggie|shakahari)\b/.test(s.replace(/\bnon[ -]?veg(?:etarian)?\b/g, '')))
    return 'veg'
  if (/\b(?:eggetarian|eggitarian)\b/.test(s)) return 'eggetarian'
  if (/\bnon[ -]?veg(?:etarian)?\b/.test(s)) return 'nonveg'
}

const money = '(?:₹|rs\\.?|inr)?\\s*(\\d+(?:\\.\\d{1,2})?)'
const cap = new RegExp(
  '(?:\\b(under|below|less than|within|upto|up to|no more than|at most|max(?:imum)?(?: price| spend)?(?: of)?|budget(?: is| of| at| to)?|around|about|cheaper than|not over)|([<≤]=?))\\s*' +
    money +
    '(?!\\d|\\.\\d| (?:mins?|minutes?|stars?)\\b)',
)
const afterCap = new RegExp(
  money + '\\s*(?:rs\\.?|rupees?)?\\s*(?:ke (andar|neeche)|or (?:less|below)|max(?:imum)?|budget)\\b',
)
export function limit(s: string) {
  const prefix = s.match(cap)
  const suffix = s.match(afterCap)
  if (!prefix && !suffix) return
  const strict = ['under', 'below', 'less than', 'cheaper than', '<', 'neeche'].includes(
    prefix?.[1] || prefix?.[2] || suffix?.[2] || '',
  )
  const [whole, fraction = ''] = (prefix?.[3] ?? suffix![1]).split('.')
  // Subtract a paise, keeping e.g. "under 300" distinct from "up to 300".
  const amount = (Number(whole) * 100 + Number(fraction.padEnd(2, '0')) - Number(strict)) / 100
  return { amount, each: /\b(?:each|per (?:dish|person|plate|item|serving)|apiece)\b/.test(s) }
}

const cuisines: [RegExp, string][] = [
  [/\bsouth[ -]indian\b/, 'South Indian'],
  [/\bnorth[ -]indian\b/, 'North Indian'],
  [/\b(?:chinese|indo-chinese)\b/, 'Chinese'],
  [/\bstreet food\b/, 'Street Food'],
  [/\b(?:desserts?|sweets?|meetha)\b/, 'Desserts'],
  [/\bhealthy\b/, 'Healthy'],
  [/\bsea ?food\b/, 'Seafood'],
]
const menuTerms =
  /\b(?:paneer|pizza|pasta|burgers?|sushi|naan|tandoori|samosas?|biryani|egg|butter|chicken|mutton|prawns?|crab|fish|curry|fried|rice|masala|dal|dosa|mysore|idli|sambar|medu|vada|upma|lemon|rava|chettinad|chilli|kung|pao|veg dum|manchurian|schezwan|hakka|noodles|kathi|roll|chaat|khichdi|salad|sprouts|quinoa|grilled|bowl|kadai|tikka|aloo|paratha|chole|bhature|makhani|jeera|rogan|josh|fry|thali|bhel|puri|pav|dabeli|pani|bhaji|chocolate|brownie|fruit|custard|gulab|jamun|rasmalai|peanut|chikki|momos?|sandwich|ice cream|tacos?|wraps?|coffee|tea|soup)\b/g
export function namedDish(s: string) {
  const terms = s
    .replace(/\b(biryani|dosa|egg|roll|salad|brownie|idli|paratha|bowl|thali)s\b/g, '$1')
    .replace(/\bbiriyani\b/g, 'biryani')
    .replace(/\bshrimps?\b/g, 'prawn')
    .replace(/\bprawns\b/g, 'prawn')
    .replace(/\bchili\b/g, 'chilli')
    .match(menuTerms)
  return terms?.join(' ')
}
function restaurant(s: string) {
  const id = s.match(/\br\d{3}\b/)?.[0]?.toUpperCase()
  const name = s.match(
    /\b(?:from|at|menu (?:of|for)) (?:the )?([a-z][a-z'-]* [a-z][a-z'-]* \d{1,3})\b/,
  )?.[1]
  return { id, name }
}

export function mealNow(now = new Date()): NonNullable<Filters['meal']> {
  const h = new Date(now.getTime() + 330 * 60_000).getUTCHours()
  if (h < 5 || h >= 23) return 'late'
  if (h < 11) return 'breakfast'
  if (h < 16) return 'lunch'
  if (h < 19) return 'snack'
  return 'dinner'
}
const union = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])]
export function restrictions(f: Filters): Constraints {
  const { diet, allergens, exclude, max_price, max_total, min_spice, max_spice, max_eta_minutes } = f
  return { diet, allergens, exclude, max_price, max_total, min_spice, max_spice, max_eta_minutes }
}

export function interpret(s: string, prev: Filters = {}, anchor?: Dish) {
  const { allergens, exclude, positive, vegetarian, unknown } = exclusions(s)
  const f = { ...prev }
  f.diet = stricterDiet(prev.diet, vegetarian ? 'veg' : deduceDiet(s))
  if (allergens.length) f.allergens = union(prev.allergens, allergens)
  if (exclude.length) f.exclude = union(prev.exclude, exclude)
  f.weather = /\b(?:weather|mausam)\b/.test(s) || undefined
  const budget = limit(s)
  if (budget) f[budget.each ? 'max_price' : 'max_total'] = budget.amount
  const eta = s.match(/\b(\d{1,3})\s*(?:minutes?|mins?)\b/)
  if (eta) f.max_eta_minutes = Number(eta[1]) - Number(/(?:under|less than|below) \d+\s*(?:min)/.test(s))
  if (/\b(?:half an hour|half hour)\b/.test(s)) f.max_eta_minutes = 30
  const rating = s.match(
    /(?:rated (?:at least )?|rating (?:of )?|at least )([0-5](?:\.\d)?)\b|\b([0-5](?:\.\d)?)(?:\+|[ -]stars?\b)/,
  )
  if (rating) f.min_rating = Number(rating[1] || rating[2])
  if (/\b(?:highest[ -]rated|top[ -]rated|best rated|best reviewed)\b/.test(s)) f.sort = 'rating'
  if (/\b(?:quick|quickest|fast|fastest|asap|soonest|jaldi)\b/.test(s)) f.sort = 'eta'
  if (/\b(?:cheap|cheapest|cheaper|budget friendly|affordable|sasta|sasti)\b/.test(s)) {
    f.sort = 'price'
    if (anchor && /\b(?:cheaper|sasta|sasti)\b/.test(s) && !budget) {
      f.max_price = Math.min(f.max_price ?? Infinity, rupees(paise(anchor.price) - 1))
    }
  }
  const spice = s.match(/(?:spice(?: level)?|spiciness) (?:of )?([0-5])\b/)
  if (spice) f.min_spice = f.max_spice = Number(spice[1])
  else if (/\b(?:less spicy|milder|kam (?:spicy|tikha|teekha))\b/.test(s)) {
    f.max_spice = Math.max(0, (anchor?.spice_level ?? prev.min_spice ?? 3) - 1)
    delete f.min_spice
  } else if (/\b(?:not spicy|no spice|non[ -]spicy|mild|no heat|not too spicy)\b/.test(s)) {
    f.max_spice = /\b(?:not spicy|no spice|non[ -]spicy)\b/.test(s) ? 1 : 2
    delete f.min_spice
  } else if (/\b(?:spicy|hot|spicier|teekha|tikha|fiery)\b/.test(s)) {
    f.min_spice = /\b(?:spicier|more spicy|zyada)\b/.test(s)
      ? Math.min(5, (anchor?.spice_level ?? prev.min_spice ?? 3) + 1)
      : /\b(?:extra|very|fiery)\b/.test(s)
        ? 5
        : 4
    delete f.max_spice
  }
  const { id, name } = restaurant(positive)
  const subject = positive.split(/\b(?:instead of|rather than)\b/)[0]
  const dish = namedDish(name ? subject.replace(name, '') : subject)
  const cuisine = cuisines.find(([re]) => re.test(subject))?.[1]
  const meal = subject.match(
    /\b(breakfast|lunch|dinner|snack|late)(?:s| night)?\b/,
  )?.[1] as Filters['meal']
  if (name || id || dish || cuisine) {
    f.query = name ?? dish
    f.restaurant_id = id
    f.cuisine = cuisine
  }
  if (meal) f.meal = meal
  else if (!f.meal && /\b(?:suggest|recommend|hungry|recommendations|right now|bhook|craving)\b/.test(s))
    f.meal = mealNow()
  const hasSubject = Boolean(name || id || dish || cuisine)
  const meaningful = Boolean(
    hasSubject ||
    f.weather ||
    vegetarian ||
    allergens.length ||
    exclude.length ||
    budget ||
    deduceDiet(s) ||
    eta ||
    rating ||
    meal ||
    spice ||
    /\b(?:spicy|spicier|no spice|no heat|tikha|teekha|mild|milder|cheaper|cheapest|cheap|quick|fastest|asap|hungry|light|healthy|recommend|suggest|nearby|popular|sasta|trending|surprise me|options|restaurants?|food|meal|browse|top rated|highest rated|show me more)\b/.test(
      s,
    ),
  )
  return { filters: f, unknown, hasSubject, meaningful, venue: name, dish, cuisine, positive }
}

export function otherCity(s: string, saved: string) {
  const city = s.match(/\b(?:bengaluru|bangalore|hyderabad|delhi|mumbai|bombay|chennai|pune)\b/)?.[0]
  return (
    city && city.replace('bangalore', 'bengaluru').replace('bombay', 'mumbai') !== saved.toLowerCase()
  )
}
