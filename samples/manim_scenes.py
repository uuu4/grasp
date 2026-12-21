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
    BraceBetweenPoints,
    Create,
    DashedVMobject,
    Dot,
    Ellipse,
    FadeIn,
    FadeOut,
    LaggedStart,
    Line,
    MathTex,
    Polygon,
    Rectangle,
    RoundedRectangle,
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
CYAN_HEX = "#4DB8FF"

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


class Crispr3DHelixCleavage(Scene):
    """Biology Room 1: 3D-perspective rotating DNA double helix, Cas9 self-defense skip, PAM clamp, R-loop unzip & DSB."""

    def construct(self) -> None:
        title = _pill_label("CRISPR-Cas9  ·  PAM LICENSING & R-LOOP CLEAVAGE", color=INK_HEX, size=17).to_corner(UL, buff=0.34)
        status_tr = ValueTracker(0.0)
        spin_tr = ValueTracker(0.0)
        cas_x = ValueTracker(-3.65)
        cas_y = ValueTracker(0.0)
        unzip_tr = ValueTracker(0.0)
        grna_zip = ValueTracker(0.0)
        blade_tr = ValueTracker(0.0)
        break_tr = ValueTracker(0.0)
        skip_flash = ValueTracker(0.0)

        y_center = -0.35
        helix_amp = 0.72
        helix_k = 1.18
        pam_x0, pam_x1 = 3.65, 4.55
        target_x0, target_x1 = 0.85, 3.55
        cut_x = 2.95

        def _bubble(x: float, u: float) -> float:
            if u <= 0.001:
                return 0.0
            if x < target_x0 - 0.55 or x > pam_x0 + 0.35:
                return 0.0
            mid = 0.5 * (target_x0 + pam_x0)
            half = 0.5 * (pam_x0 - target_x0) + 0.35
            d = abs(x - mid) / half
            if d >= 1.0:
                return 0.0
            return u * 0.92 * (0.5 * (1.0 + math.cos(math.pi * d)))

        def _shift_x(x: float, brk: float) -> float:
            if brk <= 0.001:
                return x
            return x - 0.28 * brk if x < cut_x else x + 0.38 * brk

        def build_helix() -> VGroup:
            spin = spin_tr.get_value()
            u = unzip_tr.get_value()
            gz = grna_zip.get_value()
            brk = break_tr.get_value()
            sk = skip_flash.get_value()

            g = VGroup()
            xs = np.linspace(-5.85, 5.85, 130)

            def strand_pt(x: float, phase_off: float) -> tuple[float, float, float]:
                ang = helix_k * x + spin + phase_off
                sx = _shift_x(x, brk)
                b = _bubble(x, u)
                if b > 0.01:
                    # Smoothly unwind helix inside R-loop bubble: top strand arches up, bottom drops down
                    raw_y = helix_amp * math.sin(ang) * (1.0 - min(1.0, b * 1.15))
                    dir_sign = 1.0 if phase_off == 0.0 else -1.0
                    sy = y_center + raw_y + dir_sign * (0.52 + 0.62 * b)
                    sz = math.cos(ang) * (1.0 - min(1.0, b * 1.1))
                else:
                    sy = y_center + helix_amp * math.sin(ang)
                    sz = math.cos(ang)
                return sx, sy, sz

            # Base-pair rungs (draw back-to-front by z depth)
            rung_xs = np.linspace(-5.6, 5.6, 36)
            for rx in rung_xs:
                if brk > 0.05 and abs(rx - cut_x) < 0.22:
                    continue
                x1, y1, z1 = strand_pt(rx, 0.0)
                x2, y2, z2 = strand_pt(rx, math.pi)
                b = _bubble(rx, u)
                is_pam = pam_x0 <= rx <= pam_x1
                is_self_att = -2.55 <= rx <= -1.95
                is_target = target_x0 <= rx <= target_x1
                depth_op = 0.32 + 0.52 * (0.5 + 0.5 * abs(math.sin(helix_k * rx + spin)))

                if is_pam:
                    col = GREEN_HEX
                    sw = 2.8
                    op = 0.92
                elif is_self_att and sk > 0.05:
                    col = AMBER_HEX
                    sw = 2.6
                    op = 0.9
                elif is_target:
                    col = AMBER_HEX if b < 0.25 else MUTE_HEX
                    sw = 2.0
                    op = depth_op * (1.0 - 0.88 * min(1.0, b * 1.3))
                else:
                    col = "#4E5566" if int((rx + 6) * 5) % 2 == 0 else "#62697A"
                    sw = 1.7
                    op = depth_op

                if op > 0.08:
                    g.add(Line([x1, y1, 0], [x2, y2, 0], color=col, stroke_width=sw, stroke_opacity=op))

            # Draw left and right segments of both 3D backbones (split cleanly at cut_x when broken)
            for phase_off, base_col in ((0.0, "#D8D6CE"), (math.pi, "#8D97AB")):
                for seg_mask in (xs < cut_x, xs >= cut_x) if brk > 0.02 else (np.ones_like(xs, dtype=bool),):
                    seg_xs = xs[seg_mask]
                    if len(seg_xs) < 2:
                        continue
                    pts = [strand_pt(float(x), phase_off) for x in seg_xs]
                    # Draw short depth-shaded subsegments for real 3D front/back illusion
                    for i in range(0, len(pts) - 1, 2):
                        j = min(len(pts) - 1, i + 2)
                        z_avg = 0.5 * (pts[i][2] + pts[j][2])
                        x_mid = 0.5 * (seg_xs[i] + seg_xs[j])
                        is_pam = pam_x0 <= x_mid <= pam_x1
                        is_self = -5.4 <= x_mid <= -2.7
                        col = GREEN_HEX if is_pam else (GREEN_HEX if is_self and phase_off == 0.0 else base_col)
                        sw = 2.2 + 1.8 * (0.5 + 0.5 * z_avg)
                        op = 0.36 + 0.62 * (0.5 + 0.5 * z_avg)
                        vm = VMobject(color=col, stroke_width=sw, stroke_opacity=op)
                        vm.set_points_as_corners([[p[0], p[1], 0.0] for p in pts[i : j + 1]])
                        g.add(vm)

            # Guide RNA ribbon zipping from PAM (right) -> target left inside the R-loop bubble!
            if gz > 0.02:
                zip_left = pam_x0 - 0.1 - gz * (pam_x0 - target_x0)
                g_xs = np.linspace(zip_left, pam_x0 - 0.12, max(4, int(24 * gz)))
                g_pts = []
                for gx in g_xs:
                    if brk > 0.05 and abs(gx - cut_x) < 0.18:
                        continue
                    sx, sy, _ = strand_pt(float(gx), math.pi)
                    g_pts.append([sx, sy + 0.28, 0.0])
                    # Bright cyan RNA-DNA hydrogen-bond ticks
                    if int((gx + 6) * 6) % 2 == 0:
                        g.add(Line([sx, sy + 0.04, 0], [sx, sy + 0.25, 0], color=CYAN_HEX, stroke_width=2.0, stroke_opacity=0.88))
                if len(g_pts) >= 2:
                    g_rib = VMobject(color=CYAN_HEX, stroke_width=3.6, stroke_opacity=0.95)
                    g_rib.set_points_as_corners(g_pts)
                    g.add(g_rib)

            # Crimson DSB fracture sparks when cut
            if brk > 0.08:
                lx_c = cut_x - 0.28 * brk
                rx_c = cut_x + 0.38 * brk
                for cx_end in (lx_c, rx_c):
                    g.add(Dot([cx_end, y_center + 0.72, 0], radius=0.075, color=RED_HEX))
                    g.add(Dot([cx_end, y_center - 0.72, 0], radius=0.075, color=RED_HEX))

            return g

        def build_cas9() -> VGroup:
            cx = cas_x.get_value()
            cy = cas_y.get_value() + y_center
            sk = skip_flash.get_value()
            u = unzip_tr.get_value()
            bl = blade_tr.get_value()

            rim = AMBER_HEX if sk > 0.15 else (RED_HEX if bl > 0.5 else (GREEN_HEX if u > 0.1 else CYAN_HEX))
            shell = RoundedRectangle(
                corner_radius=0.85,
                width=4.35,
                height=2.85 + 0.45 * u,
                stroke_color=rim,
                stroke_width=2.0,
                stroke_opacity=0.78,
                fill_color=rim,
                fill_opacity=0.08,
            ).move_to([cx, cy, 0])
            tag = _pill_label("Cas9 · gRNA", color=rim, size=14).next_to(shell, UP, buff=0.10)
            grp = VGroup(shell, tag)

            # Dual molecular scissor blades (HNH bottom, RuvC top)
            if bl > 0.02:
                off = 1.35 * (1.0 - bl) + 0.18
                ruvc = Polygon(
                    [cut_x - 0.18, y_center + off + 0.38, 0],
                    [cut_x + 0.18, y_center + off + 0.38, 0],
                    [cut_x, y_center + off, 0],
                    color=RED_HEX, fill_color=RED_HEX, fill_opacity=0.85, stroke_width=1.4,
                )
                hnh = Polygon(
                    [cut_x - 0.18, y_center - off - 0.38, 0],
                    [cut_x + 0.18, y_center - off - 0.38, 0],
                    [cut_x, y_center - off, 0],
                    color=RED_HEX, fill_color=RED_HEX, fill_opacity=0.85, stroke_width=1.4,
                )
                l_r = _pill_label("RuvC", color=RED_HEX, size=12).next_to(ruvc, RIGHT, buff=0.08)
                l_h = _pill_label("HNH", color=RED_HEX, size=12).next_to(hnh, RIGHT, buff=0.08)
                grp.add(ruvc, hnh, l_r, l_h)

            return grp

        helix_m = always_redraw(build_helix)
        cas9_m = always_redraw(build_cas9)

        # Static genomic landmark labels cleanly below the helix
        lbl_self = _pill_label("SELF ARCHIVE · ATT (NO PAM)", color=GREEN_HEX, size=13).move_to([-3.85, -2.25, 0])
        lbl_virus = _pill_label("VIRAL TARGET (20 nt)", color=AMBER_HEX, size=13).move_to([2.10, -2.25, 0])
        lbl_pam = _pill_label("AGG PAM", color=GREEN_HEX, size=13).move_to([4.15, -2.25, 0])

        status_texts = [
            ("1. PROBE SELF ARCHIVE  ·  NO NGG PAM -> SKIP", AMBER_HEX),
            ("2. CLAMP AGG PAM  ·  UNZIP 3D R-LOOP BUBBLE", GREEN_HEX),
            ("3. 20/20 gRNA LOCK  ·  ARM HNH + RuvC BLADES", CYAN_HEX),
            ("4. BLUNT DOUBLE-STRAND BREAK (SELF INTACT)", RED_HEX),
        ]

        def build_status() -> Text:
            idx = min(len(status_texts) - 1, max(0, int(round(status_tr.get_value()))))
            txt, col = status_texts[idx]
            return _pill_label(txt, color=col, size=14).to_corner(UR, buff=0.36)

        status_m = always_redraw(build_status)

        self.add(title, lbl_self, lbl_virus, lbl_pam, helix_m, cas9_m, status_m)

        # Phase 1: Probe bacterial Self locus -> bounce off (No PAM!)
        self.play(spin_tr.animate.set_value(1.2), skip_flash.animate.set_value(1.0), run_time=1.0, rate_func=rate_functions.smooth)
        self.play(
            spin_tr.animate.set_value(2.2),
            cas_y.animate.set_value(0.55),
            skip_flash.animate.set_value(0.0),
            run_time=0.8,
            rate_func=rate_functions.ease_out_cubic,
        )

        # Phase 2: Glide right to Viral target + clamp AGG PAM -> unzip 3D R-loop bubble
        status_tr.set_value(1.0)
        self.play(
            spin_tr.animate.set_value(3.6),
            cas_x.animate.set_value(2.55),
            cas_y.animate.set_value(0.0),
            run_time=1.25,
            rate_func=rate_functions.ease_in_out_cubic,
        )
        self.play(
            spin_tr.animate.set_value(4.5),
            unzip_tr.animate.set_value(1.0),
            run_time=1.15,
            rate_func=rate_functions.ease_out_cubic,
        )

        # Phase 3: Zip cyan 20-nt gRNA across target strand -> arm HNH & RuvC blades
        status_tr.set_value(2.0)
        self.play(
            spin_tr.animate.set_value(5.4),
            grna_zip.animate.set_value(1.0),
            run_time=1.35,
            rate_func=rate_functions.smooth,
        )

        # Phase 4: Dual scissor snap -> clean blunt DSB fracture!
        status_tr.set_value(3.0)
        self.play(
            blade_tr.animate.set_value(1.0),
            run_time=0.7,
            rate_func=rate_functions.ease_in_cubic,
        )
        self.play(
            break_tr.animate.set_value(1.0),
            spin_tr.animate.set_value(6.8),
            run_time=1.25,
            rate_func=rate_functions.ease_out_cubic,
        )
        self.wait(0.8)


