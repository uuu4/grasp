"""Manim scene behind static/samples/galois-quintic-en/room1_symmetry.mp4

Render: uv run --with manim manim --fps 30 samples/galois-quintic-en/room1_symmetry.py GraspConceptScene
"""
from manim import *
import numpy as np
import math

config.pixel_width = 1280
config.pixel_height = 560
config.frame_rate = 30
config.frame_width = 14.2
config.frame_height = 14.2 * 560 / 1280


class GraspConceptScene(Scene):
    def construct(self):
        BG, IVORY, SLATE = "#08090B", "#ECE9E2", "#8E8B83"
        AMBER, CYAN, GREEN, RED = "#E0A43E", "#63B3ED", "#4ADE80", "#F87171"
        self.camera.background_color = BG

        def txt(s, size=22, color=IVORY):
            return Text(s, font="Monospace", font_size=size, color=color)

        title = txt("Which shuffles keep every rational relation true?", 26)
        title.move_to([0, 2.6, 0])

        # Two orbits: each pair of twin roots lives on its own ring
        centers = [np.array([-4.6, 0, 0]), np.array([-0.9, 0, 0])]
        thetas = [ValueTracker(0), ValueTracker(0)]
        colors = [CYAN, AMBER]
        names = [["+√2", "−√2"], ["+√3", "−√3"]]
        rings, dots, labels, trails = [], [], [], []

        def place(i, k, radius_x, radius_y):
            angle = thetas[i].get_value() + k * PI
            return centers[i] + np.array(
                [radius_x * math.cos(angle), radius_y * math.sin(angle), 0]
            )

        for i in range(2):
            ring = Ellipse(width=2.2, height=1.5, color=colors[i],
                           stroke_width=2, stroke_opacity=0.35).move_to(centers[i])
            rings.append(ring)
            for k in range(2):
                halo = Dot(radius=0.24, color=colors[i]).set_opacity(0.18)
                core = Dot(radius=0.11, color=colors[i])
                dot = VGroup(halo, core).move_to(place(i, k, 1.1, 0.75))
                dot.add_updater(lambda m, i=i, k=k: m.move_to(place(i, k, 1.1, 0.75)))
                lab = txt(names[i][k], 20).move_to(place(i, k, 1.58, 1.14))
                lab.add_updater(lambda m, i=i, k=k: m.move_to(place(i, k, 1.58, 1.14)))
                trail = TracedPath(core.get_center, stroke_color=colors[i],
                                   stroke_width=5, stroke_opacity=0.7,
                                   dissipating_time=0.35)
                dots.append(dot)
                labels.append(lab)
                trails.append(trail)

        legends = [
            txt("σ : +√2 ↔ −√2", 18, CYAN).move_to([-4.6, -1.35, 0]),
            txt("τ : +√3 ↔ −√3", 18, AMBER).move_to([-0.9, -1.35, 0]),
        ]

        # The group drawn as a square of moves
        pos = {
            "e": np.array([3.1, -0.85, 0]), "s": np.array([5.3, -0.85, 0]),
            "t": np.array([3.1, 0.85, 0]), "st": np.array([5.3, 0.85, 0]),
        }
        offsets = {"e": DL, "s": DR, "t": UL, "st": UR}
        glyphs = {"e": "e", "s": "σ", "t": "τ", "st": "στ"}
        nodes = {}
        for key in pos:
            node = Dot(pos[key], radius=0.12, color=IVORY)
            lab = txt(glyphs[key], 22, SLATE).next_to(node, offsets[key], buff=0.08)
            nodes[key] = VGroup(node, lab)

        def edge(a, b, color):
            return Line(pos[a], pos[b], color=color, stroke_width=4, buff=0.14)

        es, et = edge("e", "s", CYAN), edge("e", "t", AMBER)
        ts, ss = edge("t", "st", CYAN), edge("s", "st", AMBER)
        marker = Circle(radius=0.24, color=GREEN, stroke_width=4).move_to(pos["e"])

        status = txt("known: ℚ      4! = 24 shuffles", 22, SLATE).move_to([0, -2.05, 0])

        self.add(*trails)
        self.play(
            FadeIn(title),
            *[Create(r) for r in rings],
            *[FadeIn(m) for m in dots + labels + legends],
            FadeIn(status),
            run_time=0.8,
        )

        # An illegal shuffle: it would make a true statement false
        arc = ArcBetweenPoints(
            np.array([-3.5, 0.22, 0]), np.array([0.2, 0.22, 0]), angle=-PI / 2
        )
        bad = DashedVMobject(arc.set_stroke(RED, 4), num_dashes=28)
        lie = txt("√2 → √3 :  r² = 2 becomes 3 = 2  ✗", 20, RED).move_to([-2.75, 1.72, 0])
        self.play(Create(bad), FadeIn(lie, shift=UP * 0.15), run_time=0.6)
        self.wait(0.4)

        status4 = txt("known: ℚ      |G| = 4", 22).move_to(status)
        square = [es, et, ts, ss]
        self.play(
            FadeOut(bad), FadeOut(lie),
            FadeTransform(status, status4),
            *[Create(l) for l in square],
            *[FadeIn(n) for n in nodes.values()],
            FadeIn(marker),
            run_time=0.5,
        )

        # The legal moves, composed one after another
        def turn(i):
            return thetas[i].animate.set_value(thetas[i].get_value() + PI)

        self.play(turn(0), marker.animate.move_to(pos["s"]), run_time=0.65)
        self.play(turn(1), marker.animate.move_to(pos["st"]), run_time=0.65)
        self.play(turn(0), turn(1), marker.animate.move_to(pos["e"]), run_time=0.75)

        # Learn √2: the first pair can no longer be swapped
        status2 = txt("known: ℚ(√2)      |G| = 2", 22).move_to(status)
        pin1 = txt("√2 known → pinned", 18, GREEN).move_to(legends[0])
        mid = np.array([4.2 - pos["e"][0], 0, 0])
        self.play(
            FadeTransform(status4, status2),
            FadeTransform(legends[0], pin1),
            rings[0].animate.set_stroke(GREEN, opacity=0.15),
            *[d.animate.set_color(GREEN).set_opacity(0.8) for d in dots[:2]],
            FadeOut(nodes["s"]), FadeOut(nodes["st"]),
            FadeOut(es), FadeOut(ts), FadeOut(ss),
            nodes["e"].animate.shift(mid),
            nodes["t"].animate.shift(mid),
            et.animate.shift(mid),
            marker.animate.shift(mid),
            run_time=0.9,
        )

        self.play(turn(1), marker.animate.shift(UP * 1.7), run_time=0.65)

        # Learn √3: nothing is left to confuse
        status1 = txt("known: ℚ(√2, √3)      |G| = 1", 22, GREEN).move_to(status)
        pin2 = txt("√3 known → pinned", 18, GREEN).move_to(legends[1])
        center = np.array([4.2, 0, 0])
        last_node = Dot(center, radius=0.14, color=GREEN)
        last_lab = txt("e", 22, GREEN).next_to(last_node, DOWN, buff=0.25)
        self.play(
            FadeTransform(status2, status1),
            FadeTransform(legends[1], pin2),
            rings[1].animate.set_stroke(GREEN, opacity=0.15),
            *[d.animate.set_color(GREEN).set_opacity(0.8) for d in dots[2:]],
            FadeOut(et), FadeOut(nodes["t"]),
            ReplacementTransform(nodes["e"], VGroup(last_node, last_lab)),
            marker.animate.move_to(center),
            run_time=0.9,
        )

        closing = txt("Solving = destroying symmetry until no twins remain", 22, AMBER)
        closing.move_to([0, -2.65, 0])
        self.play(
            FadeIn(closing, shift=UP * 0.15),
            Flash(center, color=GREEN, flash_radius=0.55),
            run_time=0.6,
        )
        self.wait(0.6)