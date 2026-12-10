import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { initializeDatabase } from './init-db.js';

export function openDatabase() {
  const database = new DatabaseSync(fileURLToPath(new URL('../yoyo.db', import.meta.url)));
  try {
    initializeDatabase(database);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}
