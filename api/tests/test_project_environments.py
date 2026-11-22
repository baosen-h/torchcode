from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import venv

from fastapi.testclient import TestClient

from api.environments import EnvironmentManager
from api.main import create_app
from api.project_environments import project_python_path


class ProjectEnvironmentTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name).resolve()
        self.project = self.root / "project with spaces"
        self.prefix = self.project / ".venv"
        self.python = project_python_path(self.prefix)
        self.python.parent.mkdir(parents=True)
        self.python.touch()
        self.configuration = self.prefix / "pyvenv.cfg"
        self.configuration.write_text("home = python\nversion_info = 3.13.10\nuv = 0.9.15\n", encoding="utf-8")
        self.settings = self.root / "library.runtime.json"
        patcher = patch("api.environments.find_conda", return_value=None)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.manager = EnvironmentManager(self.settings)

    def test_register_from_activation_script_project_or_python_without_running_it(self):
        activation = self.python.parent / "activate.ps1"
        activation.write_text("this must not run", encoding="utf-8")
        with patch("api.environments.subprocess.run") as spawn:
            first = self.manager.register_project(f'"{activation}"')
            second = self.manager.register_project(str(self.project))
            third = self.manager.register_project(str(self.python))
        spawn.assert_not_called()
        self.assertEqual(first, second)
        self.assertEqual(second, third)
        self.assertEqual((first["kind"], first["name"], first["version"]), ("uv", self.project.name, "3.13.10"))
        self.assertEqual(first["python"], str(self.python))
        self.assertFalse(first["can_delete"])
        self.assertTrue(first["can_install"])
        self.assertEqual(len(self.manager.snapshot()["environments"]), 2)

    def test_registration_and_selection_survive_restart_and_can_be_forgotten(self):
        self.configuration.write_text("home = python\nversion = 3.12.1\n", encoding="utf-8")
        found = self.manager.register_project(str(self.prefix))
        self.assertEqual(found["kind"], "venv")
        self.manager.select(found["id"])
        restored = EnvironmentManager(self.settings)
        with restored.lease() as (environment, command):
            self.assertEqual(environment, found)
            self.assertEqual(command, [str(self.python)])
        with self.assertRaisesRegex(ValueError, "先切换"):
            restored.unregister_project(found["id"])
        restored.select("backend")
        self.python.unlink()
        missing = restored.snapshot()["environments"][1]
        self.assertEqual(missing["id"], found["id"])
        self.assertFalse(missing["has_python"])
        restored.unregister_project(found["id"])
        self.assertTrue(self.configuration.is_file())
        self.assertEqual(len(EnvironmentManager(self.settings).snapshot()["environments"]), 1)

    def test_invalid_paths_and_wrong_scripts_are_rejected(self):
        wrong_script = self.python.parent / "not-an-activation-script.ps1"
        wrong_script.touch()
        for value in ("relative", str(wrong_script), str(self.root / "missing"), str(self.root)):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.manager.register_project(value)
        self.assertFalse(self.settings.exists())

    def test_registered_interpreter_runs_a_problem_and_routes_are_local(self):
        actual = self.root / "venv-runtime"
        venv.EnvBuilder(with_pip=False).create(actual)
        with TestClient(create_app(self.root / "library.db", self.manager)) as client:
            path = {"path": str(actual)}
            foreign = {"Origin": "https://example.com"}
            self.assertEqual(client.post("/api/environments/registered", json=path, headers=foreign).status_code, 403)
            registered = client.post("/api/environments/registered", json=path)
            self.assertEqual(registered.status_code, 201, registered.text)
            identifier = registered.json()["id"]
            uri = f"/api/environments/registered/{identifier}"
            self.assertEqual(client.delete(uri, headers=foreign).status_code, 403)
            self.assertEqual(client.put("/api/environments/current", json={"environment_id": identifier}).status_code, 200)
            task = client.post("/api/tasks", json={"title": "Interpreter check"}).json()
            code = f"import sys\nfrom pathlib import Path\nassert Path(sys.prefix) == Path({str(actual)!r})"
            result = client.post(f"/api/submit/{task['id']}", json={"code": code}).json()
            self.assertTrue(result["success"], result)
            client.put("/api/environments/current", json={"environment_id": "backend"})
            self.assertEqual(client.delete(uri).status_code, 200)
            self.assertTrue(project_python_path(actual).is_file())
