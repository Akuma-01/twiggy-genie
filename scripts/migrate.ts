import { readdir, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { pool, tx } from '../server/db.ts'
try {
  await tx(async (db) => {
    await db.query("select pg_advisory_xact_lock(hashtext('twiggy:migrate'))")
    await db.query(
      'create table if not exists schema_migrations(name text primary key,digest text not null, applied_at timestamptz default now())',
    )
    for (const name of (await readdir('migrations')).filter((n) => /^\d+_\w+\.sql$/.test(n)).sort()) {
      const sql = await readFile('migrations/' + name, 'utf8')
      const digest = createHash('sha256').update(sql).digest('hex')
      const applied = (await db.query('select digest from schema_migrations where name=$1', [name]))
        .rows[0]
      if (applied && applied.digest !== digest) throw Error('Migration changed: ' + name)
      if (applied) continue
      await db.query(sql)
      await db.query('insert into schema_migrations(name,digest) values($1,$2)', [name, digest])
      console.log('Applied', name)
    }
  })
} finally {
  await pool.end()
}
