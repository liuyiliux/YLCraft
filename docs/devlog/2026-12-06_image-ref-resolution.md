# 生图报错「local variable 'diagnostics' referenced before assignment」修复（2026-12-06）

## 现象

画布上给蒙版结果节点点「生成」，前端只拿到一句 `Image generation failed: local variable 'diagnostics' referenced before assignment`，
用户完全看不出哪里错了。后端日志里其实是两层：

```
ERROR ylcraft.generic_image_backend: 图像生成失败: 平台内部图片路径无法解析（可能文件已删除或越界）
ERROR ylcraft.images: Image generation failed: local variable 'diagnostics' referenced before assignment
```

## 主因：`/api/v1/assets/{asset_id}/download` 解析不了

`media_inputs.read_media_ref()` 对 `/api/...` 只认 `?path=` 形态的地址：

```
resolve_asset_file_from_url() → 只支持 /api/v1/assets/download?path=... 与 /api/v1/assets/file?path=...
```

但**后端自己产出的稳定素材地址就是 `/api/v1/assets/{asset_id}/download`**（画布节点 `output.url`、切分/蒙版结果节点全都用它）。
于是任何「用素材库里的图当参考图」的生成，都会在这一步被判「平台内部图片路径无法解析」——
明明文件在、前端 `<img>` 也显示得出来（那是走 HTTP 路由，不是走文件系统）。

`reference_resolver.merge_reference_images()` 的合并顺序是「显式 url → 集合卡片 url → 素材 ID 解析」，
集合卡片那一步把 `/api/v1/assets/{id}/download` 当字符串塞进来了，素材 ID 明明也在 `reference_asset_ids` 里，却先被这个字符串炸掉。

修法：`read_media_ref()` 认出 `/api/v1/assets/{asset_id}/download` 形态（含带 query / 无前导斜杠）→ 直接走 `_read_asset_id()`。
常量 `ASSET_DOWNLOAD_URL_RE` 放在同文件顶部。

## 次因：`diagnostics` 在赋值前被引用，把真错误盖掉

`generic.py:generate()` 里 `diagnostics` 原来在 `try` 内、`_resolve_reference_inputs()` **之后**才初始化；
而参考图归一失败（`MediaInputError`）抛出后，`except` 分支 `return ImageGenerationResult(..., diagnostics=diagnostics)`
引用了一个还没绑定的局部变量 → `UnboundLocalError` 顶替原始异常往上冒，用户只看到变量名。

修法：`diagnostics` 挪到 `try` 之前初始化（字段不变），任何失败路径都能带上 provider/model 并保留真实原因。

## 顺带：内容级去重，同一张图别发两遍

修好 URL 解析后，同一张图会以三种写法同时到达：`/api/v1/assets/{id}/download`（集合卡片）、素材 ID（`reference_asset_ids`）、
本地路径（素材 ID 解析结果）。字符串去重挡不住 → 模型收到两张一样的参考图，既多花钱又把「参考图 2」编号挤错位。

修法：`resolve_reference_images()` 在 `read_media_ref()` 之后按 **sha256(图片字节)** 去重（公网 URL 透传那条仍按 URL 字符串去重）。

## 验收（容器内实跑，未触发真实供应商请求）

- `read_media_ref('/api/v1/assets/8f941923-.../download')` → OK asset image/png 1846460 bytes（修复前：MediaInputError）。
- 三种写法一起 `resolve_reference_images()` → **1 张**（修复前 3 张 / 直接报错）。
- `POST /api/v1/images/generate` 故意带一个不存在的素材地址 → `error: 素材 00000000-000 没有可用图片`（修复前是那句变量名）。
- 后端容器 `docker compose up -d --build backend` 重建后启动正常。

## 备注

- 该节点上一次失败发生在参考图归一阶段，**没有真的调供应商**，不存在扣费。
- 画布侧本轮改动见 `2026-12-06_canvas-entry-and-local-utils.md` 第六节（参考内容重复 chip）。
