import asyncio
import http.client
import json
import re
import socket
import subprocess
from pathlib import Path

import psutil
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from module_base import MonitorModule


class KillRequest(BaseModel):
    pid: int
    signal: str = "TERM"


def _collect_ports_psutil() -> dict[int, set[int]]:
    pid_ports: dict[int, set[int]] = {}
    try:
        for conn in psutil.net_connections(kind="inet"):
            if conn.laddr:
                pid_ports.setdefault(conn.pid or 0, set()).add(conn.laddr.port)
    except psutil.AccessDenied:
        pass
    return pid_ports


def _collect_ports_ss() -> dict[int, set[int]]:
    pid_ports: dict[int, set[int]] = {}
    try:
        result = subprocess.run(
            ["ss", "-tlnp"], capture_output=True, text=True, timeout=5,
        )
        if result.returncode != 0:
            return pid_ports
        for line in result.stdout.splitlines():
            if not line.startswith("LISTEN"):
                continue
            parts = line.split()
            if len(parts) < 5:
                continue
            port_match = re.search(r':(\d+)$', parts[3])
            if not port_match:
                continue
            port = int(port_match.group(1))
            pid_matches = re.findall(r'pid=(\d+)', line)
            for pid_str in pid_matches:
                pid_ports.setdefault(int(pid_str), set()).add(port)
            if not pid_matches:
                pid_ports.setdefault(0, set()).add(port)
    except Exception:
        pass
    return pid_ports


def _collect_docker_ports() -> dict[str, list[int]]:
    container_ports: dict[str, list[int]] = {}
    try:
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(3)
        sock.connect("/var/run/docker.sock")
        conn = http.client.HTTPConnection("localhost")
        conn.sock = sock
        conn.request("GET", "/containers/json")
        response = conn.getresponse()
        if response.status != 200:
            return container_ports
        containers = json.loads(response.read())
        for c in containers:
            name = (c.get("Names") or [""])[0].lstrip("/")
            ports = []
            for port_info in c.get("Ports", []):
                public_port = port_info.get("PublicPort")
                if public_port:
                    ports.append(public_port)
            if ports:
                container_ports[name] = sorted(set(ports))
        conn.close()
    except Exception:
        pass
    return container_ports


def _collect_processes() -> list[dict]:
    pid_ports = _collect_ports_psutil()
    ss_ports = _collect_ports_ss()
    for pid, ports in ss_ports.items():
        pid_ports.setdefault(pid, set()).update(ports)

    docker_ports = _collect_docker_ports()
    seen_ports: set[int] = set()

    processes = []
    for proc in psutil.process_iter(
        ["pid", "name", "username", "cpu_percent", "memory_percent", "status", "create_time", "cmdline"]
    ):
        try:
            info = proc.info
            info["ports"] = sorted(pid_ports.get(info["pid"], []))
            info["memory_percent"] = round(info["memory_percent"] or 0, 1)
            info["cpu_percent"] = round(info["cpu_percent"] or 0, 1)
            cmdline = info.get("cmdline")
            info["cmdline"] = " ".join(cmdline) if cmdline else ""
            seen_ports.update(info["ports"])
            processes.append(info)
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue

    orphan_ports = pid_ports.get(0, set()) - seen_ports

    for container_name, ports in docker_ports.items():
        container_unseen = [p for p in ports if p not in seen_ports]
        if container_unseen:
            processes.append({
                "pid": 0,
                "name": f"[docker] {container_name}",
                "username": "docker",
                "cpu_percent": 0.0,
                "memory_percent": 0.0,
                "status": "running",
                "create_time": 0,
                "cmdline": f"container: {container_name}",
                "ports": sorted(container_unseen),
            })
            for p in container_unseen:
                orphan_ports.discard(p)

    if orphan_ports:
        processes.append({
            "pid": 0,
            "name": "[unknown]",
            "username": "---",
            "cpu_percent": 0.0,
            "memory_percent": 0.0,
            "status": "listening",
            "create_time": 0,
            "cmdline": "",
            "ports": sorted(orphan_ports),
        })

    with_ports = [p for p in processes if p.get("ports")]
    without_ports = [p for p in processes if not p.get("ports")]
    without_ports.sort(key=lambda p: p["cpu_percent"], reverse=True)
    max_without = max(0, 300 - len(with_ports))
    result = with_ports + without_ports[:max_without]
    result.sort(key=lambda p: p["cpu_percent"], reverse=True)
    return result


def _kill_process(pid: int, signal: str = "TERM") -> dict:
    if pid == 0:
        return {"success": False, "error": "Não é possível matar processos virtuais (PID 0)"}
    try:
        proc = psutil.Process(pid)
        proc_name = proc.name()
        if signal == "KILL":
            proc.kill()
        else:
            proc.terminate()
        gone, _ = psutil.wait_procs([proc], timeout=3)
        return {"success": True, "pid": pid, "name": proc_name, "terminated": len(gone) > 0}
    except psutil.NoSuchProcess:
        return {"success": False, "error": f"Processo {pid} não encontrado"}
    except psutil.AccessDenied:
        return {"success": False, "error": f"Sem permissão para matar PID {pid}"}


class ProcessesModule(MonitorModule):
    id = "processes"
    name = "Processos"
    icon = "⚙️"
    order = 1

    def tick_interval(self) -> int:
        return 3

    def collect(self) -> dict | None:
        return {"list": _collect_processes()}

    def register_routes(self, app: FastAPI) -> None:
        @app.post("/api/kill")
        async def api_kill_process(req: KillRequest):
            result = await asyncio.to_thread(_kill_process, req.pid, req.signal)
            status = 200 if result.get("success") else 400
            return JSONResponse(content=result, status_code=status)

    def get_template_dir(self) -> Path:
        return Path(__file__).parent / "templates"
