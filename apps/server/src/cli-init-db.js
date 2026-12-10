import { openDatabase } from './db.js';

const database = openDatabase();
database.close();
console.log('数据库初始化完成。');
