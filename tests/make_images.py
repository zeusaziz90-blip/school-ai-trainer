# Generates synthetic drawings of two classroom objects for automated tests.
from pathlib import Path
import random
from PIL import Image, ImageDraw, ImageEnhance

OUT = Path(__file__).resolve().parent / "images"
OUT.mkdir(exist_ok=True)

def make(kind, split, i):
    seed = (1000 if split == "test" else 0) + i * 17 + (5 if kind == "chair" else 3)
    rng = random.Random(seed)
    base = rng.randint(215, 245)
    bg = (base, max(0, base - rng.randint(0, 12)), max(0, base - rng.randint(0, 15)))
    obj = Image.new("RGBA", (200, 200), (0, 0, 0, 0))
    d = ImageDraw.Draw(obj)

    if kind == "book":
        cover = rng.choice([(40, 95, 165), (165, 55, 65), (45, 125, 90), (115, 75, 155)])
        if i % 3 == 2:
            # Open book
            d.polygon([(12, 65), (55, 48), (100, 62), (145, 48), (188, 65),
                       (190, 148), (145, 137), (100, 153), (55, 137), (10, 148)],
                      fill=cover + (255,), outline=(45, 40, 35, 255))
            d.polygon([(22, 58), (58, 44), (100, 59), (100, 139), (58, 126), (20, 137)],
                      fill=(255, 252, 238, 255), outline=(90, 80, 65, 255))
            d.polygon([(100, 59), (142, 44), (178, 58), (180, 137), (142, 126), (100, 139)],
                      fill=(250, 246, 228, 255), outline=(90, 80, 65, 255))
            for y in range(72, 125, 11):
                d.line([(34, y), (88, y + 5)], fill=(135, 130, 120, 255), width=2)
                d.line([(112, y + 5), (166, y)], fill=(135, 130, 120, 255), width=2)
        else:
            # Closed book with visible pages and spine
            d.rounded_rectangle((43, 27, 161, 174), radius=8, fill=cover + (255,), outline=(50, 45, 40, 255), width=3)
            d.polygon([(53, 151), (151, 151), (154, 166), (55, 166)], fill=(255, 250, 230, 255))
            for y in (155, 160, 164):
                d.line((57, y, 150, y), fill=(180, 170, 150, 255), width=1)
            d.rectangle((43, 29, 59, 171), fill=tuple(max(0, c - 35) for c in cover) + (255,))
            d.rounded_rectangle((75, 57, 143, 94), radius=4, fill=(250, 239, 205, 255))
            d.line((85, 70, 133, 70), fill=cover + (255,), width=3)
            d.line((93, 81, 125, 81), fill=cover + (255,), width=2)
    else:
        wood = rng.choice([(139, 88, 48), (70, 105, 140), (160, 105, 55), (65, 115, 105)])
        dark = tuple(max(0, c - 40) for c in wood) + (255,)
        fill = wood + (255,)
        # Front-facing classroom chair
        d.polygon([(59, 122), (73, 122), (65, 190), (51, 190)], fill=dark)
        d.polygon([(128, 122), (142, 122), (151, 190), (137, 190)], fill=dark)
        d.rectangle((55, 18, 68, 132), fill=fill)
        d.rectangle((132, 18, 145, 132), fill=fill)
        d.rounded_rectangle((53, 20, 147, 76), radius=7, fill=fill, outline=dark, width=3)
        d.line((70, 49, 130, 49), fill=dark, width=3)
        d.polygon([(55, 105), (145, 105), (171, 132), (29, 132)], fill=fill, outline=dark)
        d.rectangle((29, 132, 171, 143), fill=dark)
        d.polygon([(34, 141), (48, 141), (43, 196), (29, 196)], fill=fill)
        d.polygon([(152, 141), (166, 141), (171, 196), (157, 196)], fill=fill)
        d.rectangle((43, 166, 158, 174), fill=fill)

    angle = rng.uniform(-14, 14) if kind == "book" else rng.uniform(-10, 10)
    obj = obj.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
    scale = rng.uniform(0.82, 1.12)
    obj = obj.resize((round(obj.width * scale), round(obj.height * scale)), Image.Resampling.LANCZOS)
    im = Image.new("RGB", (256, 256), bg)
    bd = ImageDraw.Draw(im)
    # Same indoor desk/wall backgrounds for both classes
    horizon = rng.randint(155, 185)
    bd.rectangle((0, horizon, 256, 256), fill=(base - 40, base - 48, base - 58))
    x = (256 - obj.width) // 2 + rng.randint(-10, 10)
    y = (256 - obj.height) // 2 + rng.randint(-8, 8)
    im.paste(obj, (x, y), obj)
    im = ImageEnhance.Brightness(im).enhance(rng.uniform(0.88, 1.08))
    im.save(OUT / f"{kind}_{split}_{i}.png")

if __name__ == "__main__":
    for kind in ("book", "chair"):
        for i in range(8):
            make(kind, "train", i)
        for i in range(100, 103):
            make(kind, "test", i)
