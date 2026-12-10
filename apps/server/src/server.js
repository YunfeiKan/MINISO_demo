import { createApp } from './app.js';
import { openDatabase } from './db.js';

const database = openDatabase();
const { app, members, lottery } = createApp(database);
members.recoverPendingRegistrations();
lottery.recoverPending();
setInterval(() => {
  members.recoverPendingRegistrations();
  lottery.recoverPending();
}, 30000).unref();
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`服务已启动，端口 ${port}`));
