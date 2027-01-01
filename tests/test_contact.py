import tempfile, unittest, json
from pathlib import Path
from unittest.mock import patch
from fastapi import HTTPException
from contextlib import chdir

# Isolate module-level SQLite initialization from the running training library.
with tempfile.TemporaryDirectory() as fixture, chdir(fixture):
    import app


class TestContact(unittest.TestCase):
    def test_contact_range(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(
            app, "root", Path(tmp)
        ), patch.object(app, "get", return_value={"status": "done"}):
            folder = Path(tmp) / "test"
            folder.mkdir()
            dest = folder / "result.json"
            dest.write_text(json.dumps({"frames": [{}] * 5, "events": [0, 1]}))

            def edit(mode, end=3):
                return app.edit_contact(
                    "test", app.FootEdit(start=2, end=end, side=0, mode=mode)
                )

            self.assertEqual(edit("toe"), {"2-0": "toe", "3-0": "toe"})
            self.assertEqual(edit("auto", 2), {"3-0": "toe"})
            self.assertEqual(app.result("test")["events"], [0, 1])
            with self.assertRaises(HTTPException):
                edit("flat", 5)
