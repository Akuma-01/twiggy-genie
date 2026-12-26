import type { Dish } from '../shared/types'
import mark from './mark.svg'

export function Brand() {
  return (
    <span className="brand">
      <img src={mark} alt="" width="38" height="38" />
      twiggy
    </span>
  )
}

export function Genie() {
  return (
    <svg
      aria-hidden="true"
      className="genie"
      viewBox="0 0 170 126"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <ellipse cx="84" cy="117" rx="36" ry="5" fill="#fae8d6" />
      <g stroke="#362111" strokeWidth="2.6">
        <path d="M21 40Q23 50 31 51Q23 53 21 62Q19 53 11 51Q19 50 21 40Z" fill="#ffc22d" />
        <path d="M140 13Q141 26 152 28Q141 30 140 42Q137 30 127 28Q138 26 140 13Z" fill="#ffc22d" />
        <path
          d="M148 73Q149 80 155 81Q149 83 148 89Q147 83 141 81Q147 80 148 73Z"
          fill="#ffc22d"
          strokeWidth="2"
        />
        <g transform="rotate(-6 85 63)">
          <path
            d="M54 80L39 83M45 87Q35 96 26 85Q22 78 26 76Q26 69 32 72Q34 66 38 72L42 77Q41 70 46 73Q52 78 45 87Z"
            fill="#fff5dc"
          />
          <path d="M33 73L36 77M27 77L31 80" strokeWidth="2" />
          <path d="M122 78Q131 82 134 68" strokeWidth="5" />
          <path
            d="M127 64Q121 52 126 51Q129 50 132 56L135 48Q138 43 141 47Q149 45 148 52Q153 54 150 59Q150 65 141 70Q134 75 127 64Z"
            fill="#fff5dc"
          />
          <path d="M141 48L139 53M148 52L145 56M132 56Q137 54 137 62" strokeWidth="2" />
          <path
            d="M56 65C54 56 60 47 67 46C69 36 80 35 86 38C93 31 108 37 109 46C119 49 123 57 119 65Z"
            fill="#fff4de"
          />
          <path
            d="M48 64H125C121 86 110 97 102 99V104Q101 108 97 108H74Q69 108 69 103V99Q52 91 48 64Z"
            fill="#ff631f"
          />
          <path
            d="M53 72Q60 91 72 94Q74 99 79 99H100L98 101H72Q56 93 53 72"
            stroke="none"
            fill="#ed410b"
          />
          <path d="M50 61H124Q131 61 130 66Q130 70 124 70H49Q42 70 43 65Q43 61 50 61Z" fill="#ff8a39" />
          <path d="M53 64L70 64" stroke="#ffe5ba" />
          <path d="M73 79V82M99 79V82" strokeWidth="4.8" />
          <path d="M81 84Q86 91 91 84" />
          <path d="M67 86L70 86M102 86L105 86" stroke="#ffb978" strokeWidth="3.8" />
        </g>
        <g transform="rotate(-21 74 41)">
          <path d="M67 16C64 16 64 9 71 9H79C86 9 86 16 82 16L80 19H70Z" fill="#ffaf1f" />
          <path d="M42 44C48 9 101 9 108 44Z" fill="#ff7318" />
          <path d="M53 36Q57 28 71 24" stroke="#ffce7a" strokeWidth="4" />
          <path d="M42 40H107Q111 40 111 44Q111 48 107 48H42Q38 48 38 44Q38 40 42 40Z" fill="#ffad32" />
        </g>
        <path d="M115 25L119 19M119 32L125 31M37 25L31 20" stroke="#f16720" strokeWidth="3.4" />
      </g>
    </svg>
  )
}

export function EmptyBag() {
  return (
    <svg
      className="empty-bag"
      aria-hidden="true"
      viewBox="0 0 132 116"
      fill="none"
      stroke="#81451f"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <ellipse cx="68" cy="105" rx="46" ry="5" fill="#f7ebdc" stroke="none" />
      <g transform="rotate(6 66 62)">
        <path d="M39 40Q40 10 55 11Q68 10 69 41" />
        <path d="M37 37H99L105 98L88 103H27Z" fill="#e5ac70" />
        <path d="M33 37L44 42L53 37L62 42L72 37L82 42L91 37L88 103H27Z" fill="#ffe0af" />
        <path d="M52 49Q51 17 66 17Q80 17 79 48" />
        <path d="M38 65Q43 70 47 65M67 65Q72 70 76 65M54 73Q57 77 60 73" strokeWidth="2.8" />
        <path d="M39 72H44M70 72H75" stroke="#efa062" strokeWidth="3" />
        <path d="M96 74V93L89 101M96 93L104 97" />
      </g>
      <path d="M96 18L104 14L101 25L109 21M108 6L117 5L111 15L120 14" />
      <path d="M21 49L16 45M19 56L10 55" stroke="#e48b40" strokeWidth="3" />
    </svg>
  )
}

const cuisines = [
  'North Indian',
  'South Indian',
  'Desserts',
  'Biryani',
  'Chinese',
  'Healthy',
  'Street Food',
  'Seafood',
]
const menuTiles = [
  'Lemon Rice',
  'Idli Sambar',
  'Medu Vada',
  'Rava Upma',
  'Jeera Rice',
  'Millet Khichdi',
  'Paneer Butter Masala',
  'Chole Bhature',
  'Dal Makhani',
  'Aloo Paratha',
  'Schezwan Fried Rice',
  'Veg Manchurian',
  'Dabeli',
  'Bhel Puri',
  'Pav Bhaji',
  'Vada Pav',
  'Sprouts Chaat',
  'Paneer Tikka Salad',
  'Veg Dum Biryani',
  'Paneer Biryani',
  'Egg Biryani',
  'Egg Fried Rice',
  'Chilli Paneer',
  'Mutton Biryani',
  'Chettinad Chicken',
  'Fish Fry',
  'Crab Masala',
  'Chicken Kathi Roll',
  'Kung Pao Chicken',
  'Butter Chicken',
  'Rogan Josh',
  'Grilled Chicken Bowl',
  'Rasmalai',
  'Chocolate Brownie',
  'Fruit Custard',
  'Peanut Chikki',
]
export function CuisinePhoto({ index, dish }: { index?: number; dish?: Dish }) {
  const name = dish?.name.split(' (')[0] ?? ''
  const tile = menuTiles.indexOf(name)
  const i = index ?? (name === 'Veg Thali' ? 8 : cuisines.indexOf(dish?.cuisine ?? ''))
  return (
    <span
      className={
        'foodphoto ' +
        (tile < 0 ? 'food-' + (i < 0 ? 8 : i) : 'tile-' + (tile % 6) + ' row-' + Math.floor(tile / 6))
      }
      role="img"
      aria-label={(name || cuisines[i] || 'Food') + ' illustration'}
      title="Illustrative image"
    />
  )
}
