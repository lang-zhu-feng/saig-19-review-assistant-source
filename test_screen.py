"""Local phone-screen fixtures. No live window, merchant data or model calls."""
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import unittest

from quickread import extract, recognize, review_strip, mirror_candidates


def line(text, y, height=20):
    return dict(text=text, x=16, y=y, top=y, bottom=y+height, h=height, end=16+len(text)*height)


class PhoneScreen(unittest.TestCase):
    def test_storefront_order_wrapping_and_boundaries(self):
        items=[
            line("有图/视频1 回头客12 当地人评价23",0),line("测试顾客白金会员买过5次",40),
            line("商品5星",70),line("小时候放学总会路过这里，没想到",122),
            line("这么多年还在开。",162),line("好评商品：模拟套餐",210),
            line("另一位食客",271),line("商品5星包装5星",307),
            line("该用户没有填写内容",354),line("有用",400),
            line("测试顾客",456),line("商品4星包装4星",490),
            line("这次买到的小杯饮料比以前贵了",535),line("附近同样的价钱能买一大杯",575),
            line("有用",630),line("最后一位顾客黄金会员",675),
        ]
        # Simulate punctuation-sized initial glyphs and a right column returned last.
        items[4].update(y=168,h=5)
        items.extend([dict(line("包装5星",69),x=183,end=263),dict(line("2026.10.12",68),x=310,end=450)])
        cards=[]
        results=extract(items,width=470,card_lines=cards)
        self.assertEqual(results,["小时候放学总会路过这里，没想到这么多年还在开。","这次买到的小杯饮料比以前贵了附近同样的价钱能买一大杯"])
        self.assertEqual(cards,[0,1])
        self.assertEqual(mirror_candidates(results,cards),results)

    def test_unlabelled_dates_and_wrapped_private_data(self):
        self.assertEqual(extract([line("今天这份面条很好吃",0),line("今天14:02",44)]),["今天这份面条很好吃"])
        rows=[line("商品4星",0),line("味道不错请联系我13800",48),line("000000谢谢",86)]
        selected=extract(rows,width=300)
        self.assertNotIn("13800",str(selected))
        self.assertNotIn("000000",str(selected))
        self.assertEqual(mirror_candidates(selected,[0]),[])

    def test_visible_review_above_first_rating_not_lost(self):
        rows=[line("点菜 评价12 商家",5),line("回头客12 当地人评价23",43),
              line("小时候经常过来，还是那个样子",93),line("有用",145),
              line("模拟食客",200),line("商品4星包装5星",242),line("真好啊",285),
              line("匿名用户",360),line("老地方了",412)]
        cards=[]
        lines=extract(rows,width=420,card_lines=cards)
        self.assertEqual(lines,["小时候经常过来，还是那个样子","真好啊","老地方了"])
        self.assertEqual(mirror_candidates(lines,cards),lines)

    def test_mirror_screening_only_selects_original_candidates(self):
        from unittest.mock import patch
        import scoring
        from fastapi import HTTPException
        lines=["小时候经常来这边过早","这家已经开了很多年","每天领券，下单优惠"]
        blocked=["消息通知中心","订单编号12345","商家回复：欢迎您","联系人手机号13800000000",
                 "金牌会员","用户昵称：测试","好评商品：套餐","该用户没有填写内容","链接https://example.test"]
        allowed=mirror_candidates(lines+blocked,range(len(lines+blocked)))
        self.assertEqual(allowed,lines)
        cfg={"model":"deepseek-flash","key":"dummy"}
        with patch("scoring.complete",return_value={"keep":[2,1]}) as complete:
            self.assertEqual(scoring.screen_reviews(cfg,allowed),lines[:2])
            self.assertEqual(complete.call_args.args[2],{"candidates":[{"id":i,"text":s} for i,s in enumerate(lines,1)]})
        for bad in [[True],[0],[4],[1,1],["伪造一句话"],None]:
            with patch("scoring.complete",return_value={"keep":bad}),self.assertRaises(HTTPException):
                scoring.screen_reviews(cfg,allowed)

    def test_mirror_filter_sees_new_text_only(self):
        from unittest.mock import patch, AsyncMock
        from types import SimpleNamespace
        from fastapi import HTTPException
        import asyncio,app
        req=SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"),app=app.app,
                            headers={"x-tao-mirror":"ai"},is_disconnected=AsyncMock(return_value=False))
        meta=[dict(day="2025-02-23",stars=5,packaging_stars=4),dict(day="2025-03-23",stars=4,packaging_stars=3)]
        local=dict(lines=["小时候每周会来一次","多年后回来还是原来那样"],cardLines=[0,1],reader="test",
                   metadata=meta,partial=True)
        with patch("app.recognize",return_value=local),patch("scoring.settings",return_value={"key":"dummy"}), \
                patch("scoring.screen_reviews",return_value=[local["lines"][1]]) as call:
            result=asyncio.run(app.read_mirror(req,b""))
            self.assertTrue(result["aiFiltered"])
            self.assertEqual(result["lines"],local["lines"][1:])
            self.assertEqual(result["metadata"],meta[1:])
            self.assertTrue(result["partial"])
            self.assertEqual(call.call_args.args[1],local["lines"])
            req.headers["x-seen-lines"]=",".join(result["hashes"])
            repeated=asyncio.run(app.read_mirror(req,b""))
            self.assertTrue(repeated["unchanged"] and repeated["partial"])
            self.assertEqual(repeated["metadata"],[])
            call.assert_called_once()
            req.headers["x-seen-lines"]=result["hashes"][0]
            self.assertEqual(asyncio.run(app.read_mirror(req,b""))["metadata"],meta[1:])
            self.assertEqual(call.call_args.args[1],local["lines"][1:])
            req.headers.clear()
            self.assertEqual(asyncio.run(app.read_mirror(req,b"")),local)
            req.headers["x-tao-mirror"]="ai"
            call.side_effect=HTTPException(502,"断网")
            self.assertEqual(asyncio.run(app.read_mirror(req,b"")),dict(local,fallback="断网"))
            req.app=object()
            with self.assertRaises(HTTPException):asyncio.run(app.read_mirror(req,b""))

    def test_cut_off_only_card_does_not_reach_cloud_or_seen_cache(self):
        from unittest.mock import patch, AsyncMock
        from types import SimpleNamespace
        import asyncio,app
        req=SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"),app=app.app,
                            headers={"x-tao-mirror":"ai"},is_disconnected=AsyncMock(return_value=False))
        local=dict(lines=[],metadata=[],cardLines=[],reader="test",partial=True)
        with patch("app.recognize",return_value=local),patch("scoring.settings",side_effect=AssertionError):
            response=asyncio.run(app.read_mirror(req,b""))
        self.assertTrue(response["partial"])
        for k in ("lines","metadata","hashes"):self.assertEqual(response[k],[])

    def test_full_screen_skips_unrelated_messages_before_screening_or_import(self):
        from unittest.mock import patch, AsyncMock
        from types import SimpleNamespace
        from quickread import mirror_result
        import asyncio,app
        req=SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"),app=app.app,
                            headers={"x-tao-mirror-area":"full"},is_disconnected=AsyncMock(return_value=False))
        body=line("味道不错，下次一起吃饭吧",110)
        for items in ([line("聊天记录",5),body],
                      [line("通知中心",5),line("商品4星",60),body]):
            result=mirror_result(items,470,300,"PP-OCR")
            with patch("app.recognize",return_value=result),patch("scoring.settings",side_effect=AssertionError):
                for mode in ("1","ai"):
                    req.headers["x-tao-mirror"]=mode
                    response=asyncio.run(app.read_mirror(req,b""))
                    self.assertTrue(response["blocked"])
                    self.assertEqual(response["lines"],[])
        # The storefront's search box must not merge with a real review.
        page=mirror_result([line("Q请输入商品名8",5),line("外卖评价",45),body],470,300,"PP-OCR")
        self.assertTrue(page["reviewPage"])
        self.assertFalse(page["overlay"])
        self.assertEqual(page["lines"],[body["text"]])

    def test_repeated_text_on_another_review_date_is_checked(self):
        from unittest.mock import patch, AsyncMock
        from types import SimpleNamespace
        import asyncio,app
        req=SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"),app=app.app,
                            headers={"x-tao-mirror":"ai"},is_disconnected=AsyncMock(return_value=False))
        local=dict(lines=["味道很不错"],metadata=[dict(day="2025-10-10")],cardLines=[0],reader="test")
        with patch("app.recognize",return_value=local),patch("scoring.settings",return_value={"key":"dummy"}), \
                patch("scoring.screen_reviews",return_value=local["lines"]) as screen:
            req.headers["x-seen-lines"]=asyncio.run(app.read_mirror(req,b""))["hashes"][0]
            self.assertTrue(asyncio.run(app.read_mirror(req,b""))["unchanged"])
            local["metadata"][0]["day"]="2025-10-11"
            self.assertEqual(asyncio.run(app.read_mirror(req,b""))["metadata"],local["metadata"])
            self.assertEqual(screen.call_count,2)

    def test_exclude_navigation_but_keep_review_with_filter_words(self):
        controls=[
            "外卖评价", "陶仙居鱼籽炸酱面", "全部 (86) 好评（70）中评 10 差评 6",
            "金部 好评 中评 差评", "待回复 已回复 最新排序", "匿名顾客 今天14：02",
            "回复 申诉 联系顾客", "已全部加载", "屏幕镜像 外卖", "外卖通知中心",
        ]
        reviews=["好评给骑手，差评给店家", "陶仙居鱼籽炸酱面真好吃", "漏送后一直没收到商家回复"]
        self.assertEqual(extract([line(t, i*60) for i,t in enumerate(controls+reviews)]), reviews)

    def test_reply_block_ends_at_label_or_next_card(self):
        for tag in ["商家回复", "商冢回复", "商户已回复", "店主回复：", "卖家回复", "商家解释"]:
            with self.subTest(tag=tag):
                rows=[line("面条好吃", 4), line(tag, 42, 17), line("下次会注意包装", 86),
                      line("每份面都会重新核对", 121), line("顾客评价：少送了餐具", 153),
                      line("商户回复：抱歉", 205), line("再来时给您补上", 237),
                      line("味道不错，就是太咸了", 316)]
                regions=[]
                self.assertEqual(extract(rows,regions), ["面条好吃", "少送了餐具", "味道不错，就是太咸了"])
                self.assertEqual(regions,[[rows[0]],[rows[4]],[rows[7]]])

    def test_clipped_reply_and_inline_reply(self):
        rows=[line("感谢您的好评", 20),line("下次来记得尝尝卤蛋", 48),
              line("匿名用户", 81), line("汤洒了商家回复：很抱歉", 110),
              line("我们会注意包装", 145),line("用户评价：包装很好", 180)]
        regions=[]
        self.assertEqual(extract(rows,regions), ["汤洒了", "包装很好"])
        # A mixed row cannot become a cloud vision input.
        self.assertIsNone(review_strip(None, "汤洒了", regions[0]))

    @unittest.skipUnless(shutil.which("node"), "Node.js is optional for browser filter tests")
    def test_automatic_filter(self):
        source=(Path(__file__).parent/"tao_ui"/"screen.js").read_text("utf-8")
        ignored=["商户回复：感谢您的好评", "店主回复：包装会注意", "屏幕镜像外卖", "外卖通知中心",
                 "陶仙居鱼籽炸酱面", "待回复 已回复 好评", "全 部 好评 中评 差评"]
        reviews=["好评给骑手，差评给店家", "餐具没给", "味道不错"]
        script=source+"\nconsole.log(JSON.stringify(screenshotLines("+json.dumps(ignored+reviews)+",true)));"
        result=subprocess.run(["node","-"], input=script.encode(), capture_output=True, check=True, timeout=8)
        self.assertEqual(json.loads(result.stdout), reviews)

    @unittest.skipUnless(os.getenv("TAO_TEST_WINDOWS_OCR")=="1", "Set TAO_TEST_WINDOWS_OCR=1 for Windows OCR")
    def test_windows_ocr_portrait(self):
        from PIL import Image, ImageDraw, ImageFont
        font=ImageFont.truetype(str(Path(os.environ["SystemRoot"])/"Fonts"/"msyh.ttc"), 23)
        frame=Image.new("RGB", (525,1129), "white")
        writer=ImageDraw.Draw(frame)
        rows=[("外卖评价",24),("陶仙居鱼籽炸酱面",55),("全部 好评 中评 差评",92),
              ("匿名顾客 今天 14:02",174),("面条很好吃，下次还会再来",205),
              ("商家回复：感谢您的好评",248),("下次我们会继续做好包装。",274),
              ("匿名用户 今天 13:40",328),("少送了一份面，电话也没接",358),
              ("商家回复",430),("非常抱歉您的餐具没送到。",462),("我们会仔细核对每份面。",490),
              ("匿名用户 今天 11:00",545),("味道不错，面有点咸",575),("回复 申诉 联系顾客",635)]
        for text,y in rows:
            writer.text((30,round(y*525/390)),text,fill="#202020",font=font)
        data=io.BytesIO()
        frame.resize((1050,2258), Image.Resampling.BICUBIC).save(data, "PNG")
        lines=recognize(data.getvalue())["lines"]
        self.assertEqual(len(lines),3,lines)
        for text,keyword in zip(lines,["好吃", "少送", "有点咸"]):
            self.assertIn(keyword, text)


if __name__=="__main__":
    unittest.main()
