"""SEA1 service-auto-update adapter. Share the manual rollout lock and release path."""
import argparse
import contextlib
import fcntl
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

import deploy

LATEST = deploy.REPO + ":latest"


def release_version(image):
    label = deploy.docker("image", "inspect", "--format",
                          '{{index .Config.Labels "org.opencontainers.image.version"}}', image)
    match = re.fullmatch(r"v(\d{4})\.(\d{2})\.(\d{2})(?:-(\d+))?", label)
    if not match:
        raise RuntimeError("Unrecognized release version. Check the image before manual deployment.")
    return tuple(map(int, match.groups("1")))


def scheduled(mode, state):
    if deploy.active() != deploy.BLUE:
        raise RuntimeError("Green is serving. Inspect deploy.sh --status before continuing.")
    deploy.docker(*deploy.COMPOSE, "config", "--quiet")
    deploy.dependencies()
    deploy.docker("exec", "nginx-proxy-manager", "nginx", "-t")
    deploy.docker("exec", deploy.ROUTER, "nginx", "-t", "-c", "/routing/nginx.conf")
    deploy.verify(deploy.BLUE)
    # A previous drain may have timed out after routing returned to blue.
    # Only update may finish it, with the same connection and identity checks.
    if deploy.running(deploy.GREEN):
        if mode == "update":
            deploy.finish()
        else:
            print("Green is still running. Update must finish draining it before deployment.")
    current = deploy.inspect(deploy.BLUE)["Image"]
    for attempt in range(3):
        try:
            deploy.run("timeout", "--kill-after=15s", "600", "docker", "pull", "--quiet", LATEST)
            break
        except subprocess.CalledProcessError:
            if attempt == 2:
                raise
            time.sleep(5)
    target = deploy.image_id(LATEST)
    if current == target:
        return "unchanged", current, target
    if release_version(target) < release_version(current):
        raise RuntimeError("latest is older than the running release. Automatic downgrade blocked.")
    if mode == "check":
        return "pending", current, target

    recovery = Path(tempfile.mkdtemp(prefix="newapi.recovery.", dir=state))
    (recovery / "previous-deployed.tsv").write_text(f"{LATEST}\t{current}\n")
    (recovery / "requested-images.tsv").write_text(f"{LATEST}\t{target}\n")
    print(f"Recovery snapshots saved in {recovery}")
    deploy.release(target)
    deploy.verify(deploy.BLUE)
    if deploy.inspect(deploy.BLUE)["Image"] != target or deploy.running(deploy.GREEN):
        raise RuntimeError("Rollout did not finish on the requested image")
    return "deployed", current, target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("check", "update"))
    args = parser.parse_args()
    os.chdir(deploy.ROOT)
    if deploy.ROOT != Path("/home/xiaoge/newapi") or deploy.run("hostname") != "sea1-809":
        raise RuntimeError("Run this on SEA1 in ~/newapi")
    state = Path.home() / "script/update/state"
    with (deploy.ROOT / "rollout/.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            sys.exit("New API rollout already running. No concurrent release attempted.")
        with contextlib.redirect_stdout(sys.stderr):
            action, current, target = scheduled(args.mode, state)
        if args.mode == "update":
            snapshot = state / "newapi.deployed.tsv"
            tmp = snapshot.with_suffix(".next")
            tmp.write_text(f"{LATEST}\t{target}\n")
            tmp.replace(snapshot)
        print(action, current, target, sep="\t")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, subprocess.CalledProcessError, ValueError, KeyError) as exc:
        sys.exit(f"Scheduled release stopped: {exc}")
