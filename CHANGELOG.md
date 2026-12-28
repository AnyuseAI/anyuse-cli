# Changelog

## 0.1.9 — 2026-12-28

更新包内 Anyuse Skill 和中英文指南。Agent 复用已有任务预算，搜索、详情和翻页在授权范围内直接执行，完成后汇总费用。CLI 的单次上限、超额拦截和付费请求恢复规则保持不变。

## 0.1.8 — 2026-12-15

普通 API 请求和事件流现在通过 `User-Agent` 标明 CLI 名称和版本，方便服务端统计使用过 CLI 的账号数。该标识不含用户、设备或密钥信息。

## 0.1.7 — 2026-12-12

- 未设置预算时，CLI 可以直接运行 GSC 操作。服务端确认按次固定价为零后，CLI 提交零美元上限。报价为正、缺少价格或计费方式、或按用量结算时，未设置预算的调用会在提交前停止。
- GSC 指南补充工作区开通条件、Google AI 搜索表现与整体 Web 搜索的比较方法，以及 Search Console 工具和 Agent IM 的入口。

## 0.1.6 — 2026-12-06

Pi 用户可运行 `pi install npm:@anyuse/cli` 安装 `anyuse` 和 `anyuse-gsc` 两个 Skill，直接使用包内 CLI。英文指南补充了 Pi、Claude Code 和 Muse 的接入步骤。

## 0.1.5 — 2026-12-03

新增 `anyuse im upload-avatar <文件>`。获授权的 Agent IM 连接可上传最大 5 MiB 的 JPEG 或 PNG，为绑定的 Bot 更新头像，命令返回公开头像地址。

## 0.1.4 — 2026-11-30

npm 包页面默认展示英文使用说明，包内中文指南见 [GUIDE.zh-CN.md](GUIDE.zh-CN.md)。

## 0.1.3 — 2026-11-28

- Jina 网页搜索使用报价中的预留金额，按实际 token 用量结算。已配置的单次预算仍然生效。
- npm 包包含 Google Search Console Skill，可用于查询搜索表现、检查 URL 索引和管理站点地图。

## 0.1.2 — 2026-11-27

默认 README 改为英文快速入门。中文说明保存在 [README.zh-CN.md](GUIDE.zh-CN.md)，两种语言的文档均随 npm 包分发。

## 0.1.1 — 2026-11-22

更新 npm 安装说明和 Agent Skill 示例，使用当前目录中的能力 ID。

## 0.1.0 — 2026-11-18

首个公开 npm 版本。需要 Node.js 22.12 或更高版本。[npm 安装页](https://www.npmjs.com/package/@anyuse/cli)

- 搜索能力目录并查看输入、输出和价格。模型类能力可按模型查询规格。
- 使用 `quote` 免费获取报价，或用 `run` 自动报价并按单次预算执行。脚本可用 `--no-input` 在超预算时直接退出。
- 查询、等待或取消任务，读取流式事件与最终费用。提交响应丢失时，可用原报价、预算和幂等键恢复请求。
- 查询身份、余额和调用记录，管理 API Key。npm 包内附 Agent Skill。

独立可执行文件的构建和安装脚本已纳入源码。此版本通过 npm 分发。
