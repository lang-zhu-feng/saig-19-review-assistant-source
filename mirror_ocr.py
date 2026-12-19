"""Local, horizontal text detection and recognition for an upright phone crop."""
from functools import lru_cache
import io
from pathlib import Path
import re

import numpy as np
import onnxruntime as ort
from PIL import Image

MODELS = Path(__file__).with_name("ocr_models")


@lru_cache(maxsize=1)
def models():
    options = ort.SessionOptions()
    options.intra_op_num_threads = 3
    options.inter_op_num_threads = 1
    options.enable_mem_pattern = False

    def load(kind):
        path = MODELS / f"ch_PP-OCRv4_{kind}_infer.onnx"
        return ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])

    detector, recognizer = load("det"), load("rec")
    alphabet = recognizer.get_modelmeta().custom_metadata_map["character"]
    return detector, recognizer, [""] + alphabet.splitlines() + [" "]


def intervals(mask):
    """Half-open runs of foreground pixels in a horizontal or vertical projection."""
    return np.flatnonzero(np.diff(np.r_[0, mask, 0])).reshape(-1, 2)


def boxes(image, detector):
    scale = min(1, 1280 / max(image.size))
    w, h = (max(32, round(n * scale / 32) * 32) for n in image.size)
    pixels = np.asarray(image.resize((w, h), Image.Resampling.BILINEAR), dtype=np.float32)
    pixels = pixels[:, :, ::-1] / 255
    pixels -= [.485, .456, .406]
    pixels /= [.229, .224, .225]
    probability = detector.run(None, {"x": pixels.transpose(2, 0, 1)[None]})[0][0, 0]
    mask = probability > .4
    # Screens have horizontal lines. Split them vertically first, then separate
    # columns (e.g. a rating at left and the date at right) on each line.
    for y, bottom in intervals(mask.sum(axis=1) > 2):
        if bottom - y < 4:
            continue
        for x, right in intervals(mask[y:bottom].any(axis=0)):
            area = mask[y:bottom, x:right]
            if right - x < 5 or probability[y:bottom, x:right][area].mean() < .65:
                continue
            indices = np.flatnonzero(area.any(axis=1)) + y
            top, end = indices[0], indices[-1] + 1
            if end - top < 4:
                continue
            # The detector predicts the inner area of the glyphs.
            margin = round((end - top) * .88)
            yield (int(max(0, x - margin) * image.width / w),
                   int(max(0, top - margin) * image.height / h),
                   int(min(w, right + margin) * image.width / w),
                   int(min(h, end + margin) * image.height / h))


def spaced_han(strip, text, centers):
    """Restore one space only at an ink-free gap between two CTC glyphs."""
    pitch = np.median(np.diff(centers))
    if not .55 * strip.height <= pitch <= 1.25 * strip.height:
        return text
    white = np.asarray(strip.convert("L")).min(axis=0) > 175
    breaks = set()
    for x, end in intervals(white):
        if not .40 * pitch <= end - x <= 1.15 * pitch:
            continue
        mid = (x + end) / 2
        i = np.searchsorted(centers, mid)
        if 0 < i < len(text) and abs((centers[i-1] + centers[i]) / 2 - mid) < .20 * pitch:
            breaks.add(i)
    return "".join((" " if i in breaks else "") + c for i, c in enumerate(text))


