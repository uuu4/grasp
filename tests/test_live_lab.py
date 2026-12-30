"""Closed data grammar, safe formula bounds and portable lesson behavior."""
from copy import deepcopy
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import compiler
import live_lab
import server


EXAMPLES = json.loads((Path(__file__).resolve().parents[1] / "static/lab-examples.json").read_text(encoding="utf-8"))
EXAMPLE = {spec["kind"]: spec for spec in EXAMPLES}
validate = compiler.validate_visual_spec


class LiveLabTest(unittest.TestCase):
    def test_examples_are_canonical_and_portable(self):
        self.assertEqual(set(EXAMPLE), live_lab.KINDS | {"lab"})
        for spec in EXAMPLES:
            with self.subTest(kind=spec["kind"]):
                self.assertEqual(validate(spec), spec)
                self.assertEqual(validate(dict(spec, html="no", script="no", src="no")), spec)
                for change in ({"title": ""}, {"predict": " "}, {"title": "x"*91},
                               {"predict": None}, {"predict": "\udfff"}):
                    self.assertIsNone(validate(dict(spec, **change)))

        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(compiler, "DATA_DIR", Path(tmp)):
            rooms = [{"title": v["title"], "lesson_md": "Read this.", "visual_spec": v} for v in EXAMPLES]
            package = compiler.export_lesson_curriculum({"mode": "rooms", "title": "Labs", "rooms": rooms})
            self.assertNotIn("state", package["lesson"])
            imported = compiler.import_lesson_curriculum(package)
            lesson = compiler.load_lesson(imported["id"])
            self.assertEqual([room["visual_spec"] for room in lesson["rooms"]], EXAMPLES)
            first, *locked = server.sanitize_lesson_for_client(lesson)["rooms"]
            self.assertEqual(first["visual_spec"], EXAMPLES[0])
            self.assertTrue(all("visual_spec" not in r and r["locked"] for r in locked))
            rp = server._ensure_room_progress(lesson, first["id"])
            rp["active_question"] = {"prompt_md": "Question", "rubric": {"secret": "private"}}
            during = server.sanitize_lesson_for_client(lesson)
            self.assertNotIn("visual_spec", during["rooms"][0])
            self.assertNotIn("secret", json.dumps(during))
            rp.update(cleared=True, active_question=None)
            after = server.sanitize_lesson_for_client(lesson)
            self.assertEqual(after["rooms"][0]["visual_spec"], EXAMPLES[0])
            self.assertEqual(after["rooms"][1]["visual_spec"], EXAMPLES[1])

    def test_text_only_survives_export_without_private_pdf_metadata(self):
        lesson = {"mode": "rooms", "title": "Offline", "rooms": [{"title":"Steps"}],
                  "pdf_input": {"visuals": False, "limit": 100}}
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(compiler, "DATA_DIR", Path(tmp)), \
                mock.patch.dict(os.environ, GRASP_VISUALS="auto"):
            portable = compiler.export_lesson_curriculum(lesson)
            self.assertNotIn("pdf_input", portable["lesson"])
            imported = compiler.import_lesson_curriculum(portable)
            self.assertFalse(server.sanitize_lesson_for_client(imported)["auto_labs"])

    def test_pairs_validate_independently_and_never_recurse(self):
        parent = EXAMPLE["lab"]
        a, b = parent["views"]
        broken = dict(a, edges=[])
        for views in ([], [None, broken], [parent, parent], [a, b, b], {}, None):
            self.assertIsNone(validate(dict(parent, views=views)))
        for views in ([a], [a, a], [a, broken], [broken, a], [a, parent]):
            one = validate(dict(parent, views=views))
            self.assertEqual(one, dict(a, title=parent["title"], predict=parent["predict"]))

    def test_graph_and_tree_rules(self):
        spec = dict(EXAMPLE["graph"], nodes=["A", "B", "C"], edges=[[0,1,"a"], [1,2,"b"]])
        for edges in ([[0,1,"a"]], [[0,1,"a"],[2,3,"b"]], [[0,0,"loop"],[0,1,"x"],[1,2,"y"]],
                      [[0,1,"x"],[0,1,"y"],[1,2,"z"]], [[True,0,"x"],[1,2,"y"]],
                      [[0,1," "],[1,2,"y"]], [[-1,1,"x"],[1,2,"y"]]):
            self.assertIsNone(validate(dict(spec, edges=edges)))
        self.assertIsNone(validate(dict(spec, nodes=["A","B"," B "])))
        loop = dict(spec, edges=spec["edges"] + [[2,0,"c"]])
        self.assertEqual(validate(loop), loop)
        self.assertIsNone(validate(dict(loop, kind="hierarchy")))
        # One root plus a disconnected cycle must fail as well.
        self.assertIsNone(validate(dict(loop, kind="hierarchy", nodes=["A","B","C","D"])))
        self.assertIsNone(validate(dict(spec, kind="hierarchy", edges=[[0,1,"x"],[2,1,"y"]])))
        reverse = dict(spec, kind="hierarchy", edges=[[1,2,"b"],[0,1,"a"]])
        self.assertEqual(validate(reverse), reverse)

    def test_tables_and_sequences_need_all_cells(self):
        for kind in ("matrix", "comparison"):
            for rows in ([["A", 1, 2]], [["A", 1, 2], ["B", 3]], [["A",1,2],["A",3,4]],
                         [["A",1,2],["B",None,2]], [["A",1,2],["B",False,3]],
                         [["A",1,2],["B",float("nan"),3]]):
                self.assertIsNone(validate(dict(EXAMPLE[kind], columns=["One","Two"], rows=rows)))
        self.assertIsNone(validate(dict(EXAMPLE["comparison"], kind="matrix")))
        for key in ("timeline", "flow"):
            items = EXAMPLE[key]["items"]
            for invalid in ([], items[:1], items * 3, [items[0], items[1][:-1]], [items[0], 1]):
                self.assertIsNone(validate(dict(EXAMPLE[key], items=invalid)))
        event = deepcopy(EXAMPLE["timeline"])
        event["items"][0][0] = 1984
        self.assertEqual(validate(event), EXAMPLE["timeline"])

    def test_every_slider_combination_is_defined_by_the_existing_parser(self):
        spec = dict(EXAMPLE["simulation"], inputs=[["Time",0,4,1,0]], outputs=[["Value","x^2"]])
        normalized = validate(spec)
        self.assertEqual(normalized["inputs"], [["Time",0,4,1,0,""]])
        self.assertEqual(normalized["outputs"], [["Value","x^2",""]])
        for expr in ("1/(x-2)", "sqrt(x-1)", "x/0", "x^99", "x+p", "4", "1e309*x",
                     "x.__class__", "window.alert(x)", "__import__('os')", "x="):
            with self.subTest(expr=expr):
                self.assertIsNone(validate(dict(spec, outputs=[["V",expr]])))
        for bounds in ((4,0,1,4), (0,5,2,0), (0,8,2,3), (0,4,1,5), (0,4,0,1),
                       (0,101,1,0), (0,float("inf"),1,0), (0,4,True,0)):
            self.assertIsNone(validate(dict(spec, inputs=[["x", *bounds]])))
        both = dict(spec, inputs=[["A",0,6,1,1],["B",2,8,1,8]], outputs=[["V","1/(x-p)"]])
        self.assertIsNone(validate(both))  # singular inside the grid, safe at all four corners
        self.assertIsNone(validate(dict(both, outputs=[["V","x"]])))
        self.assertIsNone(validate(dict(both, inputs=[["A",0,51,1,1],["B",0,51,1,1]], outputs=[["V","p+x"]])))
        self.assertIsNotNone(validate(dict(both, outputs=[["V","x"],["W","p"]])))

    def test_broken_optional_views_do_not_break_the_lesson(self):
        bad = [None, False, [], {}, 33, "\x00", float("inf"), ["unexpected"]]
        for original in EXAMPLES:
            for field in original:
                for value in bad:
                    with self.subTest(kind=original["kind"], field=field, value=value):
                        self.assertIsNone(validate(dict(original, **{field: value})))
