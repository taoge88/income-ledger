# 收益记账 · 独立网页版

手机、电脑浏览器打开同一个网址，用邮箱登录，记账自动同步。全部用免费服务：
网页放免费托管（Vercel / Netlify），账存 Supabase 免费云数据库。

文件说明：

| 文件 | 作用 |
|---|---|
| `index.html` / `style.css` / `app.js` | 网页本体 |
| `config.js` | 填你的 Supabase 地址和 anon key |
| `supabase-schema.sql` | 建表脚本，粘贴到 Supabase 执行一次 |
| `supabase-approval.sql` | 注册审核脚本（见文末「注册审核」），粘贴到 Supabase 执行一次 |

---

## 第一步：注册 Supabase 并建项目（约 5 分钟）

1. 打开 https://supabase.com ，点 **Start your project**，用邮箱或 GitHub 注册登录。
2. 点 **New project**：
   - Name 随便填，比如 `income-ledger`
   - Database Password 设一个密码并记下来（平时用不到，但别丢）
   - Region 选离中国近的，比如 **Southeast Asia (Singapore)**
   - Plan 选 **Free**
3. 点 **Create new project**，等 1–2 分钟项目建好。

## 第二步：建表

1. 左侧菜单点 **SQL Editor** → **New query**。
2. 把本文件夹里 `supabase-schema.sql` 的全部内容复制粘贴进去。
3. 点 **Run**。看到 Success 就好了（只需做一次）。

## 第三步：开启邮箱登录

1. 左侧菜单 **Authentication** → **Providers**（或 Sign In / Providers）。
2. 确认 **Email** 是开启状态（默认就是开的）。
3. 小建议：把 **Confirm email**（邮箱确认）关掉，这样注册完不用去邮箱点链接、直接就能登录。
   这是个人账本，关掉更省事；不关也可以，注册后去邮箱点确认链接再登录。

## 第四步：复制两个值填进 config.js

1. 左侧菜单 **Project Settings**（齿轮图标）→ **API**。
2. 复制 **Project URL** 和 **anon public** 这串 key。
3. 打开 `config.js`，把两个占位文字换成你复制的值，保存。
   （也可以把这两个值发给小艾，帮你填好重新打包。）

> **anon key 可以公开**，放在网页里没问题，数据靠数据库的 RLS 策略保护，只有登录的本人能看自己的账。
> ⚠️ 但 **service_role key 是最高权限密钥，绝对不要发给任何人、不要填进网页。**

## 第五步：把网页部署到免费托管（二选一）

### 方式 A：Netlify（拖拽最简单）

1. 打开 https://app.netlify.com 注册登录。
2. 把整个 `webapp` 文件夹拖到页面上的部署区域（或 Sites → Add new site → Deploy manually 后拖拽）。
3. 几秒后得到一个网址，类似 `https://xxx.netlify.app`，这就是你的记账网址。

### 方式 B：Vercel

1. 打开 https://vercel.com 注册登录。
2. Add New → Project → 选择上传/导入这个文件夹（或用 GitHub 仓库导入）。
3. Framework Preset 选 **Other**，直接 Deploy，得到 `https://xxx.vercel.app` 网址。

> 以后改了文件（比如改 config.js），重新拖拽/部署一次即可，网址不变。

## 第六步：打开网址，注册并导入历史账

1. 手机或电脑浏览器打开你的网址。
2. 填邮箱+密码，点「第一次用？注册账号」，再登录。
3. 进 **设置 → 导入历史数据**，选择历史 CSV 文件（`income-ledger-import-2026.csv`），点「导入」。
4. 去看板核对：2026 年 12 月应为 ¥9,404.34，全年 ¥111,306.69。
5. 把网址收藏到手机浏览器/加到桌面，以后点开就能记。

---

## 免费额度与注意事项

- **Supabase 免费版**：500MB 数据库、每月 5 万次登录用户额度，个人记账一辈子用不完。
  ⚠️ **免费项目如果连续约 1 周没人访问会被自动暂停**，暂停后打开网址会加载失败；
  登录 supabase.com 后台点一下 **Restore project** 就能恢复，数据不会丢。
  你每天记账访问它，就不会暂停。
- **托管免费版**：Netlify / Vercel 免费额度对个人网页绰绰有余。
- 服务器在国外，国内打开可能稍慢几秒，属正常。
- **备份**：建议每月在 设置 → 导出全部 CSV 存一份到电脑/网盘。
- 忘记密码：在 Supabase 后台 Authentication → Users 里可以重置/删除账号重注册
  （删账号会连带删掉该账号的账，操作前先导出备份）。
- 这个网址任何人都能打开登录页，但没有你的邮箱密码看不到账。

---

## 注册审核（管理员批准后才能记账）

新注册的人默认只能看到「等待审核」页，管理员批准后才能记账；每个人仍只看自己的账。

开通顺序（顺序不能反）：

1. **先跑 SQL**：Supabase 后台 SQL Editor → New query，粘贴 `supabase-approval.sql` 全部内容 → Run。
   管理员邮箱 250112514@qq.com 会自动成为已批准的管理员，已有账目不受影响。脚本可重复执行。
2. **再上传新版网页文件**：把更新后的 `index.html`、`style.css`、`app.js`、`config.js`、`README.md`
   上传到 GitHub 仓库覆盖同名文件（或重新部署托管），等约 1 分钟生效后刷新网址。

管理员审核：用管理员邮箱登录，底部会出现「审核」页签：
- 「待审核」里点**批准**，对方刷新页面即可记账；点**拒绝**删掉申请（对方再登录会重新提交）。
- 「已批准」里可**停用**某人（对方回到等待审核页，已记的账保留，重新批准即恢复）；不能停用自己。
