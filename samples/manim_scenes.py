"""Reproducible Manim Community scenes for Grasp's built-in Flow Matching & Diffusion sample lesson.

Render all three clips (matching Grasp's #08090B obsidian lab surface & Swiss monochrome palette):
  uv run --with manim manim -qm --fps 30 samples/manim_scenes.py Room1FlowDiffeomorphism Room2EulerBlowup Room3BrownianScaling
"""
from __future__ import annotations

import math
import random
from manim import (
    DOWN,
    LEFT,
    RIGHT,
    UL,
    UP,
    UR,
    Arrow,
    Axes,
    Create,
    DashedVMobject,
    Dot,
    Ellipse,
    FadeIn,
    FadeOut,
    LaggedStart,
    Line,
    MathTex,
    Scene,
    Text,
    TracedPath,
    Transform,
    VGroup,
    VMobject,
    ValueTracker,
    always_redraw,
    config,
    rate_functions,
)
import numpy as np

# Match Grasp's exact architectural dark lab ground and palette
BG_HEX = "#08090B"
GRID_HEX = "#262932"
INK_HEX = "#F4F3EF"
MUTE_HEX = "#8E8C86"
AMBER_HEX = "#E5A83B"
GREEN_HEX = "#3EC283"
RED_HEX = "#E25550"

# Wide editorial instrument aspect ratio (1280 x 560) so clips blend seamlessly inside the room column
config.background_color = BG_HEX
config.pixel_width = 1280
config.pixel_height = 560
config.frame_width = 14.0
config.frame_height = 14.0 * (560 / 1280)  # 6.125
config.frame_rate = 30


def _pill_label(txt: str, color: str = MUTE_HEX, size: int = 18) -> Text:
    return Text(txt, font="Menlo", font_size=size, color=color)


