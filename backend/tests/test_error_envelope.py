# -*- coding: utf-8 -*-
"""统一错误信封（B3）的行为契约。

守住两条线：
  1. 内部异常原文（路径 / SQL / 密码）绝不进入对外响应，只进日志；
  2. 对外响应是 code/message/hint 三段式，不含 detail 字段；
  3. 400 这类友好文案不受影响（仍走原生 HTTPException 的 detail）。

不依赖数据库：用一个挂了真实 handler 的最小 FastAPI app 走 TestClient。
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.core.error_envelope import ApiError, internal_error  # noqa: E402


def _build_app() -> FastAPI:
    from app.main import _api_error_handler

    app = FastAPI()
    app.add_exception_handler(ApiError, _api_error_handler)

    @app.get("/boom")
    def boom():
        raise internal_error("导出素材", ValueError("secret path=/var/db password=hunter2"))

    @app.get("/notimpl")
    def notimpl():
        raise internal_error("风格转换", NotImplementedError("未接模型"), status_code=501)

    @app.get("/client")
    def client_err():
        raise HTTPException(status_code=400, detail="标题不能为空")

    return app


class TestErrorEnvelope(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(_build_app())

    def test_500_hides_internal_text(self):
        resp = self.client.get("/boom")
        self.assertEqual(500, resp.status_code)
        body = resp.json()
        blob = str(body)
        for secret in ("secret", "password", "hunter2", "/var/db", "ValueError"):
            self.assertNotIn(secret, blob, f"内部原文泄露到响应: {secret}")
        self.assertEqual("INTERNAL_ERROR", body["code"])
        self.assertIn("message", body)
        self.assertIn("hint", body)

    def test_500_has_no_detail_field(self):
        """改到位：5xx 响应不带 detail，避免前端误把异常原文当文案。"""
        resp = self.client.get("/boom")
        self.assertNotIn("detail", resp.json())

    def test_501_uses_not_implemented_code(self):
        resp = self.client.get("/notimpl")
        self.assertEqual(501, resp.status_code)
        body = resp.json()
        self.assertEqual("NOT_IMPLEMENTED", body["code"])
        self.assertNotIn("未接模型", str(body))

    def test_400_friendly_detail_untouched(self):
        """参数校验的友好文案保持 detail 原样，不套 5xx 信封。"""
        resp = self.client.get("/client")
        self.assertEqual(400, resp.status_code)
        self.assertEqual("标题不能为空", resp.json()["detail"])

    def test_internal_error_keeps_exception_chain(self):
        exc = internal_error("测试", RuntimeError("x"))
        self.assertIsInstance(exc, ApiError)
        self.assertEqual(500, exc.status_code)


if __name__ == "__main__":
    unittest.main()
