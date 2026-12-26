#!/bin/sh
set -eu
node --import tsx scripts/migrate.ts
node --import tsx scripts/bootstrap.ts
exec node --import tsx server/main.ts
