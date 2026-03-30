import sys
from pathlib import Path

from fastapi import FastAPI


def _base_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS)
    return Path(__file__).parent


class MonitorModule:
    id: str = ""
    name: str = ""
    icon: str = ""
    order: int = 100

    def collect(self) -> dict | None:
        """Retorna dados para o WebSocket. None = sem dados neste tick."""
        return None

    def tick_interval(self) -> int:
        """A cada quantos ticks (1s cada) este módulo envia dados."""
        return 1

    def register_routes(self, app: FastAPI) -> None:
        """Registra endpoints REST específicos do módulo."""
        pass

    def get_template_dir(self) -> Path:
        """Diretório com html/js/css do módulo."""
        return _base_dir() / "modules" / self.id / "templates"
