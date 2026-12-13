# 本作业的协作约束

开始工作前先阅读 docs/STATUS.md，再阅读 README.md、docs/DEVELOPMENT_PLAN.md 和 docs/DEVELOPMENT_LOG.md。每个增量必须更新 STATUS.md 的已完成/未完成、验证结果和下一步；接口变化同步 API.md，不能只在聊天里保存进度。迁移或中断恢复时先检查 Git 状态，保留未提交成果。
外层 ../Assignment.pdf 是验收依据；../Design.pdf 是用户已完成的设计。两份文件属于隐私资料，只能保留在外层 B_S，不得复制进工程、提交到 Git 或上传公开仓库。不能把规划当作已实现功能。

## 分阶段开发

- 每轮默认只推进一个可验收阶段。先验证本阶段、更新开发日志，再创建语义明确的 Git 提交，向用户说明下一阶段。
- 不得一次生成完整作业，再拆分提交伪装成逐步开发；不得伪造提交时间、测试结果或人工作者。
- 只有配置了用户指定的独立远程仓库后才能推送；不要使用父课程仓库的 origin，不做强制推送。
- 工程仓库根目录是 B_S/approval-management-system，不是 B_S。B_S 中保留用户的 PDF 原件，仓库中不保存参考副本。不得强制添加被忽略的隐私文件。
- 提交只包含本阶段文件；保留原 PDF。按用户要求使用 stage/sNN-description 等纯功能名称，分支名不得包含 Codex、AI 或其他助手标识。AI 使用情况记录在开发文档中。
- 用户要求呈现真实的 Codex 作者贡献。以用户为主作者、Codex 参与的新提交加入 `Co-authored-by: Codex <noreply@openai.com>`；主要由 Codex 编写的独立增量可使用同一身份作为提交作者，用户仍为提交人，且不重复添加自己为共同作者。不改用户 Git 配置，不邀请账号，不给用户独立实现的模块添加 AI 署名。
- 开发按真实可验证增量提交，不强行按天切分，不倒填日期或为增加提交数量制造空提交。

## 第 6 模块

Assignment.pdf 第 3 页要求自定义审批流程模块不能使用 AI 辅助编程，保留本人独立实现。按用户最新指令，可删除该模块的占位文件、预设契约和冗余交接约束，并验证现有业务；不得新增该模块代码、迁移、类型、API、组件或测试。既有业务与公共基础设施不重构。

## 实现规范

用户长期要求：后续所有开发、修复、格式化和文件移动均须保留现有 `// Code by Hand` 注释原文；SQL 中已有的 `-- Code by hand` 等同类人工标记也须保留。移动文件时标记随文件保留，不得删除或改写以掩盖来源；新增 AI 内容不得借用该标记冒充人工实现。提交前核对已有标记未丢失。

遵守 docs/CONTRIBUTING.md。技术栈保持 Next.js 16 / React 19 / TypeScript / Tailwind CSS 4 / PostgreSQL；微信小程序独立使用 WXML / WXSS / TypeScript，并复用 HTTP API。
权限在服务端执行，禁止客户端控制申请人/部门/角色/实际审批人。金额使用精确计算，业务状态、待办、审批日志及通知在同一事务内更新。

## 界面外观约束

用户要求 UI 外观与外层 Design.pdf 完全一致，不能自行另做视觉主题。修改界面前阅读 docs/UI_GUIDELINES.md，并渲染、查看原件中对应原型，完成后检查真实浏览器截图；只读 PDF 提取文本不足以确认外观。公共框架沿用黑白灰、四格标志、左侧导航、内容顶部标题和用户菜单、浅灰底与白色卡片。已有具体原型的页面按其结构、间距、字号、图标和控件逐项对照；没有独立原型的页面沿用公共规范并如实记录，不得宣称已逐像素一致。

不复制或提交 PDF、原型提取图片与私密截图；迁移时由用户私下提供原件。原型中的示例业务和数字不代表已实现能力；未完成入口保持不可用，不用假数据填充工作台。自定义审批流程仍由本人独立实现。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
