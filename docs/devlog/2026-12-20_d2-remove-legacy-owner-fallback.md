# D2：删除 `include_legacy` 归属双轨（数据回填 + 写路径补齐 + 代码收口）

> 2026-12-20。修复方案 `docs/research/YLCRAFT_FIX_PLAN_2026-12-11.md` 批次 D 的 D2，
> 是「十个优化」里唯一剩下的数据+代码项。用户口径：「本地 docker 只有我用」——
> 不需要保留多用户/匿名兼容语义，历史数据统一归 `root`，不留无主兜底。

## 为什么不能裸删

`include_legacy` 让 `owner_user_id IS NULL` 的行对所有人可读/可写。
删分支前必须先让库里没有无主行，并且确认**没有写入路径还在产出无主行**，否则新数据会直接「看不见」。

## 1. 数据（2026-12-20 实测 + 迁移）

| 表 | 迁移前 NULL / 总数 | 处理 |
| --- | --- | --- |
| `asset_nodes` | 96 / 466（48 图 + 48 视频；47 条 `canvas_image_transform`、45 条 `download`、4 条其他） | 全部回填到 `root`（`2741e5fb...`） |
| `project_task_records` | 147 / 256（124 `creative_writing` + 23 `image_generation`） | **删除**：147 条 payload 指向的 `project_id` 全部不存在（`project-1`/`project-2`/fixture 等 32 个假 id），是 backend 测试跑在真实 PG 上留下的孤儿记录 |
| `creative_projects` / `video_generation_tasks` / `model3d_generation_tasks` | 0 | 无需处理 |

- 备份：`backups/2026-12-20_d2_owner_backfill.sql`（5 张表 `pg_dump`，3.6 MB，`backups/` 已 gitignore）。
- 流程：清理 147 条孤儿任务（`DELETE 147`）→ dry-run `asset_nodes null_before=96` →
  `--apply`（`updated=96 remaining=0`）→ 再 dry-run 五张表全 0。
- 验证：`asset_nodes` = root 455 / maskprobe01 7 / smoke_vis 4 / NULL 0。

## 2. 写入路径补齐（根因）

1. `backend/app/api/v1/canvas.py` `POST /assets/image`：`_persist_canvas_image_asset`
   新建 `AssetNode` 时没写 `owner_user_id`（12-13 还有 3 条真实画布产出变成无主）。
   路由加 `get_authenticated_principal_optional`，owner 传给落库函数并写入节点。
2. `backend/app/api/v1/creative_projects.py` `_run_creative_task`：创作类路由建任务时
   payload 没有 `_owner_user_id`（`task_persistence` 只认这个字段）→ 每条任务记录都无主。
   新增 `_project_owner_user_id(svc, project_id)` 从项目 owner 取，10 个调用点全部传入。
3. 测试隔离：`backend/tests/conftest.py` 新增 autouse fixture，把
   `task_persistence.upsert_task` 置空 —— 之前每跑一次 backend 测试就向真实
   `project_task_records` 漏写一批无主假任务（147 条的来源）。

## 3. 删除双轨分支

| 位置 | 改动 |
| --- | --- |
| `app/core/resource_auth.py` | `require_owned_or_legacy` → `require_resource_owner`：只放行归属者本人；`owner_user_id=None` 也拒绝（403）；外部 API Key 维持既有放行。全库 5 个调用文件同步改名 |
| `app/services/asset_hub/node_service.py` | 删 `include_legacy_owner`（`list_nodes` / `list_all_types`）；传了 `owner_user_id` 就 `owner_user_id = :owner_user_id`，不传=不过滤（仅内部/外部 Key） |
| `app/api/v1/assets.py` | `_list_asset_hub_cards` 删 `include_legacy`；`list_assets` 匿名直接返回空列表；登录用户 `apply_owner_filter=True` 严格过滤；`get_asset` 匿名 401 |
| `app/api/v1/asset_hub.py` | `list_nodes` 匿名返回空；新增 `_require_readable_owner`：匿名 401，登录用户必须归属一致；6 处读接口统一替换 |
| `app/api/v1/creative_projects.py` | `list_projects` 匿名=[]、登录用户严格 `owner == user.id`；`require_project_access` / `get_project` 不再放行匿名读无主项目；`require_fanqie_project_access` 同 |
| `app/api/v1/tasks.py` | `_visible_persistent_task_ids`：匿名=空集、登录用户仅自己的行（不再并入 NULL 行）；`_require_persistent_task_access` 走新 helper |

保留不动：`crawler/service.py` 的 `UPDATE ... WHERE owner_user_id IS NULL`（给旧节点补 owner 的写入逻辑，不是读取兜底）。

## 4. 测试

- 更新契约测试：`test_user_auth.py`、`test_asset_owner.py`、`test_asset_ownership_api.py`、
  `test_task_ownership_api.py`、`test_creative_project_workflow_api.py`、
  `test_creative_project_writer_room_api.py`、`test_assets_asset_hub_compat.py`、
  `test_canvas_documents.py`。
- 聚焦回归：33 passed（归属/画布/回填 6 文件）→ 53 passed（作品/兼容 3 文件）→
  135 passed 修复后 → 60 passed（任务/隔离 4 文件，确认不再泄漏）。
- 全量 `backend/tests` 见本次提交说明 / 下方补记。

## 5. 已知边界

- 外部 API Key 没有 user 映射：读取维持不过滤归属，写入的 `owner_user_id` 仍会是 NULL（既有设计，独立 change 处理）。
- `ProjectTaskRecord` 的任务中心列表暂未按 owner 过滤（删除孤儿后本地只剩 root 的行；多用户前需补）。
