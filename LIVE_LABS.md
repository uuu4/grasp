# Authoring a Live Lab

Room Mode accepts a single `visual_spec` object in a room. The same format works for generated content and portable `.grasp.json` lessons. To keep a lesson text-only, omit authored visuals and set `auto_labs` to `false` on the lesson. Opening an existing room uses its saved data without calling a model.

Try the [local preview](http://127.0.0.1:8765/?preview_stage=labs) with Grasp running. The [example data](static/lab-examples.json) covers all seven views and one two-view lab. The preview does not load a lesson, save progress or require a provider.

## Choose an interaction

Give each lab a short `title` (up to 90 characters) and a `predict` question (up to 220 characters). Use the lesson's language and plain text. Keep the answer to the Gate out of the lab.

| Kind | What the learner can do | Data |
| --- | --- | --- |
| `graph` | Follow links and explore feedback | 2–8 distinct string `nodes` and 1–12 directed `edges` of `[from, to, relation]`. Use zero-based indices and a connected graph. |
| `hierarchy` | Trace a node to the root | Same fields as a graph. Edges point from parent to child. Each child has one parent. |
| `flow` | Step through a process | 2–8 `items` of `[stage, detail]` in order. |
| `timeline` | Inspect events and their consequences | 2–8 `items` of `[date, event, detail]` in display order. The spacing does not represent elapsed time. |
| `comparison` | Compare alternatives one criterion at a time | 2–4 `columns` and 2–8 `rows` of `[criterion, value, ...]`. Supply one string or number per column. |
| `matrix` | Inspect a numerical table with a shared color scale | 2–6 `columns` and 2–8 `rows` of `[label, number, ...]`. Row and column labels must each be distinct. |
| `simulation` | Adjust inputs and compare outputs | 1–2 `inputs` and 1–3 `outputs`. See the example below. |

On a matrix, Tab enters the selected cell. Use the arrow keys to move, Home or End to move within a row and Ctrl+Home or Ctrl+End to reach the first or last cell. The playback bar provides the same selection by index.

## Example with two inputs

```json
{
  "kind": "simulation",
  "title": "The border of a square sign",
  "predict": "If the sign gets wider while the border stays the same width, what happens to the painted area?",
  "inputs": [["Side", 1, 10, 0.5, 4, "m"], ["Border", 0, 1, 0.1, 0.2, "m"]],
  "outputs": [["Outer area", "(x+2*p)^2", "m²"], ["Border area", "(x+2*p)^2-x^2", "m²"]]
}
```

An input is `[label, min, max, step, initial, unit]`. The player controls the first variable `x`. A second slider controls `p` when present. Both the initial and final values must land on the grid. Use at most 100 intervals on either axis and 2,601 combinations in total.

An output is `[label, expression, unit]`. Use an ASCII expression up to 100 characters with explicit multiplication, parentheses, `+`, `-`, `*`, `/`, `^` and standard functions such as `sqrt` or `abs`. Both units are optional. Grasp uses the same bounded arithmetic parser as the curve renderer. It checks every available pair of values before showing the lab. The line joins these samples. Changing the second input keeps the selected output's scale fixed.

## One question, two views

Use `kind: "lab"` with the common title and prediction and a `views` array containing two different kinds from the table. Each entry supplies just its kind and data. For example, [Opening night](http://127.0.0.1:8765/?preview_stage=labs&example=lab) pairs a graph of people with a timeline of events. Switching pauses playback. The two positions are independent. Reset affects the selected view.

## Selection and validation

- Authored visuals, bundled clips, older schematics, curves and stage flows retain priority. With no existing visual, the browser tries the eight concept templates first. It can also recognize complete Markdown tables, numbered lines such as `1. Stage: detail` and dated lines such as `1991 — Event: detail` in the open room. It leaves other prose alone.
- PDF generation includes the lab data in the lesson request. The estimate uses that same prompt. Invalid views are dropped locally. A valid companion view can still open. Grasp checks quoted evidence separately, even if it cannot show the visual.
- A PDF table's numeric cell values and numbers in timeline dates must occur in the selected text. Check units, associations and interpretation against the source yourself. Simulation slider ranges are exploratory.
- The [validator](live_lab.py) retains only recognized data fields. The [renderer](static/live-lab.js) uses text nodes, native buttons and SVG. Lab data cannot specify scripts, markup, files or external requests. Opening a Gate clears the player.
- This format applies to Room Mode. YouTube's prediction pauses keep their own timing and behavior.
