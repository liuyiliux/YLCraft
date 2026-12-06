FROM python:3.10-slim-bookworm

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple \
    PIP_DEFAULT_TIMEOUT=120

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
        libpq5 \
        libgomp1 \
        libgl1 \
        libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
# requirements.txt 含 GBK 编码注释，Linux 下按 UTF-8 读会解码失败；
# 注释对 pip 无意义，按字节过滤掉 # 开头的行再安装（不动源文件）。
RUN grep -v '^#' requirements.txt | grep -v '^$' > requirements-clean.txt \
    && pip install --no-cache-dir -r requirements-clean.txt

# requirements 只写了下限，容器会装到比本地 venv 更新的一代。
# SQLAlchemy 2.0.58 对 naive datetime 的写入做了严格校验，会让所有
# `datetime.utcnow()` + `timestamp without time zone` 的模型写入报
# "Datetime values must have timezone information"（画布保存 503 即此因）。
# 锁回本地已验证的组合，保证容器与本地行为一致。
RUN pip install --no-cache-dir \
        "sqlalchemy[asyncio]==2.0.49" \
        "sqlmodel==0.0.38"

# 必须与 app.services.asset_file_resolver.project_root() 的假设一致：
# <project_root>/backend/app/services/... → project_root=/app/backend 的父级。
# 若把 backend 内容直接放在 /app，相对存储路径会被解析到 /backend/... 并全部 404。
# 放在依赖安装之后，保留 apt/pip 层的构建缓存。
WORKDIR /app/backend
COPY . /app/backend/

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
