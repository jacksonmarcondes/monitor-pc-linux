# Monitor PC

Monitor de sistema em tempo real via browser. Usa WebSocket para atualizar métricas de CPU, memória, processos e mais, com arquitetura modular.

## Dependências

- Python 3.12+
- FastAPI, Uvicorn, psutil (ver `requirements.txt`)

## Rodando em desenvolvimento

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python main.py
```

O browser abre automaticamente. Para desabilitar: `NO_BROWSER=1 python main.py`

Para fixar uma porta: `PORT=8080 python main.py`

## Docker (recomendado)

Não precisa de Python nem venv instalados na máquina.

```bash
docker compose up -d
```

O container roda com `network_mode: host` e acesso a `/proc` e `/sys` para ler métricas reais do host. Acesse em `http://localhost:42568`.

Para GPU NVIDIA, descomente a seção `deploy.resources` no `docker-compose.yml`.

## Build (binário standalone)

### Build local

```bash
chmod +x build.sh
./build.sh
```

Gera o executável em `dist/monitor-pc`.

### Build via Docker (sem dependências locais)

```bash
docker build -f Dockerfile.build -o dist .
```

Extrai o binário compilado para `dist/monitor-pc` usando multi-stage build.

### Executando o binário

```bash
./dist/monitor-pc                        # abre browser automaticamente
NO_BROWSER=1 ./dist/monitor-pc           # sem browser
PORT=8080 ./dist/monitor-pc              # porta fixa
```
