# -*- coding: utf-8 -*-
"""B3 防复发网：5xx 不允许把异常原文塞进 detail。

2026-12-13 复查发现 B3 首轮漏了 14 处（novels/users/writing_styles）。
这些点会把文件路径 / SQL / 上游报文直接返回给用户，且不留日志。
本测试静态扫描 API 层，任何 ``status_code=500/502/503`` + ``detail=str(e|exc)``
都会失败；501 豁免——那是 NotImplementedError 的「功能未开放」友好文案。

只做静态扫描，不启动 app、不连库，避免把回归网绑在环境上。
"""
import re
import unittest
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
API_ROOT = BACKEND_ROOT / "app" / "api"
DETAIL_PATTERN = re.compile(r"detail\s*=\s*str\((e|exc)\)")
STATUS_PATTERN = re.compile(r"status_code\s*=\s*(\d{3})")
LEAK_CODES = {"500", "502", "503"}


def _scan() -> list[str]:
    offenders: list[str] = []
    for path in sorted(API_ROOT.rglob("*.py")):
        lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
        for index, line in enumerate(lines):
            if not DETAIL_PATTERN.search(line):
                continue
            context = "\n".join(lines[max(0, index - 4): index + 1])
            codes = STATUS_PATTERN.findall(context)
            code = codes[-1] if codes else ""
            if code in LEAK_CODES:
                offenders.append(f"{path.relative_to(BACKEND_ROOT)}:{index + 1} [{code}]")
    return offenders


class TestNoInternalDetailLeak(unittest.TestCase):
    def test_5xx_never_returns_exception_text(self):
        offenders = _scan()
        self.assertEqual(
            [],
            offenders,
            "以下 5xx 仍把异常原文写进 detail，请改用 core.error_envelope.internal_error：\n"
            + "\n".join(offenders),
        )

    def test_scanner_catches_a_known_bad_line(self):
        """防止扫描器本身失效（正则/路径写错时这条会先红）。"""
        sample = 'raise HTTPException(status_code=500, detail=str(exc))'
        self.assertTrue(DETAIL_PATTERN.search(sample))
        self.assertEqual(["500"], STATUS_PATTERN.findall(sample))


if __name__ == "__main__":
    unittest.main()
