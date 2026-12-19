"""Synthetic mirror fixtures. No customer data, network or database access."""
import struct
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from quickread import mirror_candidates, mirror_result, recognize


def row(text,top,x=10,end=250,h=20):
    return dict(text=text,x=x,end=end,top=top,bottom=top+h,y=top,h=h)


class MirrorCards(unittest.TestCase):
    def test_blurred_labels_keep_only_legible_scores(self):
        items=[row("美团外卖鼓助真实、有帮助的评价",0),
               row("商晶5星包装4星2025.01.01",40),
               row("汤很好喝",80),row("好评商晶：套餐有用",110),
               row("商品5星包装6是2025.01.02",150),row("很不错",190),
               row("心有用",220)]
        result=mirror_result(items,470,260,"PP-OCR")
        self.assertEqual(result["lines"],["汤很好喝","很不错"])
        self.assertEqual(result["metadata"],[dict(day="2025-01-01",packaging_stars=4),
                                             dict(day="2025-01-02",stars=5)])

    def test_visible_word_gap_is_not_added_between_all_characters(self):
        try:
            import mirror_ocr as reader
        except ImportError:
            self.skipTest("Optional mirror OCR libraries are not installed")
        from PIL import Image,ImageDraw
        strip=Image.new("RGB",(100,20),"white")
        draw=ImageDraw.Draw(strip)
        for x in (10,30,60,80):draw.rectangle((x-8,2,x+8,17),fill="#222222")
        self.assertEqual(reader.spaced_han(strip,"分量很足",[10,30,60,80]),"分量 很足")

    def test_icon_gap_excludes_faces_already_read_in_neighboring_boxes(self):
        try:
            import mirror_ocr as reader
        except ImportError:
            self.skipTest("Optional mirror OCR libraries are not installed")
        from PIL import Image, ImageDraw
        band=Image.new("RGB",(220,28),"white")
        draw=ImageDraw.Draw(band)
        for x in (55,85,115):
            draw.ellipse((x,3,x+19,24),fill="#ffce00")
            for a in (x-2,x+17):
                draw.rectangle((a,16,a+4,21),fill="#1199ff")
        first=row("😂😂",2,50,108,24)
        last=row("分量真足",3,143,214,22)
        self.assertEqual(reader.between_faces(band,first,last),"😂")
        self.assertEqual(reader.between_faces(band,first,dict(last,y=52)),"")
        self.assertEqual(reader.between_faces(band,first,dict(last,x=110)),"")

    def test_fields_follow_the_body_and_omit_empty_reviews(self):
        items=[
            row("点采不评价26商家",0),
            row("〔表情〕商品5星",40,75,152),row("包装4星",41,157,232),
            row("这家店的面条很好吃，特别喜欢",80,end=430),row("下次还会再来",113),
            row("好评商品：模拟餐品",157),
            row("商品1星包装2星2024.08.06",210),
            row("该用户没有填写内容",250),row("有用",291),
            row("G商品4星〔表情〕包装3星2024.09.15",350),
            row("饮料口味不错😂😂😂",390),row("有用",431),
            row("商品3星",480),row("包装5星",480,280,350),row("2024.10.16",480,365,455),
            row("餐具少了一副，菜品还不错",520,end=445),row("口味稍微偏咸",553),
            # Windows OCR can return the right column after the entire left column.
            row("2024.07.18",39,360,458)
        ]
        png=b"\x89PNG\r\n\x1a\n"+struct.pack(">I4sII",13,b"IHDR",470,625)+b"\0"
        with patch.dict("sys.modules",mirror_ocr=SimpleNamespace(read=lambda data:items)):
            result=recognize(png,mirror=True)
        self.assertEqual(result["lines"],["这家店的面条很好吃，特别喜欢下次还会再来",
            "饮料口味不错😂😂😂","餐具少了一副，菜品还不错口味稍微偏咸"])
        self.assertEqual(result["metadata"],[
            dict(stars=5,packaging_stars=4,day="2024-07-18"),
            dict(stars=4,packaging_stars=3,day="2024-09-15"),
            dict(stars=3,packaging_stars=5,day="2024-10-16")])
        self.assertEqual(result["cardLines"],[0,1,2])
        self.assertFalse(result["partial"])

    def test_missing_or_invalid_fields_are_not_guessed(self):
        items=[
            row("这份早餐的味道不错",10),row("有用",50),
            row("包装4星配送5星2024.02.31",100),row("味道很好",140),
            row("餐品3星口味5星2099年2月4日",200),row("一般般",240),
            row("2024/2/29",300,350,445),row("还不错",340),
            row("商家回复：谢谢您",380),row("商品4星包装3星2024.08.02",430),
            row("该用户未填写内容",468),row("有用",510),row("汤有点咸",570),
        ]
        result=mirror_result(items,470,650,"Windows")
        self.assertEqual(result["lines"],["这份早餐的味道不错","味道很好","一般般","还不错","汤有点咸"])
        self.assertEqual(result["metadata"],[{},{"packaging_stars":4},{"stars":3},{"day":"2024-02-29"},{}])
        self.assertEqual(result["cardLines"],[1,2,3])

    def test_bottom_crop_waits_for_a_complete_line(self):
        items=[row("商品3星包装4星2024.1.7",0),row("面条有点干",40),row("有用",85),
               row("1商品5星包装5星2024.1.8",130),
               row("面条里的香菜很新鲜，下次还想尝尝",170,end=455)]
        for tail,height in [([],209),([row("其他口味",205,h=14)],219)]:
            result=mirror_result(items+tail,470,height,"PP-OCR")
            self.assertTrue(result["partial"])
            self.assertEqual(result["lines"],["面条有点干"])
            self.assertEqual(result["metadata"],[dict(stars=3,packaging_stars=4,day="2024-01-07")])
            self.assertEqual(result["cardLines"],[0])
        result=mirror_result(items+[row("其他口味",205)],470,247,"PP-OCR")
        self.assertFalse(result["partial"])
        self.assertEqual(result["lines"][-1],"面条里的香菜很新鲜，下次还想尝尝其他口味")
        self.assertEqual(result["metadata"][-1],dict(stars=5,packaging_stars=5,day="2024-01-08"))
        self.assertEqual(result["cardLines"],[0,1])

    def test_visible_footer_marks_complete_wide_body(self):
        items=[row("商品4星",5),row("米饭软硬合适，配菜也很新鲜好吃",45,end=457),row("有用",82,h=15)]
        result=mirror_result(items,470,98,"Windows")
        self.assertFalse(result["partial"])
        self.assertEqual(result["lines"],[items[1]["text"]])
        self.assertEqual(result["metadata"],[{"stars":4}])

    def test_visible_spaces_cannot_reintroduce_private_or_merchant_text(self):
        items=[row("商品5星",0),row("真好吃 下次还来",40),
               row("商品4星",100),row("这家味道不错 商家回复：谢谢您",140),
               row("商品3星",200),row("面条不错 手 机 号 138 0000 0000",240)]
        result=mirror_result(items,470,300,"PP-OCR")
        self.assertEqual(result["lines"][:2],["真好吃 下次还来","这家味道不错"])
        self.assertNotIn("138",str(result))
        self.assertEqual(mirror_candidates(result["lines"],result["cardLines"]),result["lines"][:2])
        self.assertEqual(mirror_candidates(["味道不错 验 证 码 123 456"],[0]),[])
        self.assertEqual(mirror_result(items,470,300,"Windows")["lines"][0],"真好吃下次还来")


if __name__=="__main__":
    unittest.main()
