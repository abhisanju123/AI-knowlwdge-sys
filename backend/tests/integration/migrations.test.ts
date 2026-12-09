import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, runMigrations } from '../../src/db/migrator.js';
import { getPool } from '../../src/db/pool.js';

const query = (text: string, params?: unknown[]) => getPool().query(text, params);

describe('migrations', () => {
  const tempDirs: string[] = [];

  async function makeMigrationDir(files: Record<string, string>): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'ska-migrations-'));
    tempDirs.push(dir);
    for (const [name, sql] of Object.entries(files)) {
      await writeFile(path.join(dir, name), sql);
    }
    return dir;
  }

  afterEach(async () => {
    await query(`DELETE FROM schema_migrations WHERE name LIKE '09%'`);
    await query('DROP TABLE IF EXISTS migration_probe, migration_half_done');
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('has applied every migration file in the repository', async () => {
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
    const { rows } = await query('SELECT name FROM schema_migrations ORDER BY name');

    expect(files.length).toBeGreaterThanOrEqual(6);
    expect(rows.map((r) => r.name)).toEqual(files);
  });

  it('is idempotent: running again applies nothing', async () => {
    const result = await runMigrations(getPool());

    expect(result.applied).toEqual([]);
    expect(result.alreadyApplied.length).toBeGreaterThanOrEqual(6);
  });

  it('applies new files once and rejects edits to applied migrations', async () => {
    const dir = await makeMigrationDir({
      '0901_probe.sql': 'CREATE TABLE migration_probe (id int);',
    });

    expect((await runMigrations(getPool(), dir)).applied).toEqual(['0901_probe.sql']);
    expect((await runMigrations(getPool(), dir)).applied).toEqual([]);

    await writeFile(path.join(dir, '0901_probe.sql'), 'CREATE TABLE migration_probe (id bigint);');
    await expect(runMigrations(getPool(), dir)).rejects.toThrow(/modified after it was applied/);
  });

  it('rolls back a failing migration completely and does not record it', async () => {
    const dir = await makeMigrationDir({
      '0902_broken.sql':
        'CREATE TABLE migration_half_done (id int); SELECT * FROM table_that_does_not_exist;',
    });

    await expect(runMigrations(getPool(), dir)).rejects.toThrow(/0902_broken\.sql failed/);

    const table = await query(`SELECT to_regclass('migration_half_done') AS t`);
    const recorded = await query(`SELECT 1 FROM schema_migrations WHERE name = '0902_broken.sql'`);
    expect(table.rows[0].t).toBeNull();
    expect(recorded.rows).toHaveLength(0);
  });
});
