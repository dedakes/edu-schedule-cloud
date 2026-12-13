# 课表助手 · 云端版（网页前端 + 登录教务系统的后端）

这套东西解决一件事：**在 iPhone 上打开一个网址，填学校教务系统网址和账号，课表自动抓下来，以后每次打开自动同步。** 不需要安卓手机，也不需要手动导 .ics。

## 为什么必须有后端

浏览器有同源策略：网页里的 JS 不能读别的域名的页面，也不能替你在教务系统的登录页上填表提交；https 页面还会被拦掉对 http 教务系统的请求。所以「自动登录 + 抓课」只能由一台服务器代做——安卓 App 能做，是因为它在 WebView 里跑，本身就是一个浏览器。

代价要说清楚：**登录时密码会经过这台服务器一次**（教务系统只认明文密码）。本项目的处理方式是：

- 网页把学号/密码存在 **iPhone 本地**（localStorage），后端不留账号库；
- 后端只在**进程内存**里保留一个会话（复用 Cookie），不写磁盘、不写日志，重启即清；
- 网页点「清除账号」可以随时抹掉本机保存的密码。

如果你不能接受密码离开设备，就别用这条线，继续用安卓 App 抓课 + 导出 .ics。

## 目录

```
云端版/
├─ server/
│  ├─ app/
│  │  ├─ main.py      FastAPI 入口：/api/probe、/api/sync、/api/logout、静态网页
│  │  ├─ jsxsd.py     强智 jsxsd 门户（/jsxsd/ 路径）适配
│  │  ├─ jwgl.py      通用 ASP.NET 门户适配（default2.aspx + __VIEWSTATE）
│  │  ├─ grid.py      课表解析：竖表（表头是星期）+ 横表（行是星期）
│  │  ├─ captcha.py   验证码识别（有 ddddocr 就自动，没有就手填）
│  │  └─ config.py    超时、会话时长等配置
│  ├─ tests/          本地假教务系统 + 端到端用例
│  ├─ requirements.txt
│  └─ run.bat / run.sh
├─ web/               网页（从 ../iOS版 同步过来，带「教务系统」同步界面）
├─ Dockerfile
└─ render.yaml        免费云 Render 的部署描述
```

## 本地跑一遍（先确认能抓到你学校的课）

```powershell
cd 云端版\server
.\run.bat
```

浏览器打开 <http://127.0.0.1:8000>，设置页「教务系统」里：

- 后端地址：`http://127.0.0.1:8000`（同源访问时会自动填上）
- 学校教务系统网址：例如 `jwxt.你的学校.edu.cn`（不用带 `/jsxsd/`，后端会自己补）
- 学号、密码 → 点「登录并抓课表」→ 需要验证码时照图填一次

手机和电脑连同一个 WiFi 时，手机浏览器打开 `http://电脑局域网IP:8000` 也能用；出了这个 WiFi 就不行——所以要上线到云端。

## 上线：Render 免费实例（推荐，不用备案）

1. 把 `云端版/` 这个目录推到 GitHub（公开或私有都行）。
2. 打开 <https://render.com>，用 GitHub 登录 → **New +** → **Blueprint** → 选这个仓库（有 `render.yaml` 会自动识别）→ 确认。
   也可以 **New + → Web Service**，Runtime 选 **Docker**，Root Directory 留空。
3. 等构建完成，拿到形如 `https://keschedule-xxxx.onrender.com` 的地址。
4. iPhone 打开这个地址 → 分享 → **添加到主屏幕**，以后从桌面图标进。
5. 设置页「教务系统」：后端地址会自动识别成同一个域名，只需填学校网址 + 学号 + 密码。

注意免费实例的两个毛病：

- **15 分钟没人访问就休眠**，下次打开要等 30–60 秒冷启动；同步界面会一直转，等着就行。
- `onrender.com` 在国内偶尔慢或被墙，打不开就换 Cloudflare Tunnel、Hugging Face Spaces（Docker）或自己的服务器，镜像一样。

## 想让它自动识别验证码

`server/requirements.txt` 最后一行 `# ddddocr==1.5.6` 取消注释再部署即可。不装也能用，只是每次登录要手填一次验证码（同一会话内不会重复问）。

## 支持哪些教务系统

- **强智 jsxsd**（路径含 `/jsxsd/`，贵阳学院这类）：登录、验证码、`xskbcx_cxXsKb.html` / `xskb_list.do` 竖表都能读。
- **现代教学管理信息系统**（`default2.aspx` + `content_xs.aspx` 横表，黑龙江工程学院这类）：自动读 `__VIEWSTATE` 等隐藏字段提交表单，横表按「行=星期、格=N-M节(周次)」拆块，一格多门课也能拆开。
- 其它系统：先按通用表单登录 + 两种表格解析去试。抓不到课表时，把「登录后能打开课表页的那个网址」发我，按实际 DOM 补规则即可（后端已经把原始页面留在 `/api/sync` 的错误里，也可以加 `DEBUG_DIR` 保存）。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查，含验证码识别是否可用 |
| POST | `/api/probe` | `{url}` → 判断是 jsxsd 还是 ASP.NET、有没有验证码 |
| POST | `/api/sync` | `{url, username, password, captchaToken?, captchaCode?}` → `{ok, courses, term, currentWeek}` 或 `{needCaptcha, captchaImage}` |
| POST | `/api/logout` | `{url, username}` → 清掉内存会话 |

课程结构（和网页版/安卓版一致）：

```json
{"name":"高等数学","teacher":"张伟","location":"三教3501",
 "day":1,"start":1,"end":2,"weeks":[1,2,3],"weekText":"1-16周"}
```

## 自检

```powershell
cd 云端版\server
python tests\e2e.py
```

会拉起假教务系统（竖表 6 门课 + 横表 7 门课），跑登录、验证码、解析、双周/多段周次、一格多门课等 22 条断言。

## 隐私与使用边界

- 只读取你自己的课表，不修改教务系统里的任何数据；不要拿去做高频轮询。
- 后端不保存账号密码，不记录请求体；日志只记「抓取失败」这类事件。
- 部署到公网后建议设置 `SCHEDULE_API_KEY`，并在网页里带 `X-Api-Key`（网页端暂未开放这个输入框，需要时再加）。
- 教务系统改版、学校限制外网访问、免费实例休眠都会导致同步失败，界面会给明确错误，不会假装成功。
