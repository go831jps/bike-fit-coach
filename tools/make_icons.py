#!/usr/bin/env python3
"""바이크 핏 코치 앱 아이콘 생성 (PWA manifest / apple-touch-icon용)."""
import math
from PIL import Image, ImageDraw

S = 1024
BG = (11, 13, 18, 255)
LIME = (184, 255, 61, 255)
CYAN = (58, 217, 255, 255)
STEEL = (120, 140, 165, 255)

# 기준 좌표 (1024 기준, 안전영역 안)
WHEEL_R = 138
REAR = (300, 640)
FRONT = (724, 640)
BB = (462, 640)
SEAT_TOP = (420, 428)
HEAD_TOP = (664, 428)


def draw_icon(maskable: bool) -> Image.Image:
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # 배경
    d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.22), fill=BG)

    scale = 0.82 if maskable else 1.0
    cx0 = S / 2

    def P(p):
        return (cx0 + (p[0] - cx0) * scale, cx0 + (p[1] - cx0) * scale)

    lw = int(44 * scale)

    def line(a, b, color=LIME, w=None):
        d.line([P(a), P(b)], fill=color, width=(w if w else lw))

    # 바퀴
    for c in (REAR, FRONT):
        cc = P(c)
        r = WHEEL_R * scale
        d.ellipse([cc[0] - r, cc[1] - r, cc[0] + r, cc[1] + r],
                  outline=LIME, width=int(42 * scale))

    # 크랭크
    cc = P(BB)
    r = 46 * scale
    d.ellipse([cc[0] - r, cc[1] - r, cc[0] + r, cc[1] + r], outline=CYAN, width=int(18 * scale))

    # 프레임 (다이아몬드)
    line(BB, REAR)                       # 체인스테이
    line(BB, SEAT_TOP)                   # 시트튜브
    line(BB, HEAD_TOP)                   # 다운튜브
    line(SEAT_TOP, HEAD_TOP)             # 탑튜브
    line(REAR, SEAT_TOP, STEEL, int(38 * scale))   # 시트스테이
    line(HEAD_TOP, FRONT, STEEL, int(38 * scale))  # 포크

    # 안장
    line(SEAT_TOP, (394, 416), LIME, int(54 * scale))
    # 핸들바
    line(HEAD_TOP, (700, 358), LIME, int(38 * scale))
    line((700, 358), (756, 366), LIME, int(38 * scale))

    # 각도 측정 표시 (안장-탑튜브-시트튜브 사이 호)
    v = P(SEAT_TOP)
    a1 = math.atan2(P(HEAD_TOP)[1] - v[1], P(HEAD_TOP)[0] - v[0])
    a2 = math.atan2(P(BB)[1] - v[1], P(BB)[0] - v[0])
    rr = 132 * scale
    box = [v[0] - rr, v[1] - rr, v[0] + rr, v[1] + rr]
    start = math.degrees(min(a1, a2))
    end = math.degrees(max(a1, a2))
    d.arc(box, start=start, end=end, fill=CYAN, width=int(14 * scale))

    # 강조 점 (엉덩이 / 무릎 지점)
    for pt, rad in ((SEAT_TOP, 20), (BB, 0)):
        if rad == 0:
            continue
        pp = P(pt)
        rr2 = rad * scale
        d.ellipse([pp[0] - rr2, pp[1] - rr2, pp[0] + rr2, pp[1] + rr2], fill=CYAN)

    return img


def opaque(img: Image.Image) -> Image.Image:
    bg = Image.new("RGBA", img.size, (7, 8, 12, 255))
    bg.alpha_composite(img)
    return bg.convert("RGB")


base = draw_icon(maskable=False)
mask = draw_icon(maskable=True)

base.resize((512, 512), Image.LANCZOS).save("icon-512.png")
base.resize((192, 192), Image.LANCZOS).save("icon-192.png")
mask.resize((512, 512), Image.LANCZOS).save("icon-512-maskable.png")
opaque(base).resize((180, 180), Image.LANCZOS).save("icon-180.png")
base.resize((32, 32), Image.LANCZOS).save("favicon-32.png")
print("아이콘 생성 완료")
