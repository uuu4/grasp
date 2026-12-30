"""Manim scene behind static/samples/transformers-en/room1_attention.mp4

Render: uv run --with manim manim --fps 30 samples/transformers-en/room1_attention.py GraspConceptScene
"""
from manim import *
import numpy as np
import math

config.pixel_width = 1280
config.pixel_height = 560
config.frame_rate = 30
config.frame_height = 6.2
config.frame_width = 6.2 * 1280 / 560

BG = "#08090B"
IVORY = "#ECE9E2"
SLATE = "#8E8B83"
AMBER = "#E0A43E"
CYAN = "#63B3ED"
EMERALD = "#4ADE80"
CRIMSON = "#F87171"


def label(content, color=IVORY, size=0.4):
    return Text(content, font="Monospace", font_size=48, color=color).scale(size)


class GraspConceptScene(Scene):
    def construct(self):
        self.camera.background_color = BG

        names = ["animal", "street", "tired"]
        colors = [CYAN, CRIMSON, EMERALD]
        # At angle 0 the query is (2, 0), so the scores are exactly 3, 1, 2
        keys = np.array([[1.5, 0.9], [0.5, -1.1], [1.0, 1.45]])

        theta = ValueTracker(0.0)
        gain = ValueTracker(1.0)

        def direction():
            a = theta.get_value()
            return np.array([math.cos(a), math.sin(a)])

        def weights():
            scores = gain.get_value() * (keys @ (2.0 * direction()))
            e = np.exp(scores - np.max(scores))
            return e / np.sum(e)

        title = label("Attention: a lookup that never fully commits", IVORY, 0.55)
        title.move_to([0, 2.7, 0])

        heads = VGroup(
            label("query meets keys  q·k", SLATE, 0.34).move_to([-4.5, 2.1, 0]),
            label("softmax weights", SLATE, 0.34).move_to([0, 2.1, 0]),
            label("output = Σ wᵢ vᵢ", SLATE, 0.34).move_to([4.5, 2.1, 0]),
        )

        # Left: key space
        origin = np.array([-4.6, -0.3, 0])

        def pt(v):
            return origin + np.array([v[0], v[1], 0])

        rings = VGroup(*[
            Circle(radius=r, color=SLATE, stroke_width=1, stroke_opacity=0.22).move_to(origin)
            for r in [0.6, 1.2, 1.8]
        ])

        key_arrows = VGroup(*[
            Arrow(origin, pt(k), buff=0, color=c, stroke_width=4,
                  max_tip_length_to_length_ratio=0.14)
            for k, c in zip(keys, colors)
        ])
        offsets = [RIGHT, LEFT, UP]
        key_labels = VGroup(*[
            label("k " + n, c, 0.3).next_to(pt(k), d, buff=0.1)
            for k, n, c, d in zip(keys, names, colors, offsets)
        ])

        def make_query():
            u = direction()
            length = 2.0 * (1 + 0.1 * (gain.get_value() - 1))
            arrow = Arrow(origin, pt(u * length), buff=0, color=AMBER,
                          stroke_width=7, max_tip_length_to_length_ratio=0.13)
            tag = label("q (it)", AMBER, 0.32).move_to(pt(u * (length + 0.45)))
            return VGroup(arrow, tag)

        def make_projections():
            u = direction()
            group = VGroup()
            for k, c in zip(keys, colors):
                foot = u * float(np.dot(k, u))
                group.add(Line(pt(k), pt(foot), color=c, stroke_width=2, stroke_opacity=0.55))
                group.add(Dot(pt(foot), radius=0.06, color=c))
            return group

        query = always_redraw(make_query)
        projections = always_redraw(make_projections)

        # Middle: weights
        def make_bars():
            w = weights()
            group = VGroup()
            for i, y in enumerate([0.95, 0.0, -0.95]):
                name = label(names[i], colors[i], 0.32)
                name.move_to([-1.15, y + 0.28, 0], aligned_edge=LEFT)
                track = Line([-1.15, y - 0.08, 0], [0.75, y - 0.08, 0],
                             color=SLATE, stroke_width=2, stroke_opacity=0.3)
                bar = Rectangle(width=max(1.9 * w[i], 0.02), height=0.22,
                                stroke_width=0, fill_color=colors[i], fill_opacity=0.95)
                bar.move_to([-1.15, y - 0.08, 0], aligned_edge=LEFT)
                num = label(f"{w[i]:.2f}", IVORY, 0.32).move_to([1.3, y - 0.08, 0])
                group.add(name, track, bar, num)
            return group

        bars = always_redraw(make_bars)

        # Right: value space
        verts = [np.array([4.5, 1.25, 0]), np.array([3.0, -1.35, 0]), np.array([6.0, -1.35, 0])]
        triangle = Polygon(*verts, color=SLATE, stroke_width=1.5, stroke_opacity=0.6,
                           fill_color=IVORY, fill_opacity=0.03)
        value_dots = VGroup(*[Dot(v, radius=0.11, color=c) for v, c in zip(verts, colors)])
        value_labels = VGroup(*[
            label("v " + n, c, 0.3).next_to(v, d, buff=0.18)
            for v, n, c, d in zip(verts, names, colors, [UP, DOWN, DOWN])
        ])

        def blend_point():
            w = weights()
            return w[0] * verts[0] + w[1] * verts[1] + w[2] * verts[2]

        def make_spokes():
            w = weights()
            p = blend_point()
            return VGroup(*[
                Line(v, p, color=c, stroke_width=1 + 11 * wi,
                     stroke_opacity=0.25 + 0.7 * wi)
                for v, c, wi in zip(verts, colors, w)
            ])

        spokes = always_redraw(make_spokes)
        blend = always_redraw(lambda: VGroup(
            Dot(blend_point(), radius=0.22, color=AMBER, fill_opacity=0.25),
            Dot(blend_point(), radius=0.11, color=IVORY),
        ))

        caption = label("'it' asks, and every key answers", IVORY, 0.38).move_to([0, -2.75, 0])

        def swap_caption(content, color):
            new = label(content, color, 0.38).move_to([0, -2.75, 0])
            return Transform(caption, new)

        self.play(
            FadeIn(title), FadeIn(heads), Create(rings), FadeIn(caption),
            *[GrowArrow(a) for a in key_arrows],
            FadeIn(key_labels),
            Create(triangle), FadeIn(value_dots), FadeIn(value_labels),
            run_time=0.9,
        )
        self.play(FadeIn(query), FadeIn(projections), FadeIn(bars),
                  FadeIn(spokes), FadeIn(blend), run_time=0.5)
        self.wait(0.6)

        trail = TracedPath(blend_point, stroke_color=AMBER, stroke_width=2.5,
                           stroke_opacity=0.6)
        self.add(trail, blend)

        self.play(theta.animate.set_value(75 * DEGREES),
                  swap_caption("turn the query and attention flows", AMBER),
                  run_time=0.9)
        self.play(theta.animate.set_value(-70 * DEGREES), run_time=1.3,
                  rate_func=smooth)
        self.play(theta.animate.set_value(0), run_time=0.7)

        self.play(gain.animate.set_value(4.0),
                  swap_caption("large d_k, big scores: softmax saturates", CRIMSON),
                  run_time=0.9)
        self.wait(0.6)
        self.play(gain.animate.set_value(1.0),
                  swap_caption("divide by √d_k: soft again, gradients flow", EMERALD),
                  run_time=0.9)
        self.wait(0.7)