class Room1FlowDiffeomorphism(Scene):
    """Room 1: Smooth velocity field u_t(x) transports Gaussian noise to bimodal p_data with non-crossing trajectories."""

    def construct(self) -> None:
        # Subtle corner formula & title
        eq = MathTex(r"\frac{d}{dt} X_t = u_t(X_t)", color=INK_HEX, font_size=34)
        eq.to_corner(UL, buff=0.38)
        sub = _pill_label("UNIQUE ODE FLOW  ·  NO CROSSING", color=MUTE_HEX, size=15)
        sub.next_to(eq, RIGHT, buff=0.45).align_to(eq, DOWN).shift(UP * 0.08)

        # Left noise cloud p_init and right target bimodal data islands p_data
        lx, rx = -4.2, 4.1
        noise_ring = DashedVMobject(
            Ellipse(width=2.5, height=2.5, color=MUTE_HEX, stroke_width=1.4, stroke_opacity=0.45),
            num_dashes=26,
        ).move_to([lx, -0.25, 0])
        isl_top = DashedVMobject(
            Ellipse(width=2.1, height=1.15, color=GREEN_HEX, stroke_width=1.6, stroke_opacity=0.65),
            num_dashes=20,
        ).move_to([rx, 1.05, 0])
        isl_bot = DashedVMobject(
            Ellipse(width=2.1, height=1.15, color=GREEN_HEX, stroke_width=1.6, stroke_opacity=0.65),
            num_dashes=20,
        ).move_to([rx, -1.55, 0])

        lbl_init = MathTex(r"p_{\text{init}}", color=MUTE_HEX, font_size=28).next_to(noise_ring, DOWN, buff=0.16)
        lbl_data = MathTex(r"p_{\text{data}}", color=GREEN_HEX, font_size=28).next_to(isl_bot, DOWN, buff=0.14)

        # Smooth analytical velocity field arrows guiding left -> right into two islands
        arrows = VGroup()
        for gx in np.linspace(-3.0, 3.0, 8):
            for gy in np.linspace(-1.95, 1.55, 5):
                # Smoothly split toward upper (+1.05) or lower (-1.55) island based on y
                target_y = 1.05 if gy >= -0.2 else -1.55
                vx = 1.05
                vy = 0.42 * (target_y - gy) * math.exp(-0.08 * (gx - 0.5) ** 2)
                norm = math.hypot(vx, vy) or 1.0
                dx, dy = (vx / norm) * 0.42, (vy / norm) * 0.42
                arr = Arrow(
                    start=[gx - dx * 0.5, gy - dy * 0.5, 0],
                    end=[gx + dx * 0.5, gy + dy * 0.5, 0],
                    buff=0,
                    stroke_width=1.4,
                    max_tip_length_to_length_ratio=0.28,
                    color=GRID_HEX,
                )
                arrows.add(arr)

        # Deterministic particle trajectories (smooth cubic Bezier paths, strictly non-crossing)
        rng = random.Random(42)
        bg_specs = []
        for i in range(18):
            ang = (i / 18.0) * 2 * math.pi
            rad = 0.38 + 0.62 * ((i * 7) % 11) / 10.0
            sx = lx + rad * math.cos(ang) * 0.95
            sy = -0.25 + rad * math.sin(ang) * 0.95
            upper = sy >= -0.25
            tx = rx + rng.uniform(-0.72, 0.72)
            ty = (1.05 if upper else -1.55) + rng.uniform(-0.34, 0.34)
            bg_specs.append((sx, sy, tx, ty, upper))

        # Two hero seeds starting VERY close together, still strictly separated forever
        hero_specs = [
            (lx + 0.15, 0.18, rx - 0.12, 1.24, True, AMBER_HEX, r"x_0"),
            (lx + 0.12, -0.58, rx - 0.15, -1.32, False, GREEN_HEX, r"y_0"),
        ]

        def flow_pos(sx: float, sy: float, tx: float, ty: float, t: float) -> np.ndarray:
            # Smoothstep time warp for realistic ODE flow acceleration/deceleration
            e = t * t * (3 - 2 * t)
            x = sx + (tx - sx) * e
            bend = math.sin(math.pi * e) * (0.38 if ty > -0.2 else -0.38)
            y = sy + (ty - sy) * e + bend
            return np.array([x, y, 0.0])

        t_tracker = ValueTracker(0.0)

        bg_dots = VGroup()
        for sx, sy, tx, ty, _ in bg_specs:
            d = Dot(radius=0.055, color=INK_HEX, fill_opacity=0.42).move_to([sx, sy, 0])
            d.add_updater(lambda m, a=sx, b=sy, c=tx, e=ty: m.move_to(flow_pos(a, b, c, e, t_tracker.get_value())))
            bg_dots.add(d)

        hero_dots = VGroup()
        hero_traces = VGroup()
        hero_labels = VGroup()
        for sx, sy, tx, ty, _, col, sym in hero_specs:
            hd = Dot(radius=0.105, color=col).move_to([sx, sy, 0])
            hd.add_updater(lambda m, a=sx, b=sy, c=tx, e=ty: m.move_to(flow_pos(a, b, c, e, t_tracker.get_value())))
            tr = TracedPath(hd.get_center, stroke_color=col, stroke_width=2.8, stroke_opacity=0.92)
            lb = MathTex(sym, color=col, font_size=26).move_to([sx - 0.42, sy + 0.25, 0])
            hero_dots.add(hd)
            hero_traces.add(tr)
            hero_labels.add(lb)

        time_readout = always_redraw(
            lambda: _pill_label(f"t = {t_tracker.get_value():.2f}", color=AMBER_HEX, size=18).to_corner(UR, buff=0.40)
        )

        # Beat 1: Stage & vector field appear cleanly
        self.play(
            FadeIn(eq, shift=DOWN * 0.12),
            FadeIn(sub),
            Create(noise_ring),
            Create(isl_top),
            Create(isl_bot),
            FadeIn(lbl_init),
            FadeIn(lbl_data),
            LaggedStart(*[FadeIn(a) for a in arrows], lag_ratio=0.012),
            run_time=1.3,
        )
        self.add(hero_traces)
        self.play(FadeIn(bg_dots), FadeIn(hero_dots), FadeIn(hero_labels), FadeIn(time_readout), run_time=0.6)

        # Beat 2: Continuous ODE flow transport t = 0 -> 1
        self.play(t_tracker.animate.set_value(1.0), run_time=3.6, rate_func=rate_functions.ease_in_out_sine)

        # Beat 3: Highlight invertible diffeomorphism callout
        badge = MathTex(r"\psi_t(x_0) \neq \psi_t(y_0) \;\;\text{(invertible diffeomorphism)}", color=AMBER_HEX, font_size=26)
        badge.to_edge(DOWN, buff=0.22)
        self.play(FadeIn(badge, shift=UP * 0.12), run_time=0.7)
        self.wait(1.6)

        # Beat 4: Smooth rewind pulse (invertibility!) back to t = 0 for a seamless loop
        self.play(FadeOut(badge), t_tracker.animate.set_value(0.0), run_time=1.4, rate_func=rate_functions.ease_in_out_cubic)
        self.wait(0.3)


