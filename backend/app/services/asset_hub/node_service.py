"""
YLCraft — 资产节点服务

AssetNode 是资产中枢的根节点，每个资产（图片/视频/角色/...）对应一个 Node。
Node 支持父子层级（如角色的不同装扮），并维护与标签的多对多关联。
"""

from __future__ import annotations

import logging
import os
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional
from uuid import uuid4

from sqlalchemy import select, func, or_, cast, String, text, type_coerce
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models.asset_hub import (
    AIModel,
    AssetEmbedding,
    AssetNode,
    AssetRelation,
    AssetRepresentation,
    AssetType,
    AssetTagLink,
    AssetVersion,
    Tag,
)
from app.services.asset_hub.source_taxonomy import _STORED_TO_GROUP

logger = logging.getLogger("ylcraft.asset_hub.node")

# 素材卡片派生字段的三层查找顺序（与 api/v1/assets.py 的 `_project_asset_context`
# 逐字对应）：node.metadata_json → 最新版本 lineage_json → params_json。
# 仅用于生成 SQL 片段，键名全部来自调用方常量，不含用户输入。
_CARD_META_LAYERS = (
    "asset_nodes.metadata_json",
    "lv.lineage_json",
    "lv.params_json",
)


def _coalesce_meta_value(keys: tuple[str, ...]) -> str:
    """生成「三层依次取第一个非空值」的 SQL 表达式。

    用 ``nullif(col->>'k', '')`` 而不是裸 ``->>``：Python 侧的取值函数把空字符串
    也当作「没有」，两边必须一致，否则筛选会悄悄多出或漏掉数据。
    """
    parts: List[str] = []
    for layer in _CARD_META_LAYERS:
        for key in keys:
            parts.append(f"nullif({layer}->>'{key}', '')")
    return "coalesce(" + ", ".join(parts) + ")"


