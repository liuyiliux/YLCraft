"""分镜拆分端点：解析与请求约束。

拆分本身要真调模型（花钱、结果不稳定），所以这里只钉两件能钉住的事：
1. 模型回答的各种脏写法都能解析出镜头，且脏字段被归一（时长/画幅/景别）；
2. 解析不出镜头时返回空列表 —— 调用方据此报错，不产出半套镜头卡。
"""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from app.api.v1.storyboard import (
    MAX_COUNT,
    StoryboardSplitRequest,
    parse_shots,
    split_storyboard,
)

fenced = """
```json
[
  {"title": "镜 1 · 开场", "content": "夜色下的长街，雨落地面积水", "duration": 3.5,
   "resolution": "9:16", "framing": "全景"},
  {"title": "镜 2 · 眼睛", "content": "特写：雨滴顺着睫毛滑下", "duration": 2,
   "resolution": "9:16", "framing": "特写"}
]
```
"""

chinese_keys = """
好的，按你的要求拆好了：
[{"标题":"镜 1","描述":"雨夜长街，霓虹倒影","时长":"约 4 秒","画幅":"16：9","景别":"大特写"}]
"""

wrapped_object = """
{"shots": [
  {"shot": "镜 1", "prompt": "街角的便利店", "time": "5s", "aspect": "1:1"},
  {"name": "镜 2", "text": "主角推门进店", "duration": 0}
]}
"""


def test_parses_fenced_json_and_normalizes_fields():
    shots = parse_shots(fenced)

    assert [s.index for s in shots] == [1, 2]
    assert shots[0].title == "镜 1 · 开场"
    assert shots[0].duration == 3.5
    assert shots[0].resolution == "9:16"
    assert shots[0].framing == "全景"
    assert shots[1].framing == "特写"


def test_parses_chinese_keys_and_loose_text():
    shots = parse_shots(chinese_keys)

    assert len(shots) == 1
    shot = shots[0]
    assert shot.content == "雨夜长街，霓虹倒影"
    assert shot.duration == 4.0
    # 全角冒号与空白都要归一，否则角标里会出现「16：9」
    assert shot.resolution == "16:9"
    # 「大特写」不能被「特写」抢走
    assert shot.framing == "大特写"


def test_parses_wrapped_object_and_drops_nonpositive_duration():
    shots = parse_shots(wrapped_object)

    assert [s.content for s in shots] == ["街角的便利店", "主角推门进店"]
    assert shots[0].duration == 5.0
    assert shots[0].resolution == "1:1"
    # duration=0 视为没给，不能渲染成「0s」角标
    assert shots[1].duration is None


def test_parses_objects_without_outer_brackets():
    """2026-12-09 实测：qwen 直接吐 {"title":...},{"title":...}，没有外层 []。"""

    raw = (
        '{"title":"镜 1 · 雨夜推门","content":"小林推门进来","duration":4.0,"resolution":"9:16","framing":"全景"},'
        '{"title":"镜 2 · 冷柜前","content":"他拿起一瓶牛奶","duration":4.0,"resolution":"9:16","framing":"中景"}'
    )
    shots = parse_shots(raw)

    assert [s.content for s in shots] == ["小林推门进来", "他拿起一瓶牛奶"]
    assert shots[1].framing == "中景"


def test_parses_trailing_prose_after_json():
    raw = '[{"title":"镜 1","content":"雨夜长街"}] 以上共 1 镜，需要我继续细化吗？'
    assert len(parse_shots(raw)) == 1


@pytest.mark.parametrize("raw", ["", "我觉得这个剧本还不错，但没法拆成分镜。", "[]", "[{\"content\": \"\"}]"])
def test_unparsable_returns_empty(raw):
    assert parse_shots(raw) == []


def test_request_rejects_out_of_range_count():
    with pytest.raises(ValueError):
        StoryboardSplitRequest(text="剧本", count=0)
    with pytest.raises(ValueError):
        StoryboardSplitRequest(text="剧本", count=MAX_COUNT + 1)
    # 空文本不在这里拦（pydantic 只管类型），由端点转成 400，见下一条
    assert StoryboardSplitRequest(text="  ").text == "  "


def test_empty_text_returns_400_without_calling_model():
    """空文本要在进模型前拦住：一次拆分是真实计费调用，不能白花钱。"""

    import asyncio

    with pytest.raises(HTTPException) as exc:
        asyncio.run(split_storyboard(StoryboardSplitRequest(text="   ")))

    assert exc.value.status_code == 400