def trim_tear(strip):
    """Remove an isolated edge of a blue tear that can be read as punctuation."""
    w, h = strip.size
    if w < 2*h:
        return strip
    edge = max(2, round(h*.45))
    for left in (0, w-edge):
        band = np.asarray(strip.crop((left, 0, left+edge, h)), dtype=np.int16)
        r, g, b = band.transpose(2, 0, 1)
        blue = (b-r > 18) & (g > r) & (b > 145)
        if blue[h//2:].mean() <= .015 or blue[:h//3].mean() >= .025:
            continue
        blank = np.flatnonzero(band.min(axis=(0, 2)) > 175)
        if len(blank):
            cut = left + int(blank[len(blank)//2])
            return strip.crop((0, 0, cut, h) if left else (cut, 0, w, h))
    return strip


def decode(strip, recognizer, alphabet):
    strip = trim_tear(strip)
    width = min(2048, max(16, round(48 * strip.width / strip.height)))
    pixels = np.asarray(strip.resize((width, 48), Image.Resampling.BILINEAR), dtype=np.float32)
    pixels = pixels[:, :, ::-1] / 127.5 - 1
    scores = recognizer.run(None, {"x": pixels.transpose(2, 0, 1)[None]})[0][0]
    # CTC blank is index 0. Keep repeated characters separated by blanks.
    ids = scores.argmax(axis=1)
    keep = (ids != 0) & (ids != np.r_[-1, ids[:-1]])
    if not keep.any() or scores.max(axis=1)[keep].mean() < .65:
        return ""
    keep &= ids != len(alphabet) - 1  # OCR whitespace alone is unreliable.
    text = "".join(alphabet[i] for i in ids[keep]).strip()
    if re.fullmatch(r"[\u4e00-\u9fff]{4,}", text) and len(text) == keep.sum():
        centers = (np.flatnonzero(keep) + .5) * strip.width / len(ids)
        return spaced_han(strip, text, centers)
    return text


def faces(strip):
    """Find yellow icons visually, without converting any real digits in the text."""
    h = strip.height
    if strip.width < 3 * h:
        return
    r, g, b = np.asarray(strip, dtype=np.int16).transpose(2, 0, 1)
    yellow = (r - b > 110) & (g - b > 70) & (r > 177) & (g > 135)
    blue = (b - r > 18) & (g > r)
    for x, end in intervals(yellow.mean(axis=0) > .2):
        size = end - x
        if not .58 * h <= size <= 1.55 * h or yellow[:, x:end].mean() < .36:
            continue
        # Only use the specific symbol when tears appear on both lower cheeks.
        side = max(2, round(size * .23))
        left, right = max(0, x - side), min(strip.width, end + side)
        tears = all(blue[h//2:, a:b].mean() > .04 for a,b in
                    ((left, x + side), (end - side, right)))
        yield int(x), int(end), "😂" if tears else "〔表情〕"


def read_strip(strip, recognizer, alphabet):
    symbols = list(faces(strip))
    if not symbols or len(symbols) > 20:
        return decode(strip, recognizer, alphabet)
    parts = []
    offset = 0
    for left, right, symbol in symbols + [(strip.width, strip.width, "")]:
        if left - offset >= strip.height * .45:
            part = strip.crop((offset, 0, left, strip.height))
            # The margin next to an emoji can contain just the blue cheek.
            # Don't let the recognizer turn blank or colored slivers into text.
            if part.width >= .85 * strip.height or np.asarray(part).max(axis=2).min() < 155:
                parts.append(decode(part, recognizer, alphabet))
        parts.append(symbol)
        offset = right
    return "".join(parts)


def between_faces(image, previous, current):
    """At small scales the detector may skip a run of icons between text boxes."""
    h = previous["h"]
    left, right = previous["end"], current["x"]
    if not .5 * h < right - left < 9 * h:
        return ""
    if abs(previous["y"] + h/2 - current["y"] - current["h"]/2) > .3 * h:
        return ""
    if not (re.search(r"[\u4e00-\u9fff😂]$", previous["text"]) and
            re.match(r"[\u4e00-\u9fff😂]", current["text"])):
        return ""
    start = max(0, left - 2*h)
    band = image.crop((start, previous["top"], min(image.width, right + 2*h), previous["bottom"]))
    return "".join(s for x, end, s in faces(band)
                   if left <= start + (x + end)/2 < right and s == "😂")


def read(data):
    with Image.open(io.BytesIO(data), formats=["PNG"]) as png:
        image = png.convert("RGB")
    detector, recognizer, alphabet = models()
    items = []
    for i, (x, y, end, bottom) in enumerate(boxes(image, detector)):
        if i >= 240:
            raise ValueError("too many text regions")
        text = read_strip(image.crop((x, y, end, bottom)), recognizer, alphabet)
        if text:
            item = dict(text=text, x=x, y=y, h=bottom-y, end=end, top=y, bottom=bottom)
            if items:
                items[-1]["text"] += between_faces(image, items[-1], item)
            items.append(item)
    return items
