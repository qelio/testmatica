"""Экспериментальный распознаватель строки «Ответ: 1234». Только синтетика, вне контура оценивания."""

import argparse
import base64
import random
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from number_scenes import SCENES, scene

TRAIN = ("Arial", "Arial Bold", "Verdana", "Tahoma", "Trebuchet MS", "Georgia", "Times New Roman", "Courier New")
TEST = ("Arial Unicode", "Verdana Bold", "Tahoma Bold", "Georgia Bold", "Trebuchet MS Bold")
NEG = ("Файл:", "Ввод:", "Цена:", "Пример:", "Номер:", "Ваш код:", "Вопрос:", "Ваш ответ:", "Мой ответ:", "", "№")
KEY = "Ответ:"


@lru_cache(maxsize=256)
def face(path, size):
    return ImageFont.truetype(str(path), size)


def render(fonts, names, rng, prefix, digits):
    size = rng.randint(16, 29)
    font = face(fonts / (rng.choice(names)+".ttf"), size)
    bg, ink = rng.randint(215, 255), rng.randint(0, 76)
    if rng.random() < .5:
        ink, bg = bg, ink
    im = Image.new("L", (410, 54), bg)
    d = ImageDraw.Draw(im)
    x = 132 + rng.randint(3, 10)
    d.text((132, 38), prefix, font=font, anchor="rs", fill=ink)
    d.text((x, 38), digits, font=font, anchor="ls", fill=ink)
    data = cv2.imencode(".jpg", np.asarray(im), [cv2.IMWRITE_JPEG_QUALITY, rng.randint(58, 95)])[1]
    return cv2.imdecode(data, 0), x


def components(im):
    light = cv2.blur(im, (41, 41))
    mask = np.where(light >= 128, cv2.subtract(light, im), cv2.subtract(im, light)) > 75
    mask = mask.astype("uint8")
    stats = cv2.connectedComponentsWithStats(mask)[2][1:]
    return mask, [(int(x), int(y), int(w), int(h)) for x, y, w, h, area in stats
                  if 9 <= h <= 26 and 2 <= w <= h and area >= 10]


def features(mask, box):
    x, y, w, h = box
    digit = mask[y:y+h, x:x+w]
    left = mask[max(0, y-2):y+h+2, max(0, x-7*h):x]
    def vector(a, size):
        return cv2.resize(a.astype("float32"), size, interpolation=cv2.INTER_AREA).flatten()
    return vector(digit, (10, 14)), vector(left, (56, 10)) if left.size else np.zeros(560, "f")


def learn(data, labels, classes, rng):
    # Два независимых перцептрона. Обучение мини-пакетами с оптимизатором Adam.
    x = np.asarray(data, "f")
    y = np.eye(classes, dtype="f")[labels]
    params = [rng.normal(0, .07, (x.shape[1], 48)).astype("f"), np.zeros(48, "f"),
              rng.normal(0, .15, (48, classes)).astype("f"), np.zeros(classes, "f")]
    m, v = [0]*4, [0]*4
    step = 0
    for _ in range(24):
        for idx in np.array_split(rng.permutation(len(x)), len(x)//128):
            step += 1
            u, b, w, c = params
            hidden = np.maximum(0, x[idx] @ u + b)
            err = softmax(hidden @ w + c) - y[idx]
            grad = (err @ w.T) * (hidden > 0)
            for i, g in enumerate((x[idx].T @ grad, grad.sum(0), hidden.T @ err, err.sum(0))):
                m[i] = .9*m[i] + .1*g
                v[i] = .999*v[i] + .001*g*g
                params[i] -= .003*m[i]/(1-.9**step)/(np.sqrt(v[i]/(1-.999**step))+1e-7)
    return params


def softmax(z):
    exp = np.exp(z-z.max(axis=-1, keepdims=True))
    return exp/exp.sum(axis=-1, keepdims=True)


def train(fonts):
    rng = random.Random(111)
    np_rng = np.random.default_rng(42)
    chars, values, contexts, targets = [], [], [], []
    for _ in range(20000):
        label = rng.choice((KEY, rng.choice(NEG)))
        value = rng.randrange(10)
        im, start = render(fonts, TRAIN, rng, label, str(value))
        mask, boxes = components(im)
        boxes = [b for b in boxes if b[0] >= start]
        if len(boxes) != 1:
            continue
        digit, context = features(mask, boxes[0])
        chars.append(digit)
        values.append(value)
        contexts.append(context)
        targets.append(int(label == KEY))
    print("Обучающих пар", len(chars))
    return learn(chars, values, 10, np_rng) + learn(contexts, targets, 2, np_rng)


def predict(x, u, b, w, c):
    return softmax(np.maximum(0, x @ u+b) @ w+c)


def read(im, weights):
    mask, boxes = components(im)
    boxes.sort()
    if not boxes:
        return set()
    chars, contexts = map(np.array, zip(*(features(mask, b) for b in boxes)))
    digits = predict(chars, *weights[:4])
    labels = predict(contexts, *weights[4:])
    found = set()
    for i in np.flatnonzero(labels[:, 1] > .9995):
        x, y, w, h = boxes[i]
        end, text = x, ""
        for j in range(i, len(boxes)):
            a, b, width, height = boxes[j]
            if a-end > .6*h:
                break
            if abs(b-y) > 2 or abs(height-h) > 3:
                continue
            if digits[j].max() < .99:
                text = ""
                break
            text += str(digits[j].argmax())
            end = a+width
        # Не принимать фрагмент числа, если рядом остались непрочитанные штрихи.
        margin = max(3, round(.37*h))
        if x < margin or end+margin >= mask.shape[1]:
            continue
        band = mask[y:y+h]
        if band[:, x-margin:x].sum() > 2 or band[:, end:end+margin].sum() > 2:
            continue
        if 4 <= len(text) <= 12:
            found.add(text)
    return found


def evaluate(fonts, weights):
    for names in (TRAIN, *[(font,) for font in TEST]):
        rng = random.Random(5910)
        exact = wrong = false = 0
        for _ in range(500):
            value = "".join(rng.choices("0123456789", k=rng.randint(4, 9)))
            got = read(render(fonts, names, rng, KEY, value)[0], weights)
            exact += got == {value}
            wrong += bool(got and got != {value})
            false += bool(read(render(fonts, names, rng, rng.choice(NEG), value)[0], weights))
        print(names, "из 500 пар, точно", exact, "ошибочно", wrong, "ложных на контроле", false)
    for site, url, expected, split in SCENES:
        jpeg = scene(str(fonts/"Arial.ttf"), site, url, expected, split)
        got = read(cv2.imdecode(np.frombuffer(base64.b64decode(jpeg), np.uint8), 0), weights)
        print(site, "ожидалось", expected or "нет", "прочитано", sorted(got))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("weights", type=Path)
    parser.add_argument("--fonts", type=Path, default="/System/Library/Fonts/Supplemental")
    parser.add_argument("--train", action="store_true")
    args = parser.parse_args()
    cv2.setNumThreads(1)
    if args.train:
        np.savez_compressed(args.weights, *train(args.fonts))
    with np.load(args.weights, allow_pickle=False) as archive:
        evaluate(args.fonts, [archive[f"arr_{i}"] for i in range(8)])
