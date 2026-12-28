#!/usr/bin/env python3
"""SEA1 only. Use for releases compatible with the running database and old clients."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent.parent
ROUTE = ROOT / "rollout/routing/active.inc"
BLUE, GREEN, ROUTER = "new-api-blue", "new-api-green", "new-api-router"
REPO = "mienvirtuoso/new-api"
PREVIOUS = REPO + ":sea1-previous"
HOSTS = ("yunmian.tech", "www.yunmian.tech", "api.yunmian.tech", "imageapi.yunmian.tech")
COMPOSE = ("compose", "--profile", "rollout")


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def docker(*args):
    return run("docker", *args)


def inspect(name):
    return json.loads(docker("container", "inspect", name))[0]


def image_id(ref):
    return docker("image", "inspect", "--format", "{{.Id}}", ref)


def status(url, *options):
    body = run("curl", "--noproxy", "*", "--max-time", "5", "-fsS", *options, url + "/api/status")
    result = json.loads(body)
    if not result.get("success"):
        raise RuntimeError(f"{url} status failed")
    data = result["data"]
    return data["version"], int(data["start_time"])


def instance(name):
    info = inspect(name)
    if info["State"]["Health"]["Status"] != "healthy" or not info["State"]["Running"]:
        raise RuntimeError(f"{name} is not healthy")
    ip = info["NetworkSettings"]["Networks"]["newapi_default"]["IPAddress"]
    return status(f"http://{ip}:3000")


def dependencies():
    for name in ("postgres", "redis"):
        if inspect(name)["State"]["Health"]["Status"] != "healthy":
            raise RuntimeError(f"{name} is not healthy")


def verify(name):
    expected = instance(name)
    if instance(ROUTER) != expected:
        raise RuntimeError(f"Router does not reach {name}")
    for host in HOSTS:
        if status("https://" + host, "--resolve", host + ":443:127.0.0.1") != expected:
            raise RuntimeError(f"{host} does not reach {name}")
    print(name, *expected, "verified through router and all four hostnames", flush=True)


def active():
    match = re.fullmatch(r"set \$backend (new-api-blue|new-api-green):3000;", ROUTE.read_text().strip())
    if not match:
        raise RuntimeError("Unexpected routing configuration")
    return match[1]


def switch(name):
    target = instance(name)
    tmp = ROUTE.with_suffix(".next")
    tmp.write_text(f"set $backend {name}:3000;\n")
    tmp.chmod(0o644)
    tmp.replace(ROUTE)
    for args in (("-t",), ("-s", "reload")):
        docker("exec", ROUTER, "nginx", "-c", "/routing/nginx.conf", *args)
    for _ in range(20):
        time.sleep(0.5)
        if instance(ROUTER) == target:
            verify(name)
            return
    raise RuntimeError(f"Router failed to switch to {name}")


def drain(name, serving):
    # Wait for both Nginx's old workers and direct clients. Never kill a busy socket.
    end = time.monotonic() + 600
    idle = 0
    while time.monotonic() < end:
        workers = docker("exec", ROUTER, "ps")
        count = docker("exec", name, "awk",
                       '$2 ~ /:0BB8$/ && $4 == "01" {n++} END {print n+0}',
                       "/proc/net/tcp", "/proc/net/tcp6")
        idle = idle + 1 if count == "0" and "shutting down" not in workers else 0
        if idle >= 2:
            verify(serving)
            return
        time.sleep(2)
    raise RuntimeError(f"{name} still busy. Both instances retained. Retry --finish later.")


def stop(name):
    info = inspect(name)
    labels = info["Config"]["Labels"]
    pid = info["State"]["Pid"]
    if (name not in (BLUE, GREEN) or name == active() or not pid
            or labels.get("com.docker.compose.project.working_dir") != str(ROOT)
            or labels.get("com.docker.compose.service") != name
            or labels.get("com.docker.compose.project") != "newapi"
            or info["Id"] not in Path(f"/proc/{pid}/cgroup").read_text()
            or info["Path"] != "/new-api" or info["Config"]["WorkingDir"] != "/data"
            or info["NetworkSettings"]["Ports"] != {"3000/tcp": None}):
        raise RuntimeError(f"Unexpected container identity or route for {name}")
    docker("stop", "--timeout", "720", info["Id"])
    if inspect(name)["State"]["ExitCode"] != 0:
        raise RuntimeError(f"Unclean exit from {name}")


def start(name, image):
    tag = REPO + ":sea1-" + name.removeprefix("new-api-")
    docker("tag", image, tag)
    docker(*COMPOSE, "up", "-d", "--no-deps", "--pull", "never", "--wait",
           "--wait-timeout", "100", name)
    if inspect(name)["Image"] != image:
        raise RuntimeError(f"Image mismatch on {name}")
    print(name, *instance(name), image, flush=True)
    dependencies()


def running(name):
    return name in docker("ps", "--format", "{{.Names}}").splitlines()


def finish():
    verify(BLUE)
    if running(GREEN):
        drain(GREEN, BLUE)
        stop(GREEN)
    print("Release complete", flush=True)


def restore():
    # Green holds the exact pre-release image after a lost SSH session or
    # failed primary startup. Never pull during recovery.
    switch(GREEN)
    old = inspect(GREEN)["Image"]
    if running(BLUE):
        candidate = inspect(BLUE)
        if candidate["Image"] == old:
            switch(BLUE)
            finish()
            return
        # During Docker restart backoff the failed process has already exited.
        # No sockets remain to drain and docker exec would prevent recovery.
        state = candidate["State"]
        if not (state["Restarting"] and state["Pid"] == 0):
            drain(BLUE, GREEN)
            stop(BLUE)
    start(BLUE, old)
    switch(BLUE)
    finish()


def release(target):
    old = inspect(BLUE)["Image"]
    verify(BLUE)
    if running(GREEN):
        raise RuntimeError("Green is still running. Use --finish first.")
    if old == target:
        print("Already running the requested image")
        return
    try:
        start(GREEN, old)
        switch(GREEN)
        drain(BLUE, GREEN)
    except Exception:
        if active() != BLUE:
            switch(BLUE)
        finish()
        raise
    # Only one master may run migrations and background jobs. The old release
    # continues serving as a slave while the primary is replaced.
    try:
        stop(BLUE)
        start(BLUE, target)
        switch(BLUE)
        time.sleep(5)
        verify(BLUE)
    except Exception:
        print("Release failed. Restoring previous image.", file=sys.stderr)
        restore()
        raise
    docker("tag", old, PREVIOUS)
    finish()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--status", action="store_true")
    group.add_argument("--rollback", action="store_true", help="Restore the previous local image")
    group.add_argument("--finish", action="store_true", help="Return to a healthy blue and drain green")
    group.add_argument("--tag", default="latest", help="Release tag to pull (default latest)")
    args = parser.parse_args()
    os.chdir(ROOT)
    if ROOT != Path("/home/xiaoge/newapi") or run("hostname") != "sea1-809":
        raise RuntimeError("Run this on SEA1 in ~/newapi")
    with (ROOT / "rollout/.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        docker(*COMPOSE, "config", "--quiet")
        dependencies()
        if args.status:
            verify(active())
            print(docker(*COMPOSE, "ps", "--format", "{{.Name}} {{.Status}}"))
        elif args.rollback and running(GREEN):
            restore()
        elif args.finish:
            switch(BLUE)
            finish()
        else:
            if active() != BLUE:
                raise RuntimeError("Green is serving. Use --rollback or verify blue before --finish.")
            if args.rollback:
                target = image_id(PREVIOUS)
            else:
                if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}", args.tag) or args.tag.startswith("sea1-"):
                    parser.error("Invalid release tag")
                ref = REPO + ":" + args.tag
                docker("pull", ref)
                target = image_id(ref)
            release(target)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, subprocess.CalledProcessError, ValueError, KeyError) as exc:
        sys.exit(f"Deployment stopped: {exc}")
