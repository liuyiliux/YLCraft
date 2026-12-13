# -*- coding: utf-8 -*-
"""启动期 fail-fast（A4）的行为契约。

- 核心路由 import 失败 → 拒绝启动（抛 RuntimeError，说清哪个模块）
- 可选路由失败 → 只告警，不阻止启动
- STRICT_STARTUP=0 逃生口 → 全部降级回旧行为
"""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app.main as main_mod  # noqa: E402


class TestStartupFailFast(unittest.TestCase):
    def test_core_route_failure_raises(self):
        """核心路由坏掉必须拒绝带病启动。"""
        with patch.object(main_mod, "_STRICT_STARTUP", True):
            with self.assertRaises(RuntimeError) as ctx:
                main_mod._route_load_failed("llm", ImportError("no module x"))
        msg = str(ctx.exception)
        self.assertIn("llm", msg)
        self.assertIn("no module x", msg)

    def test_optional_route_failure_only_warns(self):
        """周边平台路由缺依赖不该拖垮整个服务。"""
        with patch.object(main_mod, "_STRICT_STARTUP", True):
            # 不应抛异常
            main_mod._route_load_failed("douyin", ImportError("playwright missing"))

    def test_escape_hatch_disables_failfast(self):
        """STRICT_STARTUP=0 时，核心路由也退回只告警。"""
        with patch.object(main_mod, "_STRICT_STARTUP", False):
            main_mod._route_load_failed("llm", ImportError("no module x"))

    def test_core_set_covers_infrastructure(self):
        """基础设施类路由必须在核心集里。"""
        for name in ("llm", "images", "canvas", "assets", "settings", "tasks", "auth"):
            self.assertIn(name, main_mod._CORE_ROUTES)


if __name__ == "__main__":
    unittest.main()
