import os
import shutil
import subprocess
import time
from pathlib import Path

import psutil

from module_base import MonitorModule

# ── Estado dos contadores incrementais ──
_prev_net = None
_prev_net_time = None
_prev_disk_io = None
_prev_disk_io_time = None

# ── hwmon auto-discovery ──
_hwmon_map: dict[str, Path] | None = None


def _discover_hwmon() -> dict[str, Path]:
    mapping = {}
    hwmon_base = Path("/sys/class/hwmon")
    if not hwmon_base.exists():
        return mapping
    for hwmon_dir in hwmon_base.iterdir():
        name_file = hwmon_dir / "name"
        if name_file.exists():
            try:
                mapping[name_file.read_text().strip()] = hwmon_dir
            except OSError:
                continue
    return mapping


def _get_hwmon_map() -> dict[str, Path]:
    global _hwmon_map
    if _hwmon_map is None:
        _hwmon_map = _discover_hwmon()
    return _hwmon_map


def _read_temp(hwmon_name: str, temp_file: str = "temp1_input") -> float | None:
    hwmon = _get_hwmon_map().get(hwmon_name)
    if not hwmon:
        return None
    try:
        return int((hwmon / temp_file).read_text().strip()) / 1000.0
    except (OSError, ValueError):
        return None


# ── GPU nvidia-smi ──
_nvidia_cmd: list[str] | None = None


def _find_nvidia_smi() -> list[str] | None:
    global _nvidia_cmd
    if _nvidia_cmd is not None:
        return _nvidia_cmd if _nvidia_cmd else None

    if shutil.which("nvidia-smi"):
        _nvidia_cmd = ["nvidia-smi"]
        return _nvidia_cmd

    if os.path.exists("/.dockerenv"):
        try:
            result = subprocess.run(
                ["nsenter", "-t", "1", "-m", "-u", "nvidia-smi", "--version"],
                capture_output=True, text=True, timeout=5,
            )
            if result.returncode == 0:
                _nvidia_cmd = ["nsenter", "-t", "1", "-m", "-u", "nvidia-smi"]
                return _nvidia_cmd
        except Exception:
            pass

    _nvidia_cmd = []
    return None


def _collect_gpu() -> dict | None:
    cmd = _find_nvidia_smi()
    if not cmd:
        return None
    try:
        result = subprocess.run(
            cmd + [
                "--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total,fan.speed,power.draw",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True, text=True, timeout=5,
        )
        if result.returncode != 0:
            return None
        parts = [p.strip() for p in result.stdout.strip().split(",")]
        if len(parts) < 5:
            return None

        def safe_int(val: str) -> int | None:
            try:
                return int(val)
            except ValueError:
                return None

        def safe_float(val: str) -> float | None:
            try:
                return round(float(val), 1)
            except ValueError:
                return None

        return {
            "name": parts[0],
            "temp_c": safe_int(parts[1]),
            "util_percent": safe_int(parts[2]),
            "mem_used_mb": safe_int(parts[3]),
            "mem_total_mb": safe_int(parts[4]),
            "fan_percent": safe_int(parts[5]) if len(parts) > 5 else None,
            "power_w": safe_float(parts[6]) if len(parts) > 6 else None,
        }
    except (subprocess.TimeoutExpired, Exception):
        return None


# ── Coletores ──

def _collect_cpu() -> dict:
    freq = psutil.cpu_freq()
    return {
        "percent_total": psutil.cpu_percent(interval=0),
        "per_core": psutil.cpu_percent(interval=0, percpu=True),
        "freq_mhz": int(freq.current) if freq else None,
        "cores_physical": psutil.cpu_count(logical=False),
        "cores_logical": psutil.cpu_count(logical=True),
    }


def _collect_memory() -> dict:
    mem = psutil.virtual_memory()
    swap = psutil.swap_memory()
    return {
        "total_gb": round(mem.total / (1024**3), 1),
        "used_gb": round(mem.used / (1024**3), 1),
        "available_gb": round(mem.available / (1024**3), 1),
        "percent": mem.percent,
        "swap_total_gb": round(swap.total / (1024**3), 1),
        "swap_used_gb": round(swap.used / (1024**3), 1),
        "swap_percent": swap.percent,
    }


def _collect_disk() -> dict:
    partitions = []
    for part in psutil.disk_partitions(all=False):
        try:
            usage = psutil.disk_usage(part.mountpoint)
            partitions.append({
                "device": part.device,
                "mountpoint": part.mountpoint,
                "fstype": part.fstype,
                "total_gb": round(usage.total / (1024**3), 1),
                "used_gb": round(usage.used / (1024**3), 1),
                "percent": usage.percent,
            })
        except PermissionError:
            continue

    global _prev_disk_io, _prev_disk_io_time
    io = psutil.disk_io_counters()
    now = time.time()
    io_data = {"read_mb_s": 0.0, "write_mb_s": 0.0}
    if _prev_disk_io and _prev_disk_io_time:
        dt = now - _prev_disk_io_time
        if dt > 0:
            io_data["read_mb_s"] = round((io.read_bytes - _prev_disk_io.read_bytes) / (1024**2) / dt, 1)
            io_data["write_mb_s"] = round((io.write_bytes - _prev_disk_io.write_bytes) / (1024**2) / dt, 1)
    _prev_disk_io = io
    _prev_disk_io_time = now
    return {"partitions": partitions, "io": io_data}


def _collect_network() -> dict:
    global _prev_net, _prev_net_time
    counters = psutil.net_io_counters()
    now = time.time()
    sent_s = recv_s = 0.0
    if _prev_net and _prev_net_time:
        dt = now - _prev_net_time
        if dt > 0:
            sent_s = (counters.bytes_sent - _prev_net.bytes_sent) / dt
            recv_s = (counters.bytes_recv - _prev_net.bytes_recv) / dt
    _prev_net = counters
    _prev_net_time = now
    return {
        "bytes_sent_s": round(sent_s),
        "bytes_recv_s": round(recv_s),
        "bytes_sent_total": counters.bytes_sent,
        "bytes_recv_total": counters.bytes_recv,
    }


def _collect_temperatures() -> dict:
    temps = {}
    cpu_temp = _read_temp("k10temp") or _read_temp("coretemp")
    if cpu_temp is not None:
        temps["cpu"] = round(cpu_temp, 1)
    nvme_temp = _read_temp("nvme")
    if nvme_temp is not None:
        temps["nvme"] = round(nvme_temp, 1)
    for name, path in _get_hwmon_map().items():
        if name in ("k10temp", "coretemp", "nvme"):
            continue
        temp_file = path / "temp1_input"
        if temp_file.exists():
            try:
                temps[name] = round(int(temp_file.read_text().strip()) / 1000.0, 1)
            except (OSError, ValueError):
                continue
    return temps


# ── Módulo ──

class OverviewModule(MonitorModule):
    id = "overview"
    name = "Visão Geral"
    icon = "📊"
    order = 0

    _tick = 0

    def collect(self) -> dict | None:
        self._tick += 1
        data = {
            "cpu": _collect_cpu(),
            "memory": _collect_memory(),
            "network": _collect_network(),
            "temperatures": _collect_temperatures(),
        }
        if self._tick % 2 == 0:
            data["gpu"] = _collect_gpu()
        if self._tick % 5 == 0:
            data["disk"] = _collect_disk()
        return data

    def get_template_dir(self) -> Path:
        return Path(__file__).parent / "templates"
