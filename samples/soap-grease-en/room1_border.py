"""Manim scene behind static/samples/soap-grease-en/room1_border.mp4

Render: uv run --with manim manim --fps 30 samples/soap-grease-en/room1_border.py GraspConceptScene
"""
from manim import *
import numpy as np
import math

config.pixel_width = 1280
config.pixel_height = 560
config.frame_rate = 30
config.frame_height = 6.22
config.frame_width = 14.22

BG = "#08090B"
IVORY = "#ECE9E2"
SLATE = "#8E8B83"
AMBER = "#E0A43E"
CYAN = "#63B3ED"
EMERALD = "#4ADE80"


def label(s, size=22, color=IVORY):
    return Text(s, font="Monospace", font_size=48, color=color).scale(size / 48)


class GraspConceptScene(Scene):
    def construct(self):
        self.camera.background_color = BG
        center = np.array([-2.9, -0.1, 0.0])
        final_r = 1.25
        radii = [final_r * 2 ** (-(3 - k) / 3) for k in range(4)]

        def pos(x, y):
            return center + np.array([x, y, 0.0])

        # Each level: pairs of drops that merge into the next level (volume conserved)
        levels = [
            [(pos(sx * 1.7 - 0.75, sy), pos(sx * 1.7 + 0.75, sy))
             for sx in (-1, 1) for sy in (-1.0, 1.0)],
            [(pos(sx * 1.7, -1.0), pos(sx * 1.7, 1.0)) for sx in (-1, 1)],
            [(pos(-1.7, 0), pos(1.7, 0))],
        ]

        merge = ValueTracker(0)
        intro = ValueTracker(0)
        clock = ValueTracker(0)
        clock.add_updater(lambda m, dt: m.increment_value(dt))
        self.add(clock)

        def stage():
            m = merge.get_value()
            k = min(int(m), 2)
            return k, min(m - k, 1.0)

        def pair_state(k, pair, p):
            a, b = pair
            mid = (a + b) / 2
            axis = (b - a) / np.linalg.norm(b - a)
            d0 = np.linalg.norm(b - a) / 2
            r = radii[k]
            if p < 0.5:
                d = interpolate(d0, r, rate_functions.ease_in_sine(p / 0.5))
                return mid, axis, d, r, 0.0
            q = smooth((p - 0.5) / 0.5)
            return mid, axis, r * (1 - q), r, q

        def oil_shape(points):
            shape = VMobject()
            shape.set_points_smoothly(points + [points[0]])
            shape.set_fill(AMBER, opacity=0.24 * intro.get_value())
            shape.set_stroke(AMBER, width=4, opacity=intro.get_value())
            return shape

        def circle_points(c, r):
            t = clock.get_value()
            pts = []
            for th in np.linspace(0, TAU, 40, endpoint=False):
                wob = 1 + 0.018 * math.sin(3 * th + 4 * t + c[0])
                pts.append(c + r * wob * np.array([math.cos(th), math.sin(th), 0]))
            return pts

        def make_oil():
            k, p = stage()
            group = VGroup()
            for pair in levels[k]:
                mid, axis, d, r, q = pair_state(k, pair, p)
                centers = [-d * axis, d * axis]
                if p < 0.5:
                    for c in centers:
                        group.add(oil_shape(circle_points(mid + c, r)))
                    continue
                big = r * 2 ** (1 / 3)
                base = math.atan2(axis[1], axis[0])
                pts = []
                for th in np.linspace(0, TAU, 72, endpoint=False):
                    u = np.array([math.cos(th + base), math.sin(th + base), 0])
                    reach = 0.0
                    for c in centers:
                        bb = np.dot(u, c)
                        disc = max(bb * bb - np.dot(c, c) + r * r, 0)
                        reach = max(reach, bb + math.sqrt(disc))
                    pts.append(mid + ((1 - q) * reach + q * big) * u)
                group.add(oil_shape(pts))
            return group

        def oil_disks():
            k, p = stage()
            disks = []
            for pair in levels[k]:
                mid, axis, d, r, q = pair_state(k, pair, p)
                disks.append((mid - d * axis, r))
                disks.append((mid + d * axis, r))
                if q > 0:
                    disks.append((mid, q * r * 2 ** (1 / 3)))
            return disks

        # Water: a jittering hexagonal network of hydrogen-bonded molecules
        rng = np.random.default_rng(4)
        spacing = 0.37
        home = []
        for j in range(14):
            y = -2.2 + j * spacing * 0.866
            for i in range(20):
                x = -3.55 + i * spacing + (j % 2) * spacing / 2
                home.append(center + np.array([x, y, 0]) + np.append(rng.uniform(-0.05, 0.05, 2), 0))
        home = np.array(home)
        phase = rng.uniform(0, TAU, len(home))
        bonds = [(i, j) for i in range(len(home)) for j in range(i + 1, len(home))
                 if np.linalg.norm(home[i] - home[j]) < spacing * 1.3]

        def water_state():
            t = clock.get_value()
            wig = np.stack([np.cos(3.1 * t + phase), np.sin(2.7 * t + 2 * phase), 0 * phase], axis=1)
            pts = home + 0.035 * wig
            seen = np.ones(len(pts))
            for c, r in oil_disks():
                dist = np.linalg.norm(pts - c, axis=1)
                seen = np.minimum(seen, np.clip((dist - r - 0.06) / 0.14, 0, 1))
            return pts, seen

        dots = VGroup(*[Dot(p, radius=0.038, color=CYAN) for p in home])

        def update_dots(group):
            pts, seen = water_state()
            for dot, p, s in zip(group, pts, seen):
                dot.move_to(p)
                dot.set_opacity(0.85 * s * intro.get_value())

        dots.add_updater(update_dots)

        def make_bonds():
            pts, seen = water_state()
            net = VMobject()
            for i, j in bonds:
                if seen[i] > 0.5 and seen[j] > 0.5:
                    net.start_new_path(pts[i])
                    net.add_line_to(pts[j])
            net.set_stroke(CYAN, width=1.3, opacity=0.32 * intro.get_value())
            return net

        network = always_redraw(make_bonds)
        oil = always_redraw(make_oil)

        title = label("Not repulsion: water just prefers water", 28).move_to([0, 2.66, 0])

        # Cohesion / adhesion comparison
        head = label("work to pull apart (mJ/m²)", 18, SLATE)
        head.move_to([1.5, 1.8, 0], aligned_edge=LEFT)
        rows = VGroup()
        bars = VGroup()
        values = VGroup()
        data = [("water|water", 144, CYAN), ("oil|oil", 54, AMBER), ("water|oil", 49, IVORY)]
        for n, (name, val, col) in enumerate(data):
            y = 1.28 - 0.48 * n
            rows.add(label(name, 18, col).move_to([1.5, y, 0], aligned_edge=LEFT))
            length = 2.4 * val / 144
            bar = Line([3.55, y, 0], [3.55 + length, y, 0], color=col, stroke_width=13)
            bars.add(bar)
            values.add(label(str(val), 18, col).next_to(bar, RIGHT, buff=0.18))

        def area():
            k, p = stage()
            q = smooth(max(p - 0.5, 0) / 0.5)
            return 2 ** (-(k + q) / 3)

        law = label("border cost  E = γA", 23).move_to([1.5, -0.6, 0], aligned_edge=LEFT)
        track = Line([1.5, -1.15, 0], [5.5, -1.15, 0], color=SLATE, stroke_width=14).set_opacity(0.2)
        meter = always_redraw(lambda: Line(
            [1.5, -1.15, 0], [1.5 + 4.0 * area(), -1.15, 0], color=AMBER, stroke_width=14))
        percent = always_redraw(lambda: label(f"{round(100 * area())}%", 20, AMBER).move_to(
            [5.7, -1.15, 0], aligned_edge=LEFT))

        def make_count():
            k, p = stage()
            n = [8, 4, 2, 1][k + (1 if p > 0.75 else 0)]
            word = "drop" if n == 1 else "drops"
            return label(f"{n} {word}, same oil", 18, SLATE).move_to([1.5, -1.7, 0], aligned_edge=LEFT)

        count = always_redraw(make_count)
        caption = label("less border → lower energy → drops merge", 22, SLATE).move_to([0, -2.72, 0])

        self.add(network, dots, oil)
        self.play(
            intro.animate.set_value(1),
            FadeIn(title, shift=DOWN * 0.15),
            FadeIn(head), FadeIn(rows),
            LaggedStart(*[Create(b) for b in bars], lag_ratio=0.25),
            run_time=0.9,
        )
        self.play(FadeIn(values), FadeIn(law), FadeIn(track), FadeIn(meter),
                  FadeIn(percent), FadeIn(count), FadeIn(caption), run_time=0.4)

        for k in range(3):
            self.play(merge.animate.set_value(k + 1), run_time=1.5, rate_func=linear)

        # The open door: a molecule that stands on the border
        surfactants = VGroup()
        for th in np.linspace(0, TAU, 14, endpoint=False):
            u = np.array([math.cos(th), math.sin(th), 0])
            v = np.array([-u[1], u[0], 0])
            tail = VMobject(color=EMERALD, stroke_width=3)
            tail.set_points_as_corners([
                center + u * (final_r + 0.14 - 0.12 * i) + v * (0.05 if i % 2 else -0.05)
                for i in range(6)
            ])
            headdot = Dot(center + u * (final_r + 0.17), radius=0.075, color=EMERALD)
            surfactants.add(VGroup(tail, headdot))

        question = label("What molecule could make the border cheap?", 22, EMERALD).move_to(caption)
        self.play(
            LaggedStart(*[FadeIn(s, scale=1.35) for s in surfactants], lag_ratio=0.05),
            FadeOut(caption, shift=UP * 0.1),
            FadeIn(question, shift=UP * 0.1),
            run_time=1.3,
        )
        self.wait(0.9)