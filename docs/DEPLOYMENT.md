# S08 容器部署与重建

## 从源码启动

使用安装了 Docker Engine 和 Compose v2 的 Linux 主机，或 macOS、Windows 上运行 Linux 容器的 Docker Desktop。在含 `compose.yaml` 的源码根目录执行。首次构建需联网拉取 Node、PostgreSQL、Debian 软件包和锁定的 npm 依赖。宿主机不需要另外安装数据库、Node 或 OCR。

1. 首次部署将 `.env.example` 复制为 `.env`，已有文件不要覆盖。把 `POSTGRES_PASSWORD` 和 `ADMIN_INITIAL_PASSWORD` 改成不同的随机值。建议分别执行一次 `openssl rand -hex 24`。管理员初始密码长度为 12 至 128 个字符。不要提交或分享配置文件。
2. 默认用 `http://localhost:3000`。更换端口时同时修改 `WEB_PORT` 与 `APP_ORIGIN`，例如 `3008` 和 `http://localhost:3008`。Origin 不带末尾斜杠，浏览器须使用相同主机名和端口。
3. 依次执行以下命令。第一行只验证配置，避免把展开的凭据输出到终端。

```sh
docker compose config --quiet
docker compose up -d --build --wait --wait-timeout 180
docker compose ps
curl -fsS http://localhost:3000/api/departments
```

4. 两项服务均应显示 healthy。打开登录页，使用 `admin` 和初始密码登录。按[使用手册](USER_MANUAL.md)注册和授权。初始化只建立组织与管理员，重复启动不会重置密码、添加测试用户或改写已有业务。改动环境变量不能重置已有数据库或管理员的密码。
5. 正常停止使用 `docker compose down`，在相同目录使用相同 Compose 项目名再次启动。应用升级用第二行命令重新构建。切换目录或使用不同的 `-p` 项目名会选择不同的卷。

## 部署结构

| 服务 | 容器内部                                                    | 持久化与边界                                                                     |
| ---- | ----------------------------------------------------------- | -------------------------------------------------------------------------------- |
| db   | PostgreSQL 17，db:5432                                      | postgres-data 挂载到 /var/lib/postgresql/data，默认不向宿主机开放端口            |
| web  | Node 24，Next.js 生产服务，Tesseract 及简体中文、英文语言包 | 仅绑定宿主机回环地址。attachments 挂载到 /data/attachments，位于公开静态目录之外 |

镜像按锁文件安装，构建时准备 PDF.js 资源并编译数据库初始化入口。运行镜像使用 node 用户。容器从 POSTGRES_USER、POSTGRES_DB 和原始密码构造内部地址，忽略宿主机的 DATABASE_URL 和 TEST_DATABASE_URL。Web 等待数据库健康，依次执行校验和迁移和初始化，任一步失败即退出。健康检查通过部门查询实际访问数据库。

仅在宿主机运行 Web 开发服务时，使用 [数据库说明](DATABASE.md)中的 compose.dev.yaml 覆盖配置。开发库与验收库要分开。小程序单独导入开发者工具，真机联调需要 HTTPS 反向代理、合法域名、匹配的 APP_ORIGIN 和安全 Cookie，见[移动端说明](MINIPROGRAM.md)。默认配置仅用于本机访问。

## 重建验收与数据保护

在一次性 Linux 环境或有 Docker 的本机，执行 `sh scripts/check-compose.sh`。需有 sh、openssl、curl 和 Docker Compose。脚本随机生成独立项目名和密码，默认占用回环端口 33781，可用 CHECK_PORT 覆盖。它构建镜像、登录、创建草稿、上传合成票据并识别，随后移除容器、保留卷并重建。再次登录后检查草稿金额未被候选值覆盖，比较下载字节的 SHA-256。退出时仅删除本次随机测试项目及其测试卷。

实际部署不要执行 `down -v`。升级前停止 Web 写入，成对备份 PostgreSQL 和附件卷，并将备份放在受控目录。恢复时先在隔离项目核对数据库、附件与权限，再切换服务。不要只恢复其中一项。

| 现象               | 排查                                                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- |
| 初始化失败         | 用 `docker compose logs --tail=80 web db` 查看第一条错误，检查两个示例密码是否已替换。已执行的迁移不得原地编辑。 |
| 浏览器写入返回 403 | 对照地址栏与 APP_ORIGIN，尤其是 localhost 和 127.0.0.1 的差别。修改后重新创建 web 容器。                         |
| 登录后又回到登录页 | 本地 HTTP 使用 SESSION_COOKIE_SECURE=false。HTTPS 站点设为 true。                                                |
| OCR 未返回候选值   | 用 `docker compose exec web tesseract --list-langs` 核对 chi_sim 和 eng。模糊图片可重新拍摄或手填。              |
| 重启后看不到原数据 | 核对项目名、卷和账号。先用 `docker compose ls` 和 `docker volume ls` 查找原项目，不要删除卷。                    |
