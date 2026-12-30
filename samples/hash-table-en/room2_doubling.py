"""Manim scene behind static/samples/hash-table-en/room2_doubling.mp4

Render: uv run --with manim manim --fps 30 samples/hash-table-en/room2_doubling.py GraspConceptScene
"""
from manim import *
import numpy as np
import math

config.pixel_width = 1280
config.pixel_height = 560
config.frame_rate = 30
config.frame_width = 14.2
config.frame_height = 6.2125

IVORY_W = "#ECE9E2"
SLATE = "#8E8B83"
AMBER = "#E0A43E"
CYAN_C = "#63B3ED"
EMERALD = "#4ADE80"
CRIMSON = "#F87171"
BG = "#08090B"


class GraspConceptScene(Scene):
    def construct(self):
        self.camera.background_color = BG

        def txt(s, size=22, color=IVORY_W):
            return Text(s, font="Monospace", font_size=size, color=color)

        y0 = -0.1

        def slot(i, level=0):
            return np.array([-6.0 + 0.8 * i, y0 + 0.8 * level, 0])

        def cell(i):
            sq = Square(0.76, stroke_color=SLATE, stroke_width=2).move_to(slot(i))
            idx = txt(str(i), 16, SLATE).move_to(slot(i) + DOWN * 0.62)
            return VGroup(sq, idx)

        def key(h, color=IVORY_W):
            c = Circle(0.29, stroke_color=color, stroke_width=3,
                       fill_color=BG, fill_opacity=1)
            return VGroup(c, txt(str(h), 19, color).move_to(c))

        # Phase 1: a full table of 8 buckets
        hashes = [8, 1, 10, 3, 12, 21, 6, 15]
        old_cells = VGroup(*[cell(i) for i in range(8)])
        keys = VGroup(*[key(h).move_to(slot(i)) for i, h in enumerate(hashes)])
        shift = RIGHT * 3.2
        old_cells.shift(shift)
        keys.shift(shift)
        title = txt("m = 8   ·   index = h mod m", 26).move_to(UP * 2.75)

        self.play(FadeIn(old_cells), FadeIn(title),
                  LaggedStart(*[GrowFromCenter(k) for k in keys], lag_ratio=0.08),
                  run_time=0.7)

        extra = key(26, CRIMSON).move_to(slot(2, 1) + shift)
        warn = txt("9th key → load > 1", 22, CRIMSON).move_to(DOWN * 1.45)
        self.play(FadeIn(extra, shift=DOWN * 0.5), FadeIn(warn), run_time=0.5)

        # Phase 2: double and rehash
        new_cells = VGroup(*[cell(i) for i in range(8, 16)])
        title2 = txt("m = 16   ·   each key: stay at i, or jump to i + 8", 26).move_to(title)
        self.play(
            old_cells.animate.shift(-shift),
            keys.animate.shift(-shift),
            extra.animate.shift(-shift),
            LaggedStart(*[GrowFromEdge(c, LEFT) for c in new_cells], lag_ratio=0.07),
            Transform(title, title2),
            FadeOut(warn),
            run_time=0.6,
        )

        moves = []
        for i, h in enumerate(hashes):
            j = h % 16
            color = AMBER if j != i else CYAN_C
            target = key(h, color).move_to(slot(j))
            moves.append(Transform(keys[i], target,
                                   path_arc=-PI / 2 if j != i else 0))
        moves.append(Transform(extra, key(26, AMBER).move_to(slot(10, 1)),
                               path_arc=-PI / 2))
        self.play(LaggedStart(*moves, lag_ratio=0.07), run_time=1.4)
        self.wait(0.3)

        # Phase 3: why the total stays small
        table = VGroup(old_cells, new_cells, keys, extra)
        title3 = txt("Doubling: all the past costs less than the present", 26).move_to(title)
        self.play(table.animate.scale(0.52).move_to(UP * 1.65),
                  Transform(title, title3), run_time=0.6)

        left = -6.4
        M = 5.0

        def bar(w, y, color, x):
            r = Rectangle(width=w, height=0.3, fill_color=color, fill_opacity=0.9,
                          stroke_color=BG, stroke_width=2)
            return r.move_to([x + w / 2, y, 0])

        latest = bar(M, 0.05, AMBER, left)
        latest_lbl = txt("latest rebuild: M moves", 20, AMBER)
        latest_lbl.next_to(latest, UP, buff=0.14).align_to(latest, LEFT)
        widths = [M / 2 ** k for k in range(1, 6)]
        pieces = VGroup(*[bar(w, -0.45 - 0.34 * k, CYAN_C, left)
                          for k, w in enumerate(widths)])
        self.play(GrowFromEdge(latest, LEFT), FadeIn(latest_lbl),
                  LaggedStart(*[GrowFromEdge(p, LEFT) for p in pieces], lag_ratio=0.12),
                  run_time=0.8)

        packed = []
        x = left
        for p, w in zip(pieces, widths):
            packed.append(p.animate.move_to([x + w / 2, -0.55, 0]))
            x += w
        limit = DashedLine([left + M, 0.3, 0], [left + M, -0.85, 0],
                           color=IVORY_W, stroke_width=2)
        past_lbl = txt("M/2 + M/4 + M/8 + … < M", 20, CYAN_C)
        past_lbl.move_to([left, -1.15, 0], aligned_edge=LEFT)
        self.play(*packed, Create(limit), FadeIn(past_lbl), run_time=0.8)

        total = txt("total < 2M < 2n  →  amortized O(1)", 23, EMERALD)
        total.move_to([left, -2.2, 0], aligned_edge=LEFT)

        # Cumulative moves against number of keys
        def pt(n, c):
            return np.array([0.9 + 5.0 * n / 64, -2.55 + 3.0 * c / 160, 0])

        axes = VGroup(
            Line(pt(0, 0), pt(66, 0), color=SLATE, stroke_width=2),
            Line(pt(0, 0), pt(0, 165), color=SLATE, stroke_width=2),
        )
        x_lbl = txt("keys n", 18, SLATE).move_to(pt(32, 0) + DOWN * 0.28)
        y_lbl = txt("moves", 18, SLATE).rotate(PI / 2).move_to(pt(0, 80) + LEFT * 0.28)

        def stairs(sizes, n_end, color):
            points = [pt(0, 0)]
            cost = 0
            for m in sizes:
                if m >= n_end:
                    break
                points.append(pt(m, cost))
                cost += m
                points.append(pt(m, cost))
            points.append(pt(n_end, cost))
            curve = VMobject(stroke_color=color, stroke_width=4)
            curve.set_points_as_corners(points)
            return curve

        double = stairs([4, 8, 16, 32], 64, EMERALD)
        fixed = stairs([4 * k for k in range(1, 10)], 36, CRIMSON)
        bound = DashedLine(pt(0, 0), pt(64, 128), color=SLATE, stroke_width=2)
        bound_lbl = txt("2n", 19, SLATE).next_to(pt(64, 128), RIGHT, buff=0.12)
        fixed_lbl = txt("+4 each time: ~n²", 19, CRIMSON).next_to(pt(36, 144), RIGHT, buff=0.18)
        double_lbl = txt("doubling", 19, EMERALD).next_to(pt(56, 60), DOWN, buff=0.14)

        self.play(FadeIn(axes, x_lbl, y_lbl), Create(bound), FadeIn(bound_lbl),
                  run_time=0.4)
        self.play(Create(double), Create(fixed), run_time=1.1, rate_func=linear)
        self.play(FadeIn(fixed_lbl), FadeIn(double_lbl),
                  FadeIn(total, shift=UP * 0.2), run_time=0.4)
        self.wait(0.9)