class AssetNodeService:
    """资产节点 CRUD + 查询服务"""

    def __init__(self, session: AsyncSession):
        self.session = session

    # -------------------------------------------------------------------------
    # CRUD
    # -------------------------------------------------------------------------

    async def create(
        self,
        name: str,
        asset_type: AssetType | str,
        parent_id: Optional[str] = None,
        owner_user_id: Optional[str] = None,
        thumbnail_url: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
        tags: Optional[List[str]] = None,
        quality_score: Optional[float] = None,
        phash: Optional[str] = None,
    ) -> AssetNode:
        """
        创建资产节点。

        Args:
            name: 节点名称（如角色名、图片标题）
            asset_type: 资产类型
            parent_id: 父节点 ID（角色多装扮场景）
            thumbnail_url: 缩略图 URL
            metadata: 元数据（存入 metadata_json）
            tags: 标签名称列表（自动创建或关联已有标签）
            quality_score: 质量评分 0.0-1.0
            phash: 感知哈希（用于去重）

        Returns:
            AssetNode: 创建后的节点
        """
        if isinstance(asset_type, str):
            asset_type = AssetType(asset_type)

        node = AssetNode(
            id=str(uuid4()),
            name=name,
            asset_type=asset_type,
            parent_id=parent_id,
            owner_user_id=owner_user_id,
            thumbnail_url=thumbnail_url,
            metadata_json=metadata or {},
            tags_json=[],
            quality_score=quality_score,
            phash=phash,
        )
        self.session.add(node)
        await self.session.flush()
        await self.session.refresh(node)
        # asyncpg 把 PG UUID 字段返回为 UUID 对象，统一转 str 避免上游 SQLAlchemy
        # 在写 String 字段时收到 UUID 类型导致 ::VARCHAR 编码失败
        node.id = str(node.id)
        if node.parent_id is not None:
            node.parent_id = str(node.parent_id)

        # 处理标签（按名称自动创建或关联）
        if tags:
            for tag_name in tags:
                await self._ensure_tagged(node.id, tag_name)

        logger.info(
            f"[AssetNodeService] created | id={node.id} | type={asset_type.value} | name={name}"
        )
        return node

    async def get(self, node_id: str) -> Optional[AssetNode]:
        """根据 ID 获取节点"""
        return await self.session.get(AssetNode, node_id)

    async def update(
        self,
        node_id: str,
        name: Optional[str] = None,
        thumbnail_url: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
        quality_score: Optional[float] = None,
        phash: Optional[str] = None,
        increment_use_count: bool = False,
    ) -> Optional[AssetNode]:
        """
        更新节点字段。metadata 为合并式更新（不覆盖未指定的键）。

        Args:
            increment_use_count: 是否同时递增 use_count
        """
        node = await self.session.get(AssetNode, node_id)
        if not node:
            return None

        if name is not None:
            node.name = name
        if thumbnail_url is not None:
            node.thumbnail_url = thumbnail_url
        if metadata is not None:
            merged = dict(node.metadata_json or {})
            merged.update(metadata)
            node.metadata_json = merged
        if quality_score is not None:
            node.quality_score = quality_score
        if phash is not None:
            node.phash = phash
        if increment_use_count:
            node.use_count = (node.use_count or 0) + 1

        node.updated_at = datetime.utcnow()
        await self.session.flush()
        await self.session.refresh(node)
        return node

    async def delete(self, node_id: str, cascade: bool = False) -> bool:
        """
        删除节点（引用行级联清理）。

        Args:
            cascade: 是否级联删除子节点

        顺序纪律：先删引用行（表示 → 版本 → 向量/关系/标签/AI 模型）并 flush，
        再删主行——这些表对 ``asset_nodes`` 的外键都是 NO ACTION，而主/子表之间
        没有 relationship()，UoW 的跨表删除顺序不可靠（PG 实测会先发主行 DELETE）。
        """
        node = await self.session.get(AssetNode, node_id)
        if not node:
            return False

        children = await self.list_children(node_id)
        if children and not cascade:
            raise ValueError("该节点存在子节点：请使用 cascade=true 级联删除")
        for child in children:
            await self.delete(child.id, cascade=True)

        # 版本与其文件表示（表示挂在版本上，必须先删）
        versions = (
            await self.session.execute(
                select(AssetVersion).where(AssetVersion.asset_node_id == node_id)
            )
        ).scalars().all()
        version_ids = [version.id for version in versions]
        if version_ids:
            representations = (
                await self.session.execute(
                    select(AssetRepresentation).where(
                        AssetRepresentation.asset_version_id.in_(version_ids)
                    )
                )
            ).scalars().all()
            for rep in representations:
                self._remove_file_quietly(rep.file_path)
                await self.session.delete(rep)
            # 表示删除先落库，再删版本（FK：asset_representations.version_id）
            await self.session.flush()

        # 节点的直接引用行：向量 / 标签 / AI 模型 / 关系（双向）
        for model, field in (
            (AssetVersion, "asset_node_id"),
            (AssetEmbedding, "asset_node_id"),
            (AssetTagLink, "asset_node_id"),
            (AIModel, "asset_node_id"),
            (AssetRelation, "source_id"),
            (AssetRelation, "target_id"),
        ):
            rows = (
                await self.session.execute(
                    select(model).where(getattr(model, field) == node_id)
                )
            ).scalars().all()
            for row in rows:
                await self.session.delete(row)

        # 引用行删除先落库，再删主行
        await self.session.flush()
        await self.session.delete(node)
        await self.session.flush()
        return True

    @staticmethod
    def _remove_file_quietly(file_path: str) -> None:
        """尽力删除磁盘文件；失败只记日志，不阻塞行删除。"""
        try:
            path = Path(file_path)
            if path.exists():
                path.unlink()
        except OSError as exc:
            logger.warning("删除资产文件失败（忽略）：%s（%s）", file_path, exc)

    # -------------------------------------------------------------------------
    # 查询
    # -------------------------------------------------------------------------

    async def list_nodes(
        self,
        asset_type: Optional[AssetType | str] = None,
        asset_types: Optional[List[AssetType | str]] = None,
        parent_id: Optional[str] = None,
        tag_ids: Optional[List[str]] = None,
        keyword: Optional[str] = None,
        require_metadata_keys: Optional[List[str]] = None,
        require_renderable: bool = False,
        owner_user_id: Optional[str] = None,
        include_legacy_owner: bool = True,
        include_children: bool = True,
        page: int = 1,
        page_size: int = 20,
        card_filters: Optional[Dict[str, Any]] = None,
    ) -> tuple[List[AssetNode], int]:
        """
        分页查询资产节点。

        Args:
            asset_type: 按类型过滤
            parent_id: 按父节点过滤（None 表示不限，传 "root" 表示只看根节点）
            tag_ids: 按标签过滤（AND 关系：同时包含所有标签）
            keyword: 名称模糊搜索
            require_renderable: 只返回已有最新版本和主文件表示的节点。
                素材列表需要在分页前应用该条件，否则无版本/无表示的节点会占页，
                组装卡片时再被跳过，表现为第一页不足 page_size 张。
            include_children: parent_id 过滤时是否包含所有后代

        Returns:
            (节点列表, 总数)
        """
        # 用原生 SQL 避免 SQLModel enum 字段与 asyncpg 的类型冲突
        # （SQLModel 把 AssetType enum 注册成 PG enum 类型，导致 ::assettype cast 报错）
        where_parts: List[str] = []
        params: Dict[str, Any] = {}

        if asset_type is not None:
            if isinstance(asset_type, AssetType):
                type_value = asset_type.value
            else:
                type_value = AssetType(asset_type).value
            # SQLAlchemy Enum 类型默认存 enum 的 name（大写），不是 value（小写）
            # 所以查询时要用 name 匹配 DB 实际存储的值
            enum_name = asset_type.name if isinstance(asset_type, AssetType) else AssetType(asset_type).name
            where_parts.append("asset_type = :asset_type")
            params["asset_type"] = enum_name
        elif asset_types:
            # 2026-12-12：多类型合并（如 image = IMAGE + CHARACTER）时改成
            # ``asset_type IN (...)`` 一次查完再分页。原实现按类型逐个调用本方法、
            # 每个类型都拉 page*page_size 条候选，SQL 往返次数与候选量都随类型数放大。
            enum_names: List[str] = []
            for item in asset_types:
                enum_names.append(
                    item.name if isinstance(item, AssetType) else AssetType(item).name
                )
            placeholders: List[str] = []
            for i, enum_name in enumerate(dict.fromkeys(enum_names)):  # 去重保序
                param = f"asset_type_multi_{i}"
                params[param] = enum_name
                placeholders.append(f":{param}")
            where_parts.append(f"asset_type IN ({', '.join(placeholders)})")

        if parent_id is not None:
            if parent_id == "root":
                where_parts.append("parent_id IS NULL")
            else:
                where_parts.append("parent_id = :parent_id")
                params["parent_id"] = parent_id

        if keyword:
            where_parts.append("name ILIKE :keyword")
            params["keyword"] = f"%{keyword}%"

        if owner_user_id is not None or not include_legacy_owner:
            if owner_user_id is None:
                # Anonymous callers are scoped to legacy NULL rows.  Using
                # ``owner_user_id = NULL`` would never match in SQL.
                where_parts.append("owner_user_id IS NULL")
            elif include_legacy_owner:
                where_parts.append("(owner_user_id = :owner_user_id OR owner_user_id IS NULL)")
                params["owner_user_id"] = owner_user_id
            else:
                where_parts.append("owner_user_id = :owner_user_id")
                params["owner_user_id"] = owner_user_id

        # 要求 metadata_json 至少存在某些非空键（如小说要求 book_url/chapters）。
        # 用于区分"真小说"与素材库里的普通文本：count 与分页查询共用本条件，
        # 避免 total 与列表条数口径不一致（书架显示 8 本却只有 1 张卡的根因）。
        if require_metadata_keys:
            key_clauses = []
            for i, meta_key in enumerate(require_metadata_keys):
                param = f"require_meta_{i}"
                params[param] = meta_key
                key_clauses.append(f"coalesce(metadata_json->>:{param}, '') <> ''")
            where_parts.append("(" + " OR ".join(key_clauses) + ")")

        if require_renderable:
            # 与素材卡片的组装口径保持一致：软删除节点会被 ``_asset_hub_card`` 丢弃，
            # 最新版本没有文件表示时也无法出卡。这两个条件必须参与分页，
            # 否则它们会占掉当前页名额，表现为"总数不少、第一页只有 8 张"。
            where_parts.append(
                "NOT ("
                "coalesce(metadata_json->>'deleted_at', '') <> '' "
                "OR upper(coalesce(metadata_json->>'status', '')) = 'DELETED'"
                ")"
            )
            where_parts.append(
                "EXISTS ("
                "SELECT 1 FROM asset_representations r "
                "WHERE r.asset_version_id = ("
                "SELECT v.id FROM asset_versions v "
                "WHERE v.asset_node_id = asset_nodes.id "
                "ORDER BY v.version_number DESC, v.created_at DESC "
                "LIMIT 1"
                ")"
                ")"
            )

        # 标签过滤（AND 关系）
        if tag_ids:
            for i, tag_id in enumerate(tag_ids):
                alias = f"atl_{i}"
                where_parts.append(
                    f"id IN (SELECT asset_node_id FROM asset_tag_links WHERE tag_id = :{alias})"
                )
                params[alias] = tag_id

        # 卡片派生字段筛选（2026-12-12）：素材列表的多维筛选原先全在 Python 层，
        # 只能先拉 page*page_size 条候选再过滤，深页随 page 线性放大。
        # 这里把**能逐字等价表达**的三项先下沉 SQL：
        #   - platform（provider 的 coalesce 回退链）
        #   - project_id（三层 metadata）
        #   - source_stage（三层 metadata + 别名字段，忽略大小写）
        # 其余条件（status / asset_role 兜底 / tags / type / source_type）依赖卡片
        # 组装结果，暂不下沉；SQL 命中是它们的超集，只会多不会漏。
        join_clause = ""
        select_clause = "*"
        order_prefix = ""
        if card_filters:
            join_clause = (
                " LEFT JOIN LATERAL ("
                "SELECT id AS version_id, params_json, lineage_json FROM asset_versions v "
                "WHERE v.asset_node_id = asset_nodes.id "
                "ORDER BY v.version_number DESC, v.created_at DESC LIMIT 1"
                ") lv ON true"
            )
            select_clause = "asset_nodes.*"
            order_prefix = "asset_nodes."

            card_type_value = card_filters.get("card_type")
            asset_role_value = card_filters.get("asset_role")
            if card_type_value or asset_role_value:
                # 卡片 type 由主表示的 MIME 决定（image/video/audio/text），小说与集合
                # 优先；主表示取法与 representation_service.get_primaries 一致
                # （file_size DESC, id ASC 取第一条）。
                join_clause += (
                    " LEFT JOIN LATERAL ("
                    "SELECT mime_type FROM asset_representations r "
                    "WHERE r.asset_version_id = lv.version_id "
                    "ORDER BY r.file_size DESC, r.id ASC LIMIT 1"
                    ") pr ON true"
                )
                novel_cond = (
                    "(lower("
                    + _coalesce_meta_value(("source_type",))
                    + ") IN ('novel', 'novel_bookshelf', 'novel_download') OR lower("
                    + _coalesce_meta_value(("source",))
                    + ") IN ('novel_bookshelf', 'novel_download')) "
                    "AND asset_nodes.metadata_json ?| "
                    "array['book_url','chapters','chapter_count','catalogs','novel_title']"
                )
                # 库里的 asset_type 存的是枚举 **name**（如 THREE_D_MODEL），卡片用的是
                # 枚举 **value**（3d_model）；多数两者 lower 后相同，但 3D 模型不同，
                # 直接 lower() 会让这 14 条全部筛不出来。这里从枚举生成完整映射。
                name_to_value_parts: List[str] = []
                for i, item in enumerate(AssetType):
                    name_to_value_parts.append(f"WHEN :cf_at_{i} THEN :cf_av_{i}")
                    params[f"cf_at_{i}"] = item.name
                    params[f"cf_av_{i}"] = item.value
                asset_type_value_expr = (
                    "CASE asset_nodes.asset_type "
                    + " ".join(name_to_value_parts)
                    + " ELSE lower(asset_nodes.asset_type) END"
                )
                type_expr = (
                    "CASE "
                    f"WHEN {novel_cond} THEN 'novel' "
                    f"WHEN asset_nodes.asset_type = 'COLLECTION' THEN 'collection' "
                    "WHEN pr.mime_type LIKE 'image/%' THEN 'image' "
                    "WHEN pr.mime_type LIKE 'video/%' THEN 'video' "
                    "WHEN pr.mime_type LIKE 'audio/%' THEN 'audio' "
                    "WHEN pr.mime_type LIKE 'text/%' "
                    "OR pr.mime_type IN ('application/json', 'application/epub+zip') THEN 'text' "
                    f"ELSE {asset_type_value_expr} END"
                )
                if card_type_value:
                    where_parts.append(f"{type_expr} = :cf_card_type")
                    params["cf_card_type"] = str(card_type_value)

            if asset_role_value:
                # 卡片：asset_role 取三层 metadata 第一个非空值；若仍为空但有 project_id，
                # 按类型兜底：type=text → text，否则 output。与 `_project_asset_context` 一致。
                # 注意 `_coalesce_meta_value` 全空时返回 NULL（不是空串），故判 IS NOT NULL。
                role_expr = _coalesce_meta_value(("asset_role", "role", "asset_kind"))
                project_expr = _coalesce_meta_value(("project_id",))
                resolved_role = (
                    f"CASE WHEN {role_expr} IS NOT NULL THEN {role_expr} "
                    f"WHEN {project_expr} IS NOT NULL THEN "
                    f"CASE WHEN {type_expr} = 'text' THEN 'text' ELSE 'output' END "
                    "ELSE '' END"
                )
                where_parts.append(f"lower({resolved_role}) = lower(:cf_asset_role)")
                params["cf_asset_role"] = str(asset_role_value)

            status_value = card_filters.get("status")
            if status_value:
                # Python 侧对 card.status 又做了一次 .upper()，所以「小说类不转大写」
                # 的差异被抹平；这里用 upper() 对齐即可，两边严格等价。
                # coalesce 必须配 nullif：Python 把空串当作「没有」并回退到 READY。
                where_parts.append(
                    "upper(coalesce(nullif(asset_nodes.metadata_json->>'status', ''), 'READY')) "
                    "= upper(:cf_status)"
                )
                params["cf_status"] = str(status_value)

            platform_value = card_filters.get("platform")
            if platform_value:
                provider_expr = (
                    "coalesce("
                    "nullif(lv.params_json->>'provider', ''), "
                    "nullif(asset_nodes.metadata_json->>'provider', ''), "
                    "nullif(asset_nodes.metadata_json->>'platform', ''), "
                    + _coalesce_meta_value(("source",))
                    + ", 'asset-hub')"
                )
                where_parts.append(f"{provider_expr} = :cf_platform")
                params["cf_platform"] = str(platform_value)

            source_type_value = card_filters.get("source_type")
            if source_type_value:
                # 卡片：source_type = node.source_type，缺失时用 source_type_of(source)。
                # source_type_of 是「已登记则映射到分组、未登记原样返回」，用参数化 CASE
                # 逐条复刻，映射表直接取自 source_taxonomy，避免两边各写一份走样。
                source_expr = (
                    "coalesce("
                    "nullif(asset_nodes.metadata_json->>'source', ''), "
                    "nullif(lv.lineage_json->>'source', ''), "
                    "nullif(lv.params_json->>'source', ''), "
                    "'asset_hub')"
                )
                when_parts: List[str] = []
                for i, (stored, group) in enumerate(_STORED_TO_GROUP.items()):
                    when_parts.append(
                        f"WHEN {source_expr} = :cf_src_{i} THEN :cf_grp_{i}"
                    )
                    params[f"cf_src_{i}"] = stored
                    params[f"cf_grp_{i}"] = group
                mapped_expr = f"CASE " + " ".join(when_parts) + f" ELSE {source_expr} END"
                where_parts.append(
                    "coalesce(nullif(asset_nodes.metadata_json->>'source_type', ''), "
                    + mapped_expr
                    + ") = :cf_source_type"
                )
                params["cf_source_type"] = str(source_type_value)

            project_value = card_filters.get("project_id")
            if project_value:
                where_parts.append(
                    f"{_coalesce_meta_value(('project_id',))} = :cf_project_id"
                )
                params["cf_project_id"] = str(project_value)

            stage_value = card_filters.get("source_stage")
            if stage_value:
                where_parts.append(
                    "lower("
                    + _coalesce_meta_value(
                        ("source_stage", "stage", "content_type", "source_type")
                    )
                    + ") = lower(:cf_source_stage)"
                )
                params["cf_source_stage"] = str(stage_value)

        where_clause = (" WHERE " + " AND ".join(where_parts)) if where_parts else ""

        # 总数
        count_sql = text(f"SELECT count(*) FROM asset_nodes{join_clause}{where_clause}")
        total = (await self.session.execute(count_sql, params)).scalar_one()

        # 分页查询
        offset = (page - 1) * page_size
        list_sql = text(
            f"SELECT {select_clause} FROM asset_nodes{join_clause}{where_clause} "
            f"ORDER BY {order_prefix}created_at DESC LIMIT :limit OFFSET :offset"
        )
        params["limit"] = page_size
        params["offset"] = offset
        result = await self.session.execute(list_sql, params)

        # 原生 SQL 返回原始 DB 值，需手动转成 ORM 对象
        # - id/parent_id: asyncpg 返回 UUID 对象，需转 str
        # - asset_type: DB 存 enum name（大写），需转成 enum value（小写）
        nodes = []
        for row in result.mappings().all():
            row_dict = dict(row)
            if "id" in row_dict and row_dict["id"] is not None:
                row_dict["id"] = str(row_dict["id"])
            if "parent_id" in row_dict and row_dict["parent_id"] is not None:
                row_dict["parent_id"] = str(row_dict["parent_id"])
            if "asset_type" in row_dict and row_dict["asset_type"] is not None:
                # DB 存的是 enum name（大写），转成 value（小写）
                at = row_dict["asset_type"]
                if isinstance(at, str):
                    try:
                        row_dict["asset_type"] = AssetType[at.upper()].value
                    except KeyError:
                        row_dict["asset_type"] = at
            node = AssetNode.model_validate(row_dict)
            nodes.append(node)

        return nodes, total

    async def list_all_types(
        self,
        parent_id: Optional[str] = None,
        keyword: Optional[str] = None,
        require_metadata_keys: Optional[List[str]] = None,
        require_renderable: bool = False,
        owner_user_id: Optional[str] = None,
        include_legacy_owner: bool = True,
        page: int = 1,
        page_size: int = 20,
    ) -> tuple[List[AssetNode], int]:
        """跨资产类型统一分页。

        无类型筛选时不应按 AssetType 枚举逐类查询再合并；那会把每个类型各查一页，
        最终读入 ``类型数 × page_size`` 个节点及其版本/表示，24 条素材会放大成数百条。
        这里复用同一套过滤与返回转换，只把类型条件留空。
        """
        return await self.list_nodes(
            asset_type=None,
            parent_id=parent_id,
            keyword=keyword,
            require_metadata_keys=require_metadata_keys,
            require_renderable=require_renderable,
            owner_user_id=owner_user_id,
            include_legacy_owner=include_legacy_owner,
            page=page,
            page_size=page_size,
        )

    async def list_children(self, parent_id: str) -> List[AssetNode]:
        """获取直接子节点"""
        result = await self.session.execute(
            select(AssetNode)
            .where(AssetNode.parent_id == parent_id)
            .order_by(AssetNode.created_at)
        )
        return list(result.scalars().all())

    async def get_by_phash(self, phash: str) -> Optional[AssetNode]:
        """根据感知哈希去重查询"""
        result = await self.session.execute(
            select(AssetNode).where(AssetNode.phash == phash)
        )
        return result.scalar_one_or_none()

    # -------------------------------------------------------------------------
    # 标签关联（便捷方法，完整功能见 TagService）
    # -------------------------------------------------------------------------

    async def _ensure_tagged(self, node_id: str, tag_name: str) -> None:
        """按名称确保节点带有某个标签（不存在则创建）"""
        # 查找已有标签
        result = await self.session.execute(
            select(Tag).where(Tag.name == tag_name).limit(1)
        )
        tag = result.scalar_one_or_none()

        if not tag:
            tag = Tag(
                id=str(uuid4()),
                name=tag_name,
                parent_id=None,
                level=0,
                path=f"root/{tag_name}",
                category=None,
                asset_count=0,
            )
            self.session.add(tag)
            await self.session.flush()

        # 创建关联（去重）
        existing = await self.session.execute(
            select(AssetTagLink)
            .where(AssetTagLink.asset_node_id == node_id)
            .where(AssetTagLink.tag_id == tag.id)
        )
        if existing.scalar_one_or_none() is None:
            link = AssetTagLink(
                id=str(uuid4()),
                asset_node_id=node_id,
                tag_id=tag.id,
                source="manual",
            )
            self.session.add(link)
            tag.asset_count = (tag.asset_count or 0) + 1
            await self.session.flush()

    async def add_tags(self, node_id: str, tag_names: List[str]) -> None:
        """批量按名称添加标签"""
        for name in tag_names:
            await self._ensure_tagged(node_id, name)

    async def get_tags(self, node_id: str) -> List[Tag]:
        """获取节点的所有标签"""
        result = await self.session.execute(
            select(Tag)
            .join(AssetTagLink, Tag.id == AssetTagLink.tag_id)
            .where(AssetTagLink.asset_node_id == node_id)
        )
        return list(result.scalars().all())

    async def get_tags_map(self, node_ids: List[str]) -> Dict[str, List[str]]:
        """批量取节点的真实标签名（`AssetTagLink` → `Tag.name`）。

        为什么需要它：写入侧（`create` / `add_tags`）把标签存在**关联表**里，
        而卡片视图读的是 `AssetNode.tags_json`——后者创建时是空数组，两者长期不一致。
        实测后果：素材库按 `rigged` / `animated` 筛选**一条都查不到**（而标签其实写进去了），
        卡片上的标签也显示不全。这里按 node_ids 一次查完，避免逐节点 N+1。
        """
        if not node_ids:
            return {}
        result = await self.session.execute(
            select(AssetTagLink.asset_node_id, Tag.name)
            .join(Tag, Tag.id == AssetTagLink.tag_id)
            .where(AssetTagLink.asset_node_id.in_(node_ids))
        )
        grouped: Dict[str, List[str]] = {}
        for node_id, name in result.all():
            grouped.setdefault(str(node_id), []).append(str(name))
        return grouped

    # -------------------------------------------------------------------------
    # 统计
    # -------------------------------------------------------------------------

    async def count_by_type(self) -> Dict[str, int]:
        """按类型统计资产数"""
        result = await self.session.execute(
            select(AssetNode.asset_type, func.count(AssetNode.id))
            .group_by(AssetNode.asset_type)
        )
        return {
            (t.value if hasattr(t, "value") else str(t)): c
            for t, c in result.all()
        }