class CrisprRepairNhejHdr(Scene):
    """Biology Room 3: Split 3D double-helix comparison of NHEJ frameshift knockout vs. HDR donor template repair."""

    def construct(self) -> None:
        title = _pill_label("CELLULAR DSB REPAIR  ·  NHEJ KNOCKOUT VS. HDR PRECISION", color=INK_HEX, size=16).to_corner(UL, buff=0.32)
        divider = DashedVMobject(Line([-6.4, -0.15, 0], [6.4, -0.15, 0], color=GRID_HEX, stroke_width=1.4), num_dashes=42)

        lbl_top = _pill_label("G1 CELL · NHEJ (FAST ERROR-PRONE)", color=RED_HEX, size=14).move_to([-3.75, 2.02, 0])
        lbl_bot = _pill_label("S/G2 CELL · HDR (DONOR BLUEPRINT)", color=GREEN_HEX, size=14).move_to([-3.75, -0.58, 0])

        prog = ValueTracker(0.0)  # 0 -> 1 repair animation
        spin = ValueTracker(0.0)

        def _helix_pair(yc: float, is_hdr: bool) -> VGroup:
            p = prog.get_value()
            sp = spin.get_value()
            g = VGroup()
            gap_half = max(0.04, 0.72 * (1.0 - min(1.0, p * 1.15)))
            xs_l = np.linspace(-5.6, -gap_half, 42)
            xs_r = np.linspace(gap_half, 5.6, 42)

            # Base-pair rungs
            for rx in np.concatenate([np.linspace(-5.3, -gap_half - 0.12, 13), np.linspace(gap_half + 0.12, 5.3, 13)]):
                # Under NHEJ after repair, right-side downstream codons shift into crimson frameshift!
                shifted = (not is_hdr) and rx > 0 and p > 0.65
                ang = 1.35 * rx + sp + (0.65 if shifted else 0.0)
                y1 = yc + 0.44 * math.sin(ang)
                y2 = yc - 0.44 * math.sin(ang)
                col = RED_HEX if shifted else (GREEN_HEX if (is_hdr and abs(rx) < 1.15 and p > 0.72) else "#586073")
                g.add(Line([rx, y1, 0], [rx, y2, 0], color=col, stroke_width=2.0, stroke_opacity=0.82))

            # Backbones
            for seg in (xs_l, xs_r):
                for ph, col0 in ((0.0, "#DCDAD2"), (math.pi, "#8B95AA")):
                    shifted_seg = (not is_hdr) and seg[0] > 0 and p > 0.65
                    pts = [[float(x), yc + 0.44 * math.sin(1.35 * x + sp + ph + (0.65 if shifted_seg else 0.0)), 0.0] for x in seg]
                    vm = VMobject(color=RED_HEX if shifted_seg else col0, stroke_width=2.8, stroke_opacity=0.88)
                    vm.set_points_as_corners(pts)
                    g.add(vm)

            if not is_hdr:
                # Jagged crimson +1bp indel wedge slamming into top gap
                wy = yc + 1.05 * (1.0 - min(1.0, p * 1.4))
                wedge = Polygon(
                    [-0.24, wy + 0.24, 0], [0.24, wy + 0.24, 0], [0.14, wy - 0.24, 0], [-0.14, wy - 0.24, 0],
                    color=RED_HEX, fill_color=RED_HEX, fill_opacity=0.35 + 0.45 * p, stroke_width=2.0,
                )
                wtxt = _pill_label("+1bp", color=INK_HEX, size=11).move_to(wedge.get_center())
                g.add(wedge, wtxt)
                if p > 0.75:
                    out_t = _pill_label("FRAMESHIFT -> GENE KNOCKOUT", color=RED_HEX, size=13).move_to([3.45, yc + 0.85, 0])
                    g.add(out_t)
            else:
                # Glowing emerald Donor DNA template rising seamlessly into bottom gap
                dy = yc - 1.15 * (1.0 - min(1.0, p * 1.2))
                donor = RoundedRectangle(
                    corner_radius=0.12, width=1.65, height=0.44,
                    stroke_color=GREEN_HEX, stroke_width=2.2, fill_color=GREEN_HEX, fill_opacity=0.22,
                ).move_to([0.0, dy, 0])
                dtxt = _pill_label("DONOR · FIX", color=GREEN_HEX, size=12).move_to(donor.get_center())
                g.add(donor, dtxt)
                if p < 0.85:
                    g.add(DashedVMobject(Line([-0.82, dy + 0.24, 0], [-0.82, yc - 0.35, 0], color=GREEN_HEX, stroke_width=1.3), num_dashes=5))
                    g.add(DashedVMobject(Line([0.82, dy + 0.24, 0], [0.82, yc - 0.35, 0], color=GREEN_HEX, stroke_width=1.3), num_dashes=5))
                if p > 0.75:
                    out_b = _pill_label("EXACT REPAIR · FRAME INTACT", color=GREEN_HEX, size=13).move_to([3.45, yc + 0.85, 0])
                    g.add(out_b)
            return g

        top_m = always_redraw(lambda: _helix_pair(1.12, False))
        bot_m = always_redraw(lambda: _helix_pair(-1.48, True))

        self.add(title, divider, lbl_top, lbl_bot, top_m, bot_m)
        self.play(spin.animate.set_value(1.2), run_time=1.0, rate_func=rate_functions.linear)
        self.play(prog.animate.set_value(1.0), spin.animate.set_value(5.0), run_time=4.4, rate_func=rate_functions.ease_in_out_cubic)
        self.play(spin.animate.set_value(6.8), run_time=1.6, rate_func=rate_functions.linear)


