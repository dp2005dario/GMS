FROM python:3.12-slim

WORKDIR /srv
COPY pyproject.toml requirements.lock ./
COPY app ./app
# Versiones exactas (requirements.lock): la imagen y la CI instalan lo mismo
RUN pip install --no-cache-dir -c requirements.lock .
COPY alembic.ini .
COPY migrations ./migrations

RUN useradd --create-home gms
USER gms

EXPOSE 8000
# Primero aplica las migraciones pendientes y después arranca la API.
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --root-path /api"]
