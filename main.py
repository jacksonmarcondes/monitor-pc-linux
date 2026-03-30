import asyncio
import importlib
import platform
import sys
import time
from contextlib import asynccontextmanager
from pathlib import Path

import psutil
import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from module_base import MonitorModule


def _base_dir() -> Path:
    """Retorna o diretório base — funciona tanto em dev quanto empacotado com PyInstaller."""
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS)
    return Path(__file__).parent


@asynccontextmanager
async def lifespan(application: FastAPI):
    global _modules
    _modules = _discover_modules()
    for m in _modules:
        m.register_routes(application)
    # StaticFiles montado DEPOIS das rotas dos módulos para não interceptar /api/*
    application.mount("/", StaticFiles(directory=str(_base_dir() / "static"), html=True), name="static")
    print(f"[INFO] Módulos carregados: {[m.id for m in _modules]}")
    yield


app = FastAPI(title="Monitor PC", lifespan=lifespan)

# ── Auto-discovery de módulos ──
_modules: list[MonitorModule] = []


def _discover_modules() -> list[MonitorModule]:
    modules_dir = _base_dir() / "modules"
    found = []
    for module_dir in sorted(modules_dir.iterdir()):
        init_file = module_dir / "__init__.py"
        if not module_dir.is_dir() or not init_file.exists():
            continue
        try:
            mod = importlib.import_module(f"modules.{module_dir.name}")
            if hasattr(mod, "module") and isinstance(mod.module, MonitorModule):
                found.append(mod.module)
        except Exception as e:
            print(f"[WARN] Falha ao carregar módulo {module_dir.name}: {e}")
    found.sort(key=lambda m: m.order)
    return found


# ── Endpoints de sistema ──

@app.get("/api/system-info")
async def system_info():
    boot = psutil.boot_time()
    uptime_secs = int(time.time() - boot)
    hours, remainder = divmod(uptime_secs, 3600)
    minutes, _ = divmod(remainder, 60)
    return {
        "hostname": platform.node(),
        "uptime": f"{hours}h {minutes}m",
        "os": f"{platform.system()} {platform.release()}",
        "cpu_model": platform.processor() or "N/A",
    }


@app.get("/api/modules")
async def list_modules():
    return [
        {"id": m.id, "name": m.name, "icon": m.icon, "order": m.order}
        for m in _modules
    ]


@app.get("/api/modules/{module_id}/{asset}")
async def get_module_asset(module_id: str, asset: str):
    for m in _modules:
        if m.id == module_id:
            template_dir = m.get_template_dir()
            # "html" -> "overview.html", "js" -> "overview.js"
            if asset in ("html", "js", "css"):
                file_path = template_dir / f"{module_id}.{asset}"
            else:
                file_path = template_dir / asset
            if file_path.exists() and file_path.is_file():
                content_types = {
                    ".html": "text/html",
                    ".js": "application/javascript",
                    ".css": "text/css",
                }
                ct = content_types.get(file_path.suffix, "text/plain")
                return Response(
                    content=file_path.read_text(),
                    media_type=ct,
                    headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
                )
            return JSONResponse({"error": "Asset not found"}, status_code=404)
    return JSONResponse({"error": "Module not found"}, status_code=404)


# ── WebSocket ──

@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    await ws.accept()
    tick = 0

    # Warmup do cpu_percent
    psutil.cpu_percent(interval=0, percpu=True)

    try:
        while True:
            data: dict = {"ts": time.time()}

            for m in _modules:
                interval = m.tick_interval()
                if tick % interval == 0:
                    collected = await asyncio.to_thread(m.collect)
                    if collected is not None:
                        data[m.id] = collected

            await ws.send_json(data)
            tick += 1
            await asyncio.sleep(1)
    except WebSocketDisconnect:
        pass
    except Exception:
        await ws.close()


@app.post("/api/shutdown")
async def shutdown():
    """Encerra o servidor."""
    import os
    import signal
    os.kill(os.getpid(), signal.SIGTERM)
    return {"status": "shutting down"}


def _find_free_port() -> int:
    """Encontra uma porta TCP livre no sistema."""
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("", 0))
        return s.getsockname()[1]


if __name__ == "__main__":
    import os
    import webbrowser
    import threading

    port = int(os.environ.get("PORT", 0)) or _find_free_port()
    url = f"http://localhost:{port}"

    print(f"\n  ⚡ Monitor PC rodando em {url}\n", flush=True)

    # Abrir navegador após 1.5s (tempo do uvicorn subir)
    def open_browser():
        import time as t
        t.sleep(1.5)
        webbrowser.open(url)

    if not os.environ.get("NO_BROWSER"):
        threading.Thread(target=open_browser, daemon=True).start()

    uvicorn.run(app, host="0.0.0.0", port=port, log_level="warning")
