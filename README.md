# YOYO 积分抽奖 Demo

JavaScript 全栈 Demo：会员注册赠送 1000 积分，每次抽奖消耗 100 积分，实物中奖扣减库存，支持异常自动补偿和未发货订单主动退款。

## 环境与启动

- Node.js 24 或更高版本、npm；依赖安装需访问 npm 仓库。
- 在项目根目录执行：

```bash
cd apps/server
npm ci
npm start
```

依赖安装后，后续只需在 `apps/server` 运行 `npm start`。服务启动时自动初始化 SQLite 数据库和奖品库存，打开 <http://localhost:3000>。正常模式的数据保存在 `apps/server/yoyo.db`，重复启动不会重置库存。结束服务使用 `Ctrl+C`。Windows PowerShell 如果禁止执行 `npm.ps1`，将上述 `npm` 换为 `npm.cmd`。Node.js 当前可能提示 `node:sqlite` 为实验功能。

## 独立演示

在 `apps/server` 运行 `npm run demo`，访问 <http://127.0.0.1:3001>。该模式使用独立内存数据库，预置一个可退款中奖订单，重启后重置，不影响正常数据库。具体操作见 [演示脚本](docs/03-演示脚本.md)。

## 测试与数据验证

以下命令在 `apps/server` 执行：

```bash
npm test
node src/simulate-cli.js 2026
node src/probability-cli.js
```

- `npm test` 成功时退出码为 0，末尾显示通过数量和 `fail 0`；当前环境运行结果为 30 项通过。
- 模拟脚本使用独立内存数据库，输出 200 名会员、2000 次抽奖统计及对账结果；种子 2026 的对账状态为 `ok`，不通过或处理中则退出码非零。
- 概率脚本输出 100 轮验证和三种策略的反事实对比；概率检验未通过时退出码非零。

## 文档

- [设计说明](docs/05-设计说明.md)
- [测试报告](docs/06-测试报告.md)
- [数据结论报告](docs/04-数据验证结果.md)
- [项目实施拆解清单](项目实施拆解清单.md)
- [后端接口与数据模型说明](apps/server/README.md)

## Demo 限制

没有登录认证、发货接口和生产级部署保障；页面中的会员 ID 不代表身份验证。当前恢复逻辑按单进程 Demo 设计，多进程并发推进同一订单未验证。完整风险和测试范围见测试报告。
