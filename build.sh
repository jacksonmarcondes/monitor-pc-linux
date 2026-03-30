#!/bin/bash
set -e

echo "=== Monitor PC — Build ==="

# Criar venv de build se não existir
if [ ! -d ".venv-build" ]; then
    echo "[1/3] Criando venv de build..."
    python3 -m venv .venv-build
fi

echo "[2/3] Instalando dependências..."
.venv-build/bin/pip install -q \
    fastapi==0.115.* \
    "uvicorn[standard]==0.34.*" \
    psutil==6.1.* \
    pyinstaller

echo "[3/3] Empacotando com PyInstaller..."
.venv-build/bin/pyinstaller monitor-pc.spec \
    --distpath dist \
    --workpath build \
    --clean \
    --noconfirm

SIZE=$(du -sh dist/monitor-pc | cut -f1)
echo ""
echo "=== Build concluído ==="
echo "  Executável: dist/monitor-pc ($SIZE)"
echo "  Uso: ./dist/monitor-pc"
echo "  Uso sem browser: NO_BROWSER=1 ./dist/monitor-pc"
echo "  Porta fixa: PORT=8080 ./dist/monitor-pc"
