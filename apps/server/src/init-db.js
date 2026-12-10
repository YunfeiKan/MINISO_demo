import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
export function initializeDatabase(database) {
  const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  const constraints = readFileSync(new URL('./constraints.sql', import.meta.url), 'utf8');
  database.exec('BEGIN');
  try {
    database.exec(schema);
    const negativeBalance = database.prepare('SELECT 1 FROM point_accounts WHERE balance < 0 LIMIT 1').get();
    const negativeStock = database.prepare('SELECT 1 FROM inventory WHERE available < 0 LIMIT 1').get();
    if (negativeBalance || negativeStock) {
      throw new Error('存在负数积分或库存，初始化已中止，请先核对数据。');
    }
    database.exec(constraints);
    database.exec('COMMIT');
  } catch (error) {
    if (database.isTransaction) database.exec('ROLLBACK');
    throw error;
  }
}
