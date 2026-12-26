import { execFileSync } from 'node:child_process'
import { pool } from '../server/db.ts'

try {
  const {
    rows: [counts],
  } = await pool.query(
    'select (select count(*)::int from restaurants) as restaurants, (select count(*)::int from dishes) as dishes',
  )
  if (counts.restaurants === 0 && counts.dishes === 0) {
    for (const step of ['download', 'seed'])
      execFileSync(process.execPath, ['--import', 'tsx', 'scripts/dataset.ts', step], {
        stdio: 'inherit',
      })
  } else if (counts.restaurants !== 120 || counts.dishes !== 3000) {
    throw Error('Unexpected catalogue size. Review before running db:seed explicitly.')
  }
} finally {
  await pool.end()
}
