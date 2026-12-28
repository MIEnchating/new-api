"""Exercise rollout failures without touching Docker or sending production traffic."""
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import deploy
import scheduled


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        self.images = {deploy.BLUE: "original"}
        self.serving = deploy.BLUE
        self.previous = None
        self.fail_start = None
        self.fail_route = False
        self.restarting = set()
        self.enterContext(patch.multiple(
            deploy, start=self.start, stop=self.stop, switch=self.switch,
            verify=self.verify, running=lambda name: name in self.images,
            active=lambda: self.serving, inspect=self.inspect,
            docker=self.tag, drain=self.drain,
        ))
        self.enterContext(patch.object(deploy.time, "sleep"))

    def inspect(self, name):
        return {"Image": self.images[name], "State": {"Restarting": name in self.restarting, "Pid": 0 if name in self.restarting else 123}}

    def start(self, name, image):
        if name not in self.restarting:
            self.assertNotIn(name, self.images)
        self.restarting.discard(name)
        self.assertIn(self.serving, self.images)
        if self.fail_start == image:
            raise RuntimeError("Startup failed")
        self.images[name] = image

    def stop(self, name):
        self.assertNotIn(name, self.restarting)
        self.assertNotEqual(self.serving, name)
        del self.images[name]

    def verify(self, name):
        self.assertEqual(self.serving, name)
        self.assertIn(name, self.images)

    def switch(self, name):
        self.assertIn(name, self.images)
        self.serving = name
        if self.fail_route and self.images[name] == "candidate":
            raise RuntimeError("Ingress failed")

    def tag(self, command, image, tag):
        self.assertEqual((command, tag), ("tag", deploy.PREVIOUS))
        self.previous = image

    def drain(self, name, serving):
        self.verify(serving)
        self.assertNotEqual(name, serving)

    def test_release_and_rollback(self):
        deploy.release("candidate")
        self.assertEqual(self.images, {deploy.BLUE: "candidate"})
        self.assertEqual(self.previous, "original")
        deploy.release(self.previous)
        self.assertEqual(self.images, {deploy.BLUE: "original"})
        self.verify(deploy.BLUE)

    def test_startup_failure(self):
        self.fail_start = "candidate"
        with self.assertRaisesRegex(RuntimeError, "Startup failed"):
            deploy.release("candidate")
        self.assertEqual(self.images, {deploy.BLUE: "original"})
        self.verify(deploy.BLUE)

    def test_post_switch_failure(self):
        self.fail_route = True
        with self.assertRaisesRegex(RuntimeError, "Ingress failed"):
            deploy.release("candidate")
        self.assertEqual(self.images, {deploy.BLUE: "original"})
        self.verify(deploy.BLUE)

    def test_busy_socket_blocks_shutdown(self):
        with patch.object(deploy, "drain", side_effect=RuntimeError("Still busy")):
            with self.assertRaisesRegex(RuntimeError, "Still busy"):
                deploy.release("candidate")
        self.verify(deploy.BLUE)
        self.assertEqual(self.images, {deploy.BLUE: "original", deploy.GREEN: "original"})
        deploy.finish()
        self.assertEqual(self.images, {deploy.BLUE: "original"})

    def test_recover_interrupted_primary_replacement(self):
        self.images = {deploy.GREEN: "original"}
        self.serving = deploy.GREEN
        deploy.restore()
        self.assertEqual(self.images, {deploy.BLUE: "original"})
        self.verify(deploy.BLUE)

    def test_restore_during_restart_backoff(self):
        self.images = {deploy.GREEN: "original", deploy.BLUE: "candidate"}
        self.serving = deploy.GREEN
        self.restarting.add(deploy.BLUE)
        deploy.restore()
        self.assertEqual(self.images, {deploy.BLUE: "original"})
        self.verify(deploy.BLUE)


