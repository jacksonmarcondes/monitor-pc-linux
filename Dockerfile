FROM python:3.12-slim

WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends iproute2 && \
    rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir fastapi==0.115.* "uvicorn[standard]==0.34.*" psutil==6.1.*

COPY *.py .
COPY modules/ modules/
COPY static/ static/

ENV PORT=42568

CMD ["python", "main.py"]