class Room2EulerBlowup(Scene):
    """Room 2: Exact decay e^{-2t} vs discrete Euler stepping X_{t+h} = (1 - 2h) X_t across 3 stability regimes."""

    def construct(self) -> None:
        title = MathTex(r"X_{t+h} = (1 - 2h)\,X_t", color=INK_HEX, font_size=34).to_corner(UL, buff=0.38)

        axes = Axes(
            x_range=[0, 3.0, 0.5],
            y_range=[-2.3, 2.3, 1.0],
            x_length=11.4,
            y_length=4.05,
            axis_config={"color": GRID_HEX, "stroke_width": 1.6, "include_tip": False},
        ).shift(DOWN * 0.42)

        zero_line = Line(axes.c2p(0, 0), axes.c2p(3.0, 0), color=MUTE_HEX, stroke_width=1.0, stroke_opacity=0.35)
        exact_curve = DashedVMobject(
            axes.plot(lambda t: math.exp(-2.0 * t), x_range=[0, 3.0], color=GREEN_HEX, stroke_width=2.2),
            num_dashes=34,
        )
        exact_lbl = MathTex(r"e^{-2t}\text{ (exact)}", color=GREEN_HEX, font_size=22).move_to(axes.c2p(2.48, 0.32))

        def build_euler_path(h: float, color: str) -> VGroup:
            mult = 1.0 - 2.0 * h
            pts = [(0.0, 1.0)]
            x, t = 1.0, 0.0
            for _ in range(28):
                if t + h > 3.02:
                    break
                x *= mult
                t += h
                pts.append((t, max(-2.25, min(2.25, x))))
                if abs(x) > 3.2:
                    break
            vg = VGroup()
            for (t0, x0), (t1, x1) in zip(pts, pts[1:]):
                vg.add(Line(axes.c2p(t0, x0), axes.c2p(t1, x1), color=color, stroke_width=2.8))
            for tt, xx in pts:
                vg.add(Dot(axes.c2p(tt, xx), radius=0.068, color=color))
            return vg

        self.play(FadeIn(title), Create(axes), FadeIn(zero_line), Create(exact_curve), FadeIn(exact_lbl), run_time=1.1)

        # Regime 1: Smooth (h = 0.25 -> mult = +0.50)
        tag1 = _pill_label("h = 0.25  ·  (1-2h) = +0.50  ·  SMOOTH", color=INK_HEX, size=17).to_corner(UR, buff=0.40)
        path1 = build_euler_path(0.25, INK_HEX)
        self.play(FadeIn(tag1), Create(path1), run_time=1.5)
        self.wait(0.8)

        # Regime 2: Overshoot / Oscillates (h = 0.80 -> mult = -0.60)
        tag2 = _pill_label("h = 0.80  ·  (1-2h) = -0.60  ·  OSCILLATES", color=AMBER_HEX, size=17).to_corner(UR, buff=0.40)
        path2 = build_euler_path(0.80, AMBER_HEX)
        self.play(FadeOut(tag1, shift=UP * 0.12), FadeIn(tag2, shift=DOWN * 0.12), FadeOut(path1), Create(path2), run_time=1.4)
        self.wait(0.9)

        # Regime 3: Explodes / Blows up (h = 1.20 -> mult = -1.40)
        tag3 = _pill_label("h = 1.20  ·  (1-2h) = -1.40  ·  BLOWS UP", color=RED_HEX, size=17).to_corner(UR, buff=0.40)
        path3 = build_euler_path(1.20, RED_HEX)
        warn = MathTex(r"|1 - 2h| > 1 \implies \text{diverges to }\infty", color=RED_HEX, font_size=26).move_to(axes.c2p(2.02, -1.65))
        self.play(FadeOut(tag2, shift=UP * 0.12), FadeIn(tag3, shift=DOWN * 0.12), FadeOut(path2), Create(path3), FadeIn(warn, shift=UP * 0.1), run_time=1.4)
        self.wait(1.6)
        self.play(FadeOut(path3), FadeOut(warn), FadeOut(tag3), run_time=0.5)