class ScheduledTest(unittest.TestCase):
    def setUp(self):
        self.state = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.running = False
        self.current = "old"
        self.latest = "new"
        self.versions = {"old": "v2026.12.28-2", "new": "v2026.12.28-10"}
        self.pull = self.enterContext(patch.object(deploy, "run"))
        self.release = self.enterContext(patch.object(deploy, "release"))
        self.enterContext(patch.object(deploy.time, "sleep"))
        self.enterContext(patch.multiple(
            deploy, active=lambda: deploy.BLUE, running=lambda name: self.running,
            inspect=lambda name: {"Image": self.current}, image_id=lambda ref: self.latest,
            docker=lambda *args: self.versions.get(args[-1], ""),
            dependencies=lambda: None, verify=lambda name: None,
        ))

    def test_check_never_deploys(self):
        self.assertEqual(scheduled.scheduled("check", self.state), ("pending", "old", "new"))
        self.assertEqual(self.pull.call_args.args[-3:], ("pull", "--quiet", "mienvirtuoso/new-api:latest"))
        self.release.assert_not_called()
        self.assertFalse(list(self.state.iterdir()))

    def test_same_image_keeps_running_container(self):
        self.latest = self.current
        self.assertEqual(scheduled.scheduled("update", self.state)[0], "unchanged")
        self.release.assert_not_called()

    def test_stale_latest_cannot_downgrade(self):
        self.versions["new"] = "v2026.12.28"
        with self.assertRaisesRegex(RuntimeError, "downgrade"):
            scheduled.scheduled("update", self.state)
        self.release.assert_not_called()

    def test_active_green_blocks_update(self):
        self.running = True
        with patch.object(deploy, "active", return_value=deploy.GREEN), self.assertRaisesRegex(RuntimeError, "Green is serving"):
            scheduled.scheduled("update", self.state)
        self.pull.assert_not_called()
        self.release.assert_not_called()

    def test_leftover_green_is_drained_only_on_update(self):
        self.running = True
        self.latest = self.current
        with patch.object(deploy, "drain") as drain, patch.object(deploy, "stop") as stop:
            scheduled.scheduled("check", self.state)
            drain.assert_not_called()
            stop.assert_not_called()
            scheduled.scheduled("update", self.state)
            drain.assert_called_once_with(deploy.GREEN, deploy.BLUE)
            stop.assert_called_once_with(deploy.GREEN)
        self.release.assert_not_called()

    def test_busy_green_blocks_next_deployment(self):
        self.running = True
        with patch.object(deploy, "drain", side_effect=RuntimeError("Still busy")), patch.object(deploy, "stop") as stop:
            with self.assertRaisesRegex(RuntimeError, "Still busy"):
                scheduled.scheduled("update", self.state)
            stop.assert_not_called()
        self.release.assert_not_called()

    def test_pulled_image_is_verified(self):
        self.release.side_effect = lambda image: setattr(self, "current", image)
        self.assertEqual(scheduled.scheduled("update", self.state), ("deployed", "old", "new"))
        self.release.assert_called_once_with("new")
        recovery, = self.state.iterdir()
        self.assertEqual((recovery / "previous-deployed.tsv").read_text(), "mienvirtuoso/new-api:latest\told\n")

    def test_unexpected_running_image_is_failure(self):
        with self.assertRaisesRegex(RuntimeError, "requested image"):
            scheduled.scheduled("update", self.state)

    def test_exhausted_pull_retries_do_not_publish(self):
        self.pull.side_effect = subprocess.CalledProcessError(1, "docker pull")
        with self.assertRaises(subprocess.CalledProcessError):
            scheduled.scheduled("update", self.state)
        self.assertEqual(self.pull.call_count, 3)
        self.release.assert_not_called()

    def test_unrecognized_release_label_blocks_update(self):
        self.versions["new"] = "main"
        with self.assertRaisesRegex(RuntimeError, "Unrecognized release"):
            scheduled.scheduled("update", self.state)
        self.release.assert_not_called()
