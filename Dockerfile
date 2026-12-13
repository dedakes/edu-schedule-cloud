FROM python:3.12-slim

WORKDIR /app

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

COPY server/requirements.txt ./requirements.txt
RUN pip install -r requirements.txt

COPY server/app ./app
COPY web ./web

ENV WEB_DIR=/app/web \
    CORS_ORIGINS=*

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]