class Room3BrownianScaling(Scene):
    """Room 3: Why Brownian motion scales by sqrt(h) — h collapses, 1 explodes, sqrt(h) preserves Var(W_1) = 1."""

    def construct(self) -> None:
        eq = MathTex(r"W_{t+h} = W_t + \sqrt{h}\,\epsilon_t", color=INK_HEX, font_size=34).to_corner(UL, buff=0.38)

        axes = Axes(
            x_range=[0, 1.0, 0.25],
            y_range=[-3.4, 3.4, 1.0],
            x_length=11.4,
            y_length=4.05,
            axis_config={"color": GRID_HEX, "stroke_width": 1.6, "include_tip": False},
        ).shift(DOWN * 0.42)

        # +/- 1 standard deviation envelope for Var(W_1) = 1
        env_top = DashedVMobject(Line(axes.c2p(0, 1.0), axes.c2p(1.0, 1.0), color=GREEN_HEX, stroke_width=1.4, stroke_opacity=0.55), num_dashes=30)
        env_bot = DashedVMobject(Line(axes.c2p(0, -1.0), axes.c2p(1.0, -1.0), color=GREEN_HEX, stroke_width=1.4, stroke_opacity=0.55), num_dashes=30)
        env_lbl = MathTex(r"\pm 1\;\;(\mathrm{Var}=1)", color=GREEN_HEX, font_size=21).move_to(axes.c2p(0.89, 1.32))

        rng = random.Random(202612)
        z_bank = [rng.gauss(0.0, 1.0) for _ in range(300)]

        def walk_curve(n: int, scale: float, color: str, width: float) -> VMobject:
            acc = 0.0
            pts = [axes.c2p(0.0, 0.0)]
            for i in range(1, n + 1):
                acc += scale * z_bank[(i - 1) % len(z_bank)]
                y = max(-3.3, min(3.3, acc))
                pts.append(axes.c2p(i / n, y))
            vm = VMobject(color=color, stroke_width=width)
            vm.set_points_as_corners(pts)
            return vm

        leg = VGroup(
            _pill_label("√h  Var=1", color=GREEN_HEX, size=15),
            _pill_label("h  vanishes", color=MUTE_HEX, size=15),
            _pill_label("1  explodes", color=RED_HEX, size=15),
        ).arrange(RIGHT, buff=0.5).to_edge(DOWN, buff=0.18)

        self.play(FadeIn(eq), Create(axes), Create(env_top), Create(env_bot), FadeIn(env_lbl), FadeIn(leg), run_time=1.1)

        prev_group = None
        prev_tag = None
        for n, hold in ((16, 1.0), (64, 1.0), (220, 1.8)):
            h = 1.0 / n
            tag = _pill_label(f"n = {n} steps  ·  h = {h:.4f}", color=AMBER_HEX, size=17).to_corner(UR, buff=0.40)
            c_h = walk_curve(n, h, MUTE_HEX, 1.8)
            c_one = walk_curve(n, 1.0, RED_HEX, 1.6)
            c_sqrt = walk_curve(n, math.sqrt(h), GREEN_HEX, 2.6)
            grp = VGroup(c_one, c_h, c_sqrt)
            if prev_group is None:
                self.play(FadeIn(tag), Create(c_one), Create(c_h), Create(c_sqrt), run_time=1.4)
            else:
                self.play(FadeOut(prev_tag, shift=UP * 0.12), FadeIn(tag, shift=DOWN * 0.12), FadeOut(prev_group), Create(c_one), Create(c_h), Create(c_sqrt), run_time=1.35)
            prev_group = grp
            prev_tag = tag
            self.wait(hold)

        self.play(FadeOut(prev_group), FadeOut(prev_tag), run_time=0.45)
