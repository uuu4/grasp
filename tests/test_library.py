"""Library navigation, search and optional browser history, without a model."""

from pathlib import Path
import shutil
import subprocess
import unittest


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class LibraryTest(unittest.TestCase):
    def run_js(self, script):
        source = (Path(__file__).resolve().parents[1] / "static" / "library.js").read_text(encoding="utf-8")
        result = subprocess.run(
            ["node"], input='const assert = require("assert").strict;\n' + source + "\n" + script,
            capture_output=True, encoding="utf-8",
        )
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_resume_uses_the_last_visited_room_until_progress_changes(self):
        self.run_js("""
const lesson = { id: 'intro', course_id: 'book', mode: 'rooms', rooms_total: 4,
                 rooms_cleared: 1, started: true };
const book = { id: 'book', title: 'Paper', chapters: [
  { number: 2, title: 'Introduction', lesson_id: 'intro', ready: true }
] };
const saved = [{ id: 'intro', room: 'r1', index: 1, cleared: 1 }];
const resume = () => libraryResume([lesson], [book], saved);
assert.equal(resume().title, 'Introduction');
assert.equal(resume().detail, 'Paper · Chapter 2 · Room 1 of 4');
assert.equal(resume().href, '/?lesson=intro&room=r1');
lesson.rooms_cleared = 2;
assert.equal(resume().href, '/?lesson=intro');
assert.match(resume().detail, /Room 3 of 4/);
lesson.rooms_cleared = 0;
assert.equal(resume().href, '/?lesson=intro');
lesson.rooms_completed = true;
assert.equal(resume().href, '/?lesson=intro&resume=boss');
""")

    def test_legacy_course_prefers_started_and_skips_unavailable_chapters(self):
        self.run_js("""
const book = { id: 'book', chapters: [
  { number: 1, lesson_id: 'pending', ready: false },
  { number: 2, lesson_id: 'new', ready: true },
  { number: 3, lesson_id: 'active', ready: true }
] };
const lessons = ['new', 'active'].map(id => ({ id, course_id: 'book', mode: 'rooms',
  rooms_total: 4, rooms_cleared: id === 'active' ? 1 : 0, started: id === 'active' }));
const result = libraryResume(lessons, [book], [], 'book');
assert.equal(result.href, '/?lesson=active');
assert.match(result.detail, /Room 2 of 4/);
assert.equal(libraryResume(lessons, [], [{ id: 'active' }]), null);
assert.equal(libraryResume([], [book], [], 'book'), null);
""")

    def test_deleted_mastered_and_out_of_scope_visits_do_not_override_progress(self):
        self.run_js("""
const history = [{ id: 'deleted' }, { id: 'done' }, { id: 'sample' }];
const done = { id: 'done', boss_defeated: true, started: true };
const other = { id: 'other', mode: 'rooms', rooms_total: 2 };
assert.equal(libraryResume([done, other], [], history), null);
other.started = true;
assert.equal(libraryResume([done, other], [], history).href, '/?lesson=other');
""")

    def test_shared_video_keeps_its_playlist_and_requires_all_stops_for_boss(self):
        self.run_js("""
const video = { id: 'v', mode: 'video', video_completed: true, stops_passed: 1, stops_total: 2 };
const playlists = ['first', 'second'].map(id => ({ id, document_type: 'playlist',
  chapters: [{ lesson_id: 'v', ready: true, position: 5 }] }));
const resume = () => libraryResume([video], playlists, [{ id: 'v', parent: 'second' }]);
assert.equal(resume().href, '/?lesson=v&playlist=second');
video.stops_passed = 2;
assert.equal(resume().href, '/?lesson=v&playlist=second&resume=boss');
video.video_completed = false;
assert.equal(resume().href, '/?lesson=v&playlist=second');
""")

    def test_chapter_search_links_to_saved_lessons_or_the_course_outline(self):
        self.run_js("""
const book = { id: 'book', mode: 'course', title: 'Learning', chapters: [
  { number: 1, title: 'İlk adım', ready: false },
  { number: 2, title: 'Attention', ready: true, lesson_id: 'intro' }
] };
const link = term => {
  const [{ item, chapter }] = libraryResults([book], term);
  return libraryHref(item, chapter);
};
assert.equal(link(' learning '), '/?course=book');
assert.equal(link('ilk'), '/?course=book&chapter=1');
assert.equal(link('ATTENTION'), '/?lesson=intro');
assert.deepEqual(libraryResults([book], 'absent'), []);
book.document_type = 'playlist';
assert.equal(link('Attention'), '/?lesson=intro&playlist=book');
""")

    def test_history_is_scoped_minimal_and_optional(self):
        self.run_js("""
const values = new Map([['mine.recent', 'broken JSON'], ['mine', 'book']]);
const localStorage = { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v),
                       removeItem: k => values.delete(k) };
const ui = GraspLibrary({ $: () => ({}) });
const lesson = { id: 'one', state: {}, rooms: [{ cleared: true }, {}] };
ui.remember('mine', lesson, 'book', { id: 'r2', index: 2, text: 'private' });
ui.remember('samples', { id: 'sample', state: {} });
assert.equal(values.has('mine'), false);
assert.deepEqual(JSON.parse(values.get('mine.recent')),
                 [{ id: 'one', parent: 'book', room: 'r2', index: 2, cleared: 1 }]);
ui.forget('mine', 'one');
assert.deepEqual(JSON.parse(values.get('mine.recent')), []);
assert.deepEqual(JSON.parse(values.get('samples.recent')), [{ id: 'sample' }]);
localStorage.getItem = localStorage.setItem = () => { throw Error('Access denied'); };
ui.remember('mine', lesson);
ui.forget('mine', lesson.id);
""")
