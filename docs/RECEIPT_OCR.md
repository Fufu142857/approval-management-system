# S07 报销票据识别

对应作业第 4 页、设计图 3-4 和 R20。员工可以在 Web 或微信小程序上核对报销草稿的票据图片。只有本人可以发起识别和确认。审批人仍通过原有报销详情核对费用与原件。

## 本地运行

1. 配置项目数据库和附件目录，执行 `pnpm db:migrate`。本阶段新增 `019_receipt_ocr.sql`。
2. 在运行 Next.js 的机器上安装 Tesseract 5 和简体中文、英文语言包。macOS 可用 `brew install tesseract tesseract-lang`，Debian 可用 `apt-get install tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-eng`。后续制作 Docker 镜像时，需在应用镜像内安装。
3. 在应用环境中运行 `tesseract --list-langs`，确认有 `chi_sim` 和 `eng`。若语言包在其他目录，在本机 `.env.local` 设置 `TESSDATA_PREFIX` 指向直接包含两个 `.traineddata` 文件的目录，重启 Web 服务。不要提交本机配置或票据。
4. 运行 `pnpm dev`，登录已激活的员工账号。小程序复用此后端，启动步骤见[小程序运行与验收](MINIPROGRAM.md)。

识别使用服务端本地进程，图片通过标准输入传递，无需云服务密钥。每个应用进程最多同时运行两个识别任务，单个 Tesseract 进程限时 10 秒。语言包缺失可能降低识别质量。引擎不可用、繁忙、超时或没有可用字段时可手填。暂不识别 PDF，仍可上传、预览和手工登记。

## 演示步骤

1. 新建报销，保存一条费用明细。在这条费用下上传 JPEG 或 PNG。小程序上传前会自动保存草稿。Web 点击“识别并核对”，小程序点击票据旁的“识别”。
2. 对照原图核对日期、金额和可选票据号码。金额优先取价税合计、实付等明确标注的合计值。图像质量、票据布局和多个金额均可导致误读。可放大原图、修正或重新识别。关闭或返回不会改动费用。
3. 点击“确认并填入”，保存这一行的日期和金额以及这一张票据的号码。其他未保存内容仍需保存草稿。同一费用行有多张票据时，后一次确认会替换该行的金额和日期，不做累加。若要分别计费，请拆成多行。
4. 上传空白测试图，识别后按原图手填并确认。也可直接返回表单手填费用。提交时仍须通过费用类别、用途、票据、金额、关联来源等原有校验。示例图只用于测试。

## 复验与证据

使用专用的 `_test` 库和测试附件目录。项目测试会清理测试数据，请勿使用开发库。运行以下命令时，Chrome 已安装，Tesseract 可通过 PATH 调用。

```sh
pnpm exec vitest run tests/reimbursement-attachments.test.ts tests/reimbursement-submission.test.ts
pnpm build
TEST_RECEIPT_OCR=1 E2E_BROWSER_CHANNEL=chrome pnpm exec playwright test tests/e2e/reimbursement.spec.ts -g OCR
```

浏览器用例生成合成英文票据，识别出日期 `2026-10-18`、金额 `256.00` 和号码 `98765432`。确认前数据库金额仍为 `0.10`。更正为 `255.80`、`98765433` 并确认后重读，其他未保存标题未写入。第二张空白图进入手填，手工确认 `98.50` 后重读一致。两张核对弹窗截图分别生成在 `tmp/screenshots/reimbursement-ocr-recognized.png` 与 `tmp/screenshots/reimbursement-ocr-manual.png`，不随 Git 上传。

小程序使用模拟微信接口、真实路由和临时测试库，验证合成中文票据识别、取消、旧结果失效、日期与金额校验、确认后重开、提交、两级通过及通知。首行改为 `255.80`，与第二行 `0.10` 合计 `255.90`。320 和 390 像素宽度检查采用编译模板的浏览器预览。尚未验证真机拍摄、HTTPS 和真实票据的识别准确率。
