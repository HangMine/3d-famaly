# 家庭花谷

家长在手机上记录生活，孩子能飞到趣忆小屋重看故事，去造物工坊玩家里的物件。花谷沿用原游戏的地形、风车、石桥和飞行物理。花生车的原始模型从 ai-blog 的家庭资产迁入，属于导入它的家庭。

## 本机运行

需要 Node.js 24、Python 3.12 或更新版本，以及 PATH 中的 ffmpeg 和 ffprobe。Windows PowerShell 执行以下命令。

```powershell
python -m venv .venv
& ./.venv/Scripts/python -m pip install -r requirements.txt
npm ci
npm run build
npm start
```

首页在 [本地花谷](http://127.0.0.1:4386/)。直接打开[手机记录入口](http://127.0.0.1:4386/record)就能选照片和视频，再决定自己留着或分享给家庭。登录后进入右上角「家庭」可以邀请一位家长或切换到孩子模式。邀请链接限用一次，24 小时内有效。孩子可以挑素材和摆照片，保存或更改摆放需要家长确认。

## 记录、飞行和回看

- 每条记录可包含文字和最多 24 份照片或视频。手机照片支持 HEIC，MOV 和需要兼容播放的编码会生成 MP4 播放副本。可在详情中下载原件。
- 在工坊用一张照片创建物品，或打开带模型的物品转动查看。关联物品后的记录会同时出现在小屋和该物品的故事列表。
- 草地上可以点击地标，或用方向键飞近再交互。前进用 ↑ 或 W，转向用 ← → 或 A D，升降用 E Q。手机提供触控按钮。家长选择「摆到草地」后，共享照片会出现在照片架。收回共享时，照片同步从草地移除。
- 「找回忆」可按人物、文字、物品名搜索，也可按照片和视频画面搜索。首次使用视觉索引会下载固定版本的中文 CLIP 模型（约 750 MB）。照片在服务器本地编码，视频沿全片抽帧，点击结果播放整段。索引期间仍可保存、浏览和按文字搜索。模型与数据各有独立存放目录。[Chinese-CLIP 模型来源](https://huggingface.co/OFA-Sys/chinese-clip-vit-base-patch16)

## 从 ai-blog 迁入

先备份源工作区、数据库和对象存储。导入器读取源库的一致性快照和 S3 对象。以下命令以原花生车的所有者建立家庭，沿用其邮箱及 Better Auth 密码校验值。现有浏览器会话和第三方令牌无需迁移。重复执行会跳过已导入记录。

```powershell
& ./.venv/Scripts/python -m pip install -r requirements-import.txt
& ./.venv/Scripts/python -m scripts.import_ai_blog --source-env E:/workspace/ai-blog/.env --with-private-stories
```

默认选定花生车，可用 `--asset` 指定其他资产 ID。添加 `--with-private-stories` 时，该所有者的原话、人物、日期、已上传的照片、生活视频和已完成的插画与短片会保存在新站的私有资料库中。家长可在记录详情中选择「编辑这条趣忆」，再关联花生车或放进家庭花谷。其他家庭从自己的照片开始。

## 自托管

`VALLEY_DATA` 指定持久化目录，本机默认 `.data/`。其中包含 SQLite 数据库、原始媒体与索引。模型权重遵循 `HF_HOME`。运行期间使用一个 Uvicorn 进程，服务会接续待索引的媒体。

```sh
docker compose up --build -d
```

Compose 在服务器的 127.0.0.1:4386 提供服务，使用独立的家庭数据和模型卷。供家庭手机远程访问时，将 HTTPS 反向代理指向此端口，并设置 `VALLEY_HTTPS=1`。新的数据卷会建立空花谷。搬运已有家庭时，停止目标和来源花谷服务后整体复制 `VALLEY_DATA` 到目标卷，并把该卷交给容器中的 UID 10001，随后再启动。保留数据库与媒体的同一次备份，恢复到空目录。

## 验证

```powershell
& ./.venv/Scripts/python -m pip install -r requirements-test.txt
npm test
npm run build
```

回归覆盖家庭邀请与登录、孩子模式、故事与媒体可见范围、收回共享、物品归属、多文件失败回滚和重试去重。真实家庭是否会主动重访，需要在家长和孩子实际使用时观察。
