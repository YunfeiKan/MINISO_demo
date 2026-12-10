import { createDemo } from './demo.js';

const { app, database } = createDemo();
const port = process.env.DEMO_PORT || 3001;
const server = app.listen(port, '127.0.0.1', () => {
  console.log(`演示地址：http://127.0.0.1:${port}（内存数据库，重启后重置）`);
});
server.on('error', error => {
  database.close();
  console.error('演示服务启动失败：', error.message);
  process.exitCode = 1;
});