class QuantumTunnelingWave(Scene):
    """Physics Room 1: Exact continuous 1D Schrodinger scattering wave across a finite barrier (E < V0)."""

    def construct(self) -> None:
        title = MathTex(r"\psi(x) \text{ across } V_0 > E", color=INK_HEX, font_size=32).to_corner(UL, buff=0.30)
        sub = _pill_label("EXACT SCHRODINGER · E = 4 eV < V0 = 10 eV", color=MUTE_HEX, size=12)
        sub.next_to(title, DOWN, buff=0.08).align_to(title, LEFT)

        # Solve exact 4x4 continuous boundary system at x = -a and x = +a:
        # Left:  e^{ikx} + R e^{-ikx}
        # Mid:   A e^{-kappa x} + B e^{+kappa x}
        # Right: T e^{ikx}
        k = 2.65
        kappa = 0.62
        a = 1.05
        ekm = np.exp(-1j * k * a)
        ekp = np.exp(1j * k * a)
        e_kp = np.exp(kappa * a)
        e_km = np.exp(-kappa * a)
        M = np.array([
            [ekp, -e_kp, -e_km, 0.0],
            [-1j * k * ekp, kappa * e_kp, -kappa * e_km, 0.0],
            [0.0, e_km, e_kp, -ekp],
            [0.0, -kappa * e_km, kappa * e_kp, -1j * k * ekp],
        ], dtype=complex)
        rhs = np.array([-ekm, -1j * k * ekm, 0.0, 0.0], dtype=complex)
        R_c, A_c, B_c, T_c = np.linalg.solve(M, rhs)
        t_prob = float(abs(T_c) ** 2)

        def psi_complex(x: float) -> complex:
            if x < -a:
                return np.exp(1j * k * x) + R_c * np.exp(-1j * k * x)
            if x <= a:
                return A_c * np.exp(-kappa * x) + B_c * np.exp(kappa * x)
            return T_c * np.exp(1j * k * x)

        # Map physical x in [-5.8, +5.8] directly to Manim x, baseline y0 = -0.72
        y0 = -0.72
        amp_scale = 0.96

        # Potential barrier wall (x in [-a, +a]) — kept cleanly below header line
        wall = Rectangle(
            width=2 * a, height=3.10,
            stroke_color=RED_HEX, stroke_width=1.8, stroke_opacity=0.85,
            fill_color=RED_HEX, fill_opacity=0.11,
        ).move_to([0.0, y0 + 1.02, 0])
        wall_lbl = _pill_label("BARRIER V0 = 10 eV", color=RED_HEX, size=13).next_to(wall, UP, buff=0.10)
        decay_lbl = MathTex(r"e^{-\kappa x}", color=AMBER_HEX, font_size=26).move_to([0.0, y0 + 1.98, 0])

        # Axis & Energy E = 4 eV reference line
        axis_line = Line([-6.1, y0, 0], [6.1, y0, 0], color=GRID_HEX, stroke_width=1.5)
        e_line = DashedVMobject(Line([-6.1, y0 + 1.32, 0], [6.1, y0 + 1.32, 0], color=AMBER_HEX, stroke_width=1.2, stroke_opacity=0.45), num_dashes=44)
        e_tag = _pill_label("E = 4 eV", color=AMBER_HEX, size=13).move_to([-5.35, y0 + 1.54, 0])

        # Static |psi(x)| envelope curve + subtle amber probability fill
        xs = np.linspace(-5.95, 5.95, 280)
        psi_vals = np.array([psi_complex(float(x)) for x in xs])
        env_pts = [[float(x), y0 + amp_scale * float(abs(pv)), 0.0] for x, pv in zip(xs, psi_vals)]
        env_top = VMobject(color=AMBER_HEX, stroke_width=1.5, stroke_opacity=0.65)
        env_top.set_points_as_corners(env_pts)
        env_poly_pts = [[float(xs[0]), y0, 0.0]] + env_pts + [[float(xs[-1]), y0, 0.0]]
        env_fill = Polygon(*env_poly_pts, stroke_width=0, fill_color=AMBER_HEX, fill_opacity=0.09)

        # Wavelength comparison brackets proving SAME wavelength (SAME E) on left & right!
        lam = 2 * math.pi / k
        b_left = BraceBetweenPoints([-4.9, y0 - 1.45, 0], [-4.9 + lam, y0 - 1.45, 0], direction=DOWN, color=CYAN_HEX)
        b_left_t = _pill_label("λ  (E = 4 eV)", color=CYAN_HEX, size=13).next_to(b_left, DOWN, buff=0.08)
        b_right = BraceBetweenPoints([2.2, y0 - 1.45, 0], [2.2 + lam, y0 - 1.45, 0], direction=DOWN, color=GREEN_HEX)
        b_right_t = _pill_label(f"SAME λ · SAME E  (|T|²={int(round(t_prob * 100))}%)", color=GREEN_HEX, size=13).next_to(b_right, DOWN, buff=0.08)

        # Live propagating Re(psi(x) * exp(-i*phase))
        phase = ValueTracker(0.0)

        def build_wave() -> VGroup:
            ph = phase.get_value()
            rot = np.exp(-1j * ph)
            re_vals = np.real(psi_vals * rot)
            grp = VGroup()
            for mask, col, sw in (
                (xs <= -a + 0.03, CYAN_HEX, 2.8),
                ((xs >= -a - 0.03) & (xs <= a + 0.03), AMBER_HEX, 3.0),
                (xs >= a - 0.03, GREEN_HEX, 2.8),
            ):
                sx = xs[mask]
                sy = re_vals[mask]
                vm = VMobject(color=col, stroke_width=sw, stroke_opacity=0.96)
                vm.set_points_as_corners([[float(x), y0 + amp_scale * float(y), 0.0] for x, y in zip(sx, sy)])
                grp.add(vm)
            return grp

        wave_m = always_redraw(build_wave)
        readout = _pill_label(f"TRANSMITTED |T|² = {t_prob * 100:.1f}%", color=GREEN_HEX, size=14).to_corner(UR, buff=0.36)

        self.add(title, sub, readout, axis_line, wall, wall_lbl, decay_lbl, e_line, e_tag, env_fill, env_top, b_left, b_left_t, b_right, b_right_t, wave_m)
        self.play(phase.animate.set_value(6 * math.pi), run_time=7.5, rate_func=rate_functions.linear)
