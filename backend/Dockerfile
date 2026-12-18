FROM python:3.10-slim-bookworm

# pip 源可用 build-arg 覆盖（默认仍走清华镜像）；
# 镜像临时不可达时可 `docker compose build --build-arg PIP_INDEX_URL=https://pypi.org/simple backend`。
ARG PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_INDEX_URL=${PIP_INDEX_URL} \
    PIP_DEFAULT_TIMEOUT=120

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
        libpq5 \
        libgomp1 \
        libgl1 \
        libglib2.0-0 \
        fonts-wqy-zenhei \
        fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
# requirements.txt 含 GBK 编码注释，Linux 下按 UTF-8 读会解码失败；
# 注释对 pip 无意义，按字节过滤掉 # 开头的行再安装（不动源文件）。
RUN grep -v '^#' requirements.txt | grep -v '^$' > requirements-clean.txt \
    && pip install --no-cache-dir -r requirements-clean.txt

# Patchright（账号中心「浏览器」绑定 / 部分平台浏览器兜底）自带的 Chromium
# **不在 pip 包里**，必须单独下载；不装会在点「启动浏览器」时报：
#   Executable doesn't exist at /root/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome
# `--with-deps` 同时装 Chromium 需要的系统库（libnss3 / libatk / libgbm 等）。
RUN patchright install --with-deps chromium

# requirements 只写了下限，容器会装到比本地 venv 更新的一代。
# SQLAlchemy 2.0.58 对 naive datetime 的写入做了严格校验，会让所有
# `datetime.utcnow()` + `timestamp without time zone` 的模型写入报
# "Datetime values must have timezone information"（画布保存 503 即此因）。
# 锁回本地已验证的组合，保证容器与本地行为一致。
#
# fastapi 同理：>=0.109.0 会装到 0.162.x，其 include_router 产出
# `_IncludedRouter`（**没有 .path 属性**），而仓库里大量测试用
# `getattr(r, "path", "")` 判路由是否挂载 —— 升级后全变空串、16 个测试
# 集体误报「路由未挂载」（curl 实测路由正常）。锁回本地 0.136.1。
RUN pip install --no-cache-dir \
        "sqlalchemy[asyncio]==2.0.49" \
        "sqlmodel==0.0.38" \
        "fastapi==0.136.1"

# 文档元数据清理的**测试**依赖：生产代码只用 zipfile 解析 OOXML，不 import 这两个包；
# 但 tests/test_asset_provenance.py 要造 .xlsx/.pptx 样本。装在镜像里让测试能真跑，
# 而不是 importorskip 掉（否则这条链路等于没验证）。
RUN pip install --no-cache-dir openpyxl python-pptx

# 必须与 app.services.asset_file_resolver.project_root() 的假设一致：
# <project_root>/backend/app/services/... → project_root=/app/backend 的父级。
# 若把 backend 内容直接放在 /app，相对存储路径会被解析到 /backend/... 并全部 404。
# 放在依赖安装之后，保留 apt/pip 层的构建缓存。
WORKDIR /app/backend
COPY . /app/backend/